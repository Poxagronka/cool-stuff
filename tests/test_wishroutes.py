"""The wishlist routes over real http: the door, the guests, the owner."""

import asyncio
import json

import httpx
import pytest

from tglinks import (
    accounts, assets, boards, covers, db, hidden, portal, vault, wishes, wishfetch, wishroutes,
)
from tglinks import app as app_module
from tglinks.ask import Limiter

CARD = "https://arcteryx.com/beta-jacket"
BURIED = "https://hidden.example/thing"
URL = "https://shop.example/red-shoes"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40
JSON = {"accept": "application/json"}


@pytest.fixture
def conn(tmp_path, monkeypatch):
    conn = db.connect(tmp_path / "t.db")
    for part in (accounts, hidden, boards, wishes):
        part.setup(conn)
    root = tmp_path / "vault"
    for url, title in ((CARD, "Beta Jacket"), (BURIED, "Secret")):
        vault.write(root, {
            "url": url, "domain": "arcteryx.com", "title": title,
            "image": "https://example.test/coat.jpg", "description": "A light shell.",
            "category": "clothing", "tags": ["outdoor"], "shared_at": "2024-05-11T10:00:00",
        }, [])
    hidden.hide(conn, BURIED)
    state = app_module.app.state
    state.conn = conn
    state.index = portal.Index(root, hidden.all_urls(conn))
    state.index.load()
    monkeypatch.setattr(wishroutes, "_limiter", Limiter(per_minute=30))
    # nothing here may go out to the network
    started.clear()
    monkeypatch.setattr(wishfetch, "ensure", lambda state, wish: started.append(wish["id"]))
    return conn


started: list[int] = []


def browser(conn=None, name=""):
    """A browser of its own, signed in when a name is given."""
    cookies = {}
    if name:
        row = accounts.by_name(conn, name)
        if row is None:
            row, _ = accounts.join(conn, accounts.mint(conn, None), name, "correct horse battery")
        cookies[accounts.COOKIE] = accounts.start_session(conn, row["id"])
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app_module.app),
                             base_url="https://links.test", cookies=cookies)


async def new_list(owner, public=True, name="Birthday"):
    made = await owner.post("/wishlists/new", data={"name": name})
    assert made.status_code == 303 and made.headers["location"].endswith("#edit")
    token = made.headers["location"].split("/")[2].split("#")[0]
    listed = (await owner.get("/api/wishlists")).json()
    list_id = next(one["id"] for one in listed if one["token"] == token)
    if public:
        opened = await owner.post(f"/wishlists/{list_id}/public", data={"on": "1"})
        assert opened.status_code == 303
    return token, list_id


async def new_wish(owner, list_id, url=CARD):
    return (await owner.post(f"/wishlists/{list_id}/add", json={"url": url})).json()["item"]


def scenario(test):
    """Run an async test to its end without a plugin mark on each one."""
    def wrapped(conn):
        asyncio.run(test(conn))
    wrapped.__name__, wrapped.__doc__ = test.__name__, test.__doc__
    return wrapped


@scenario
async def test_the_door_stays_shut_for_the_owner_routes(conn):
    guest = browser()
    assert (await guest.get("/api/wishlists")).status_code == 401
    for path in ("new", "1/add", "1/rename", "1/public", "1/backdrop", "1/delete", "1/wish/1",
                 "1/wish/1/picture", "1/wish/1/remove"):
        assert (await guest.post(f"/wishlists/{path}")).status_code == 403


@scenario
async def test_two_guests_and_one_gift(conn):
    owner, first, second = browser(conn, "Darina"), browser(), browser()
    token, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id)
    path = f"/w/{token}/reserve/{wish['id']}"
    a, b = await asyncio.gather(first.post(path, headers=JSON), second.post(path, headers=JSON))
    assert sorted((a.status_code, b.status_code)) == [200, 409]
    winner, loser = (first, second) if a.status_code == 200 else (second, first)
    won, lost = (a, b) if a.status_code == 200 else (b, a)
    assert won.json()["item"]["mine"] and won.json()["item"]["reserved"]
    assert lost.json()["item"]["reserved"] and not lost.json()["item"]["mine"]
    cookie = won.headers["set-cookie"].lower()
    cookie += ";"
    for part in ("wish_guest=", "httponly", "samesite=lax", "secure", "path=/;"):
        assert part in cookie
    assert "set-cookie" not in lost.headers

    release = f"/w/{token}/release/{wish['id']}"
    assert (await loser.post(release, headers=JSON)).status_code == 403
    assert (await owner.post(release, headers=JSON)).status_code == 403
    freed = await winner.post(release, headers=JSON)
    assert freed.status_code == 200 and not freed.json()["item"]["reserved"]


@scenario
async def test_the_owner_sees_and_clears_a_reservation(conn):
    owner, guest = browser(conn, "Darina"), browser()
    token, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id)
    form = await guest.post(f"/w/{token}/reserve/{wish['id']}")
    assert form.status_code == 303
    assert form.headers["location"] == f"/w/{token}#wish-{wish['id']}"
    state = await owner.get(f"/w/{token}/state")
    assert state.headers["cache-control"] == "no-store"
    item, = state.json()["items"]
    assert item["reserved"] and not item["mine"]
    # whoever reserved it, nothing says who: neither the hash nor an account
    assert set(item) == {"id", "url", "domain", "title", "description", "image", "shot",
                         "price", "tags", "status", "reserved", "mine", "vault"}
    # what the vault holds is the owner's business, on every answer a guest gets
    for answer in (await guest.get(f"/w/{token}/state"),
                   await guest.post(f"/w/{token}/release/{wish['id']}", headers=JSON),
                   await guest.post(f"/w/{token}/reserve/{wish['id']}", headers=JSON)):
        assert answer.status_code == 200 and "vault" not in answer.text
    hashed = conn.execute("SELECT guest_hash FROM wish").fetchone()[0]
    for text in (state.text, (await owner.get(f"/w/{token}")).text):
        assert hashed not in text and guest.cookies["wish_guest"] not in text
    cleared = await owner.post(f"/wishlists/{list_id}/wish/{wish['id']}",
                               json={"clear_reservation": True})
    assert not cleared.json()["item"]["reserved"]


@scenario
async def test_a_private_list_is_not_there(conn):
    owner, other, guest = browser(conn, "Darina"), browser(conn, "Sasha"), browser()
    token, list_id = await new_list(owner, public=False)
    wish = await new_wish(owner, list_id)
    base = f"/wishlists/{list_id}/wish/{wish['id']}"
    shown = (await owner.post(f"{base}/picture", content=PNG)).json()["item"]["image"]
    for who in (guest, other):
        for path in (f"/w/{token}", f"/w/{token}/state", shown):
            assert (await who.get(path)).status_code == 404
        for verb in ("reserve", "release"):
            assert (await who.post(f"/w/{token}/{verb}/{wish['id']}")).status_code == 404
    for path in (f"/w/{token}", f"/w/{token}/state", shown):
        assert (await owner.get(path)).status_code == 200
    # opened, closed and opened again it is still the same link. saying the same
    # thing twice changes nothing, and saying nothing is refused
    for on, status in (("1", 200), ("0", 404), ("0", 404), ("1", 200), ("1", 200)):
        await owner.post(f"/wishlists/{list_id}/public", data={"on": on})
        assert (await guest.get(f"/w/{token}")).status_code == status
    # the script on the page asks for the answer alone, without the page
    for on in ("0", "1"):
        said = await owner.post(f"/wishlists/{list_id}/public", data={"on": on}, headers=JSON)
        assert (said.status_code, said.json()) == (200, {"public": on == "1"})
    for form in ({}, {"on": "yes"}):
        assert (await owner.post(f"/wishlists/{list_id}/public", data=form)).status_code == 400
    assert (await guest.get(f"/w/{token}")).status_code == 200


@scenario
async def test_the_owner_chooses_the_backdrop_and_a_guest_sees_it(conn):
    owner, guest = browser(conn, "Darina"), browser()
    token, list_id = await new_list(owner)
    path = f"/wishlists/{list_id}/backdrop"
    look = {"coast": "headland", "auto": False, "light": "moon", "weather": "snow", "fog": 0,
            "hand": "fog"}

    async def seen():
        text = (await guest.get(f"/w/{token}")).text
        return json.loads(text.split('id="wish-data">')[1].split("</script>")[0])["backdrop"]

    assert await seen() == wishes.BACKDROP
    assert (await owner.post(path, json=look)).status_code == 200
    for bad in ({}, [], look | {"fog": 101}, look | {"light": ["moon"]},
                look | {"auto": "false"}, look | {"hand": "land"}):
        refused = await owner.post(path, json=bad)
        assert refused.status_code == 400 and refused.json()["detail"]
    assert (await guest.post(path, json=wishes.BACKDROP)).status_code == 403
    other = await browser(conn, "Oleg").post(path, json=wishes.BACKDROP)
    assert other.status_code == 404
    assert await seen() == look


@scenario
async def test_an_edit_does_not_forget_who_reserved(conn):
    owner = browser(conn, "Darina")
    token, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id)
    await owner.post(f"/w/{token}/reserve/{wish['id']}", headers=JSON)
    saved = await owner.post(f"/wishlists/{list_id}/wish/{wish['id']}", json={"title": "Coat"})
    assert saved.json()["item"]["reserved"] and saved.json()["item"]["mine"]


@scenario
async def test_another_member_changes_nothing(conn):
    owner, other = browser(conn, "Darina"), browser(conn, "Sasha")
    token, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id)
    for path in ("add", "rename", "public", "backdrop", "delete", f"wish/{wish['id']}",
                 f"wish/{wish['id']}/picture", f"wish/{wish['id']}/remove"):
        refused = await other.post(f"/wishlists/{list_id}/{path}", json={"url": URL})
        assert refused.status_code == 404, path
    assert (await other.get("/api/wishlists")).json() == []
    assert (await owner.get(f"/w/{token}/state")).json()["items"] == [wish]


@scenario
async def test_a_card_is_copied_and_a_hidden_one_is_not(conn):
    owner = browser(conn, "Darina")
    _, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id)
    assert (wish["status"], wish["title"]) == ("loading", "Beta Jacket")
    assert (wish["image"], wish["tags"]) == ("https://example.test/coat.jpg", ["outdoor"])
    # this card has no price, so that alone is looked up behind it
    assert started == [wish["id"]]
    secret = await new_wish(owner, list_id, BURIED)
    assert (secret["status"], secret["title"]) == ("loading", "")
    assert started == [wish["id"], secret["id"]]
    listed, = (await owner.get("/api/wishlists", params={"url": CARD})).json()
    assert listed["has"] and listed["count"] == 2


@scenario
async def test_a_new_list_from_the_save_menu_holds_the_card(conn):
    owner, guest = browser(conn, "Darina"), browser()
    body = {"name": "Birthday", "url": CARD}
    assert (await guest.post("/api/wishlists", json=body)).status_code == 401
    made = await owner.post("/api/wishlists", json=body)
    assert made.status_code == 200
    one = made.json()
    assert (one["name"], one["public"], one["count"], one["has"]) == ("Birthday", False, 1, True)
    assert (await owner.get("/api/wishlists", params={"url": CARD})).json() == [one]
    item, = (await owner.get(f"/w/{one['token']}/state")).json()["items"]
    assert (item["status"], item["title"]) == ("loading", "Beta Jacket")
    assert set(started) == {item["id"]}
    assert (await guest.get(f"/w/{one['token']}")).status_code == 404


@scenario
async def test_a_refused_list_from_the_save_menu_leaves_nothing(conn):
    owner = browser(conn, "Darina")
    await new_list(owner)
    for body in ({"name": "birthday", "url": CARD}, {"name": " ", "url": CARD},
                 {"name": "Shoes", "url": "javascript:alert(1)"}, {"name": "Shoes"}):
        assert (await owner.post("/api/wishlists", json=body)).status_code == 400
    listed, = (await owner.get("/api/wishlists")).json()
    assert (listed["name"], listed["count"]) == ("Birthday", 0)


@scenario
async def test_looking_at_a_list_starts_what_a_restart_dropped(conn):
    owner = browser(conn, "Darina")
    token, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id, URL)
    started.clear()
    await browser().get(f"/w/{token}/state")
    await browser().get(f"/w/{token}")
    assert started == [wish["id"]] * 2


@scenario
async def test_what_is_not_a_link_is_refused(conn):
    owner = browser(conn, "Darina")
    _, list_id = await new_list(owner)
    add = f"/wishlists/{list_id}/add"
    for body in ({"url": "javascript:alert(1)"}, {"url": "shoes"}, {}, [], {"url": None}):
        assert (await owner.post(add, json=body)).status_code == 400
    wish = await new_wish(owner, list_id)
    assert (await owner.post(add, json={"url": CARD})).status_code == 400
    refused = await owner.post(f"/wishlists/{list_id}/wish/{wish['id']}",
                               json={"image": "javascript:alert(1)"})
    assert refused.status_code == 400
    assert (await owner.post(add, content=b"[" * 30000)).status_code == 400
    assert (await owner.post(add, content=b" " * 40000)).status_code == 413


@scenario
async def test_half_a_surrogate_does_not_reach_sqlite(conn):
    owner = browser(conn, "Darina")
    _, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id)
    saved = await owner.post(
        f"/wishlists/{list_id}/wish/{wish['id']}",
        content=rb'{"title": "Coat\ud83d\u0000 red", "tags": ["\ud83d", "warm"], "price": 90}')
    item = saved.json()["item"]
    assert (item["title"], item["tags"], item["price"]) == ("Coat red", ["warm"], "90")


@scenario
async def test_an_uploaded_picture(conn):
    owner = browser(conn, "Darina")
    token, list_id = await new_list(owner)
    wish = await new_wish(owner, list_id)
    base = f"/wishlists/{list_id}/wish/{wish['id']}"
    assert (await owner.post(f"{base}/picture", content=b"<svg/>")).status_code == 415
    big = PNG + b"0" * covers.PICTURE_MAX
    assert (await owner.post(f"{base}/picture", content=big)).status_code == 413
    shown = (await owner.post(f"{base}/picture", content=PNG)).json()["item"]["image"]
    assert shown.startswith(f"/w/{token}/img/{wish['id']}?v=")
    got = await browser().get(shown)
    assert got.content == PNG and got.headers["content-type"] == "image/png"
    assert got.headers["x-content-type-options"] == "nosniff"
    assert "immutable" in got.headers["cache-control"]
    # a form that sends the picture back as it was does not drop it
    kept = await owner.post(base, json={"title": "Coat", "image": shown})
    assert kept.json()["item"]["image"] == shown
    changed = await owner.post(base, json={"image": "https://cdn.example/b.jpg"})
    assert changed.json()["item"]["image"] == "https://cdn.example/b.jpg"
    assert (await browser().get(shown)).status_code == 404


@scenario
async def test_pictures_have_one_ceiling_together(conn):
    owner = browser(conn, "Darina")
    _, list_id = await new_list(owner)
    first, second = await new_wish(owner, list_id), await new_wish(owner, list_id, URL)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(covers, "PICTURES_MAX", len(PNG))
        for wish, status in ((first, 200), (second, 413)):
            path = f"/wishlists/{list_id}/wish/{wish['id']}/picture"
            assert (await owner.post(path, content=PNG)).status_code == status


@scenario
async def test_an_id_too_big_for_sqlite_is_no_id(conn):
    owner = browser(conn, "Darina")
    token, list_id = await new_list(owner)
    for big in (2**63, 10**30, -(10**30)):
        assert (await owner.get(f"/w/{token}/img/{big}")).status_code == 404
        assert (await owner.post(f"/w/{token}/reserve/{big}")).status_code == 404
        assert (await owner.post(f"/wishlists/{big}/delete")).status_code == 404
        assert (await owner.post(f"/wishlists/{list_id}/wish/{big}/remove")).status_code == 404


@scenario
async def test_names_removal_and_deletion(conn):
    owner = browser(conn, "Darina")
    token, list_id = await new_list(owner)
    clash = await owner.post("/wishlists/new", data={"name": "birthday"})
    assert clash.headers["location"] == "/u/Darina"
    bad = await owner.post(f"/wishlists/{list_id}/rename", data={"name": " "})
    assert bad.headers["location"] == f"/w/{token}?taken=1"
    assert (await owner.get(f"/w/{token}?taken=1")).status_code == 200
    good = await owner.post(f"/wishlists/{list_id}/rename", data={"name": "New year"})
    assert good.headers["location"] == f"/w/{token}"
    assert "New year" in (await owner.get("/u/Darina")).text
    wish = await new_wish(owner, list_id)
    gone = await owner.post(f"/wishlists/{list_id}/wish/{wish['id']}/remove")
    assert gone.json() == {"ok": True}
    assert (await owner.post(f"/wishlists/{list_id}/delete")).headers["location"] == "/u/Darina"
    assert (await owner.get(f"/w/{token}")).status_code == 404


@scenario
async def test_reserving_is_rate_limited(conn):
    guest = browser()
    codes = [(await guest.post("/w/none/reserve/1")).status_code for _ in range(31)]
    assert codes == [404] * 30 + [429]


@scenario
async def test_a_static_file_has_its_release_in_the_address_and_is_kept_for_good(conn):
    guest, script = browser(), assets.FOLDER / "wish" / "page.js"
    got = await guest.get(f"{assets.ROOT}/wish/page.js")
    assert got.status_code == 200 and got.content == script.read_bytes()
    assert got.headers["content-encoding"] == "gzip" and "javascript" in got.headers["content-type"]
    assert got.headers["cache-control"] == "public, max-age=31536000, immutable"


@scenario
async def test_an_address_of_another_release_leads_to_the_file_of_today(conn):
    guest = browser()
    for name in ("wish/page.js", "wish/scenes/cove/scene-coast.js", "wish/scenes/cove/scene.js", "wish/scenes/cove.jpg"):
        for path in (f"/static/0123456789ab/{name}", f"/static/{name}"):
            got = await guest.get(path)
            assert got.status_code == 307 and got.headers["cache-control"] == "no-cache"
            assert got.headers["location"].endswith(f"{assets.ROOT}/{name}")
            assert (await guest.get(got.headers["location"])).status_code == 200
    for name in ("no.js", "wish", "%2e%2e/assets.py", "wish/..%2f..%2fassets.py", "%2fetc%2fpasswd",
                 "wish/scenes/nowhere/scene.js", "0123456789ab/wish/page.js"):
        assert (await guest.get(f"/static/0123456789ab/{name}")).status_code == 404
    assert (await guest.get(f"{assets.ROOT}/no.js")).status_code == 404


@scenario
async def test_a_coast_is_its_own_land_and_the_shared_engine(conn):
    base, guest = f"{assets.ROOT}/wish/scenes/cove", browser()
    for name, folder in (("scene-coast.js", "cove"), ("scene.js", "engine"),
                         ("scene-worker.js", "engine")):
        got = await guest.get(f"{base}/{name}")
        assert got.status_code == 200 and got.content == (assets.SCENES / folder / name).read_bytes()
        assert "immutable" in got.headers["cache-control"]
    assert (await guest.get(f"{base}.jpg")).status_code == 200
    for path in (f"{base}/%2e%2e/cove.jpg", f"{base}/..%2f..%2fpage.js", f"{base}/no.js",
                 f"{assets.ROOT}/wish/scenes/nowhere/scene.js"):
        assert (await guest.get(path)).status_code == 404


def test_the_land_of_a_coast_wins_over_the_engine(tmp_path):
    for folder in ("cove", "engine"):
        (tmp_path / folder).mkdir()
        (tmp_path / folder / "scene-land.js").write_text(folder)
    (tmp_path / "engine" / "scene.js").write_text("engine")
    (tmp_path / "secret.js").write_text("no")
    files = assets.coast_files(tmp_path / "cove")
    assert files.lookup_path("scene-land.js")[0] == str(tmp_path / "cove" / "scene-land.js")
    assert files.lookup_path("scene.js")[0] == str(tmp_path / "engine" / "scene.js")
    assert files.lookup_path("../secret.js") == ("", None)


@scenario
async def test_only_a_member_is_led_to_the_owners_page(conn):
    owner, other = browser(conn, "Darina"), browser(conn, "Sasha")
    token, _ = await new_list(owner)
    assert 'href="/u/Darina"' in (await other.get(f"/w/{token}")).text
    assert 'href="/u/Darina"' not in (await browser().get(f"/w/{token}")).text
