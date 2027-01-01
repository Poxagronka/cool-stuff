"""Wishlists in the database, and what reading a page may and may not change."""

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest

from tglinks import (
    accounts, categorize, covers, db, enrich, gitvault, pictures, portal, wishes, wishfetch, wishpics,
)

URL = "https://shop.example/red-shoes"
LOOK = {"coast": "headland", "auto": False, "light": "moon", "weather": "snow", "fog": 0,
        "hand": "fog"}


@pytest.fixture
def conn(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    accounts.setup(conn)
    wishes.setup(conn)
    return conn


@pytest.fixture
def mine(conn):
    return wishes.create(conn, 1, "Birthday")


def add(conn, row, url=URL, known=None):
    return wishes.add(conn, row["owner"], row["id"], url, known)


# ------------------------------------------------------------------ the data


def test_a_name_is_one_list_whatever_its_case(conn, mine):
    assert mine["name"] == "Birthday" and mine["public"] == 0
    assert wishes.create(conn, 1, "birthday") is None
    assert not conn.in_transaction
    assert wishes.create(conn, 1, " \x00 ") is None
    assert wishes.create(conn, 1, "x" * 61) is None
    assert wishes.create(conn, 2, "Birthday") is not None
    other = wishes.create(conn, 1, "New year")
    assert not wishes.rename(conn, 1, other["id"], "BIRTHDAY")
    # an open one keeps the scripts on the machine out of the database
    assert not conn.in_transaction


def test_an_old_database_gets_the_default_backdrop(tmp_path):
    old = db.connect(tmp_path / "old.db")
    old.executescript(wishes.SCHEMA)
    assert "backdrop" not in {r["name"] for r in old.execute("PRAGMA table_info(wishlist)")}
    old.execute("INSERT INTO wishlist(owner, name, token, created_at) VALUES(1, 'Old', 't', '')")
    old.commit()
    old.close()
    conn = db.connect(tmp_path / "old.db")
    wishes.setup(conn)
    row = wishes.list_by_id(conn, 1)
    assert (row["name"], json.loads(row["backdrop"])) == ("Old", wishes.BACKDROP)
    wishes.set_backdrop(conn, 1, 1, LOOK)
    # the next start finds the column and leaves the choice alone
    wishes.setup(conn)
    assert json.loads(wishes.list_by_id(conn, 1)["backdrop"]) == LOOK


def test_only_the_owner_sets_the_backdrop(conn, mine):
    def stored():
        return json.loads(wishes.list_by_id(conn, mine["id"])["backdrop"])
    assert wishes.BACKDROP["auto"] is True
    assert stored() == wishes.BACKDROP == wishes.clean_backdrop(wishes.BACKDROP)
    assert not wishes.set_backdrop(conn, 2, mine["id"], LOOK)
    assert stored() == wishes.BACKDROP
    assert wishes.set_backdrop(conn, 1, mine["id"], LOOK)
    assert stored() == LOOK


def test_settings_from_before_the_dynamic_ones_are_custom(conn, mine):
    old = {name: value for name, value in LOOK.items() if name != "auto"}
    wishes.set_backdrop(conn, 1, mine["id"], old)
    assert wishes.backdrop_of(wishes.list_by_id(conn, mine["id"])) == LOOK


def test_settings_from_before_the_choice_of_the_hand_move_the_land_too(conn, mine):
    # a tab that was open during the release posts them, and the database holds them
    old = {name: value for name, value in LOOK.items() if name != "hand"}
    assert wishes.clean_backdrop(old) == LOOK | {"hand": "all"}
    conn.execute("UPDATE wishlist SET backdrop = ?", (json.dumps(old),))
    assert wishes.backdrop_of(wishes.list_by_id(conn, mine["id"])) == LOOK | {"hand": "all"}


@pytest.mark.parametrize("bad", ["", "land", None, True, ["fog"], {}])
def test_an_unknown_hand_is_refused(bad):
    assert wishes.clean_backdrop(LOOK | {"hand": bad}) is None


@pytest.mark.parametrize("raw", [
    "", "{", "null", "[]", "{}", json.dumps(LOOK | {"coast": "gone"}),
    json.dumps({"coast": "cove"})])
def test_a_broken_backdrop_in_the_database_gives_way_to_the_default(conn, mine, raw):
    conn.execute("UPDATE wishlist SET backdrop = ?", (raw,))
    assert wishes.backdrop_of(wishes.list_by_id(conn, mine["id"])) == wishes.BACKDROP


@pytest.mark.parametrize("bad", [
    {"coast": "bay"}, {"coast": "../x"}, {"light": "storm"}, {"light": None}, {"weather": ["rain"]},
    {"weather": {}}, {"fog": -1}, {"fog": 101}, {"fog": "40"}, {"fog": 4.5}, {"fog": True},
    {"fog": None}, {"auto": 1}, {"auto": "true"}, {"auto": None}])
def test_a_backdrop_is_known_values_only(bad):
    assert wishes.clean_backdrop(LOOK | {"extra": 1}) == LOOK
    assert wishes.clean_backdrop(LOOK | bad) is None
    assert wishes.clean_backdrop({k: v for k, v in LOOK.items() if k not in bad}) is None


@pytest.mark.parametrize("raw", [
    "javascript:alert(1)", "data:text/html,x", "ftp://shop.example/x", "", None, "shoes",
    "red shoes", "https://", "https://shop.example:port/", "java\nscript:alert(1)", ["x"],
    "https://shop.example/" + "x" * 2000,
])
def test_only_a_web_link_is_a_wish(raw):
    assert wishes.web_url(raw) == ""


def test_a_link_without_a_scheme_gets_one():
    assert wishes.web_url(" shop.example/x\ud800 ") == "https://shop.example/x"


def test_the_same_product_is_added_once(conn, mine):
    assert add(conn, mine)["status"] == "loading"
    assert isinstance(add(conn, mine), str)
    assert isinstance(add(conn, mine, URL + "?utm_source=mail"), str)
    assert len(wishes.wishes_of(conn, mine["id"])) == 1


def test_the_save_menu_knows_the_product_by_another_address(conn, mine):
    add(conn, mine, f"{URL}?utm_source=mail")
    assert wishes.holding(conn, 1, URL) == {mine["id"]}
    assert wishes.holding(conn, 2, URL) == wishes.holding(conn, 1, "http://[x") == set()


def test_a_database_from_before_the_retries_opens(conn, mine):
    """Its empty gifts get one more reading, and only once."""
    wish = add(conn, mine, known={"title": "shop.example"})
    full = add(conn, mine, f"{URL}/2", known={"title": "Shoes"})
    conn.execute("UPDATE wish SET status = 'ready'")
    conn.execute("ALTER TABLE wish DROP COLUMN retry_at")
    wishes.setup(conn)
    assert wishfetch.due(wishes.wish_by_id(conn, wish["id"]))
    assert not wishfetch.due(wishes.wish_by_id(conn, full["id"]))
    wishes.finish(conn, wish["id"], {})
    wishes.setup(conn)
    assert not wishfetch.due(wishes.wish_by_id(conn, wish["id"]))


def test_a_list_has_a_ceiling(conn, mine, monkeypatch):
    monkeypatch.setattr(wishes, "WISHES_MAX", 1)
    add(conn, mine)
    assert "full" in add(conn, mine, "https://shop.example/other")


def test_another_member_changes_nothing(conn, mine):
    wish = add(conn, mine, known={"title": "Shoes"})
    assert isinstance(wishes.add(conn, 2, mine["id"], "https://a.example/", {}), str)
    assert not wishes.edit(conn, 2, mine["id"], wish["id"], {"title": "x"})
    assert not wishpics.put_picture(conn, 2, mine["id"], wish["id"], "image/png", b"x")
    assert not wishes.remove(conn, 2, mine["id"], wish["id"])
    assert not wishes.rename(conn, 2, mine["id"], "x")
    assert not wishes.set_public(conn, 2, mine["id"], True)
    assert not wishes.delete(conn, 2, mine["id"])
    assert wishes.wish_by_id(conn, wish["id"])["title"] == "Shoes"


def test_a_wish_is_not_reached_through_another_list(conn, mine):
    """The owner check is on the list, so the wish has to be on that very list."""
    wish = add(conn, mine)
    theirs = wishes.create(conn, 2, "Mine")
    assert not wishes.edit(conn, 2, theirs["id"], wish["id"], {"title": "x"})
    assert not wishes.remove(conn, 2, theirs["id"], wish["id"])
    assert not wishes.reserve(conn, theirs["id"], wish["id"], "g")


def test_one_of_two_guests_wins(conn, mine):
    wish = add(conn, mine)
    first, second = wishes.hash_guest("a"), wishes.hash_guest("b")
    assert wishes.reserve(conn, mine["id"], wish["id"], first)
    assert not wishes.reserve(conn, mine["id"], wish["id"], second)
    assert not wishes.release(conn, mine["id"], wish["id"], second)
    assert not wishes.release(conn, mine["id"], wish["id"], "")
    row = wishes.wish_by_id(conn, wish["id"])
    assert wishes.public(row, first)["mine"] and not wishes.public(row, second)["mine"]
    assert wishes.release(conn, mine["id"], wish["id"], first)
    # a free wish is nobody's, the browser without a cookie included
    assert not wishes.public(wishes.wish_by_id(conn, wish["id"]), "")["mine"]


def test_deleting_a_list_takes_everything_with_it(conn, mine):
    wish = add(conn, mine)
    wishpics.put_picture(conn, 1, mine["id"], wish["id"], "image/png", b"x")
    kept = add(conn, wishes.create(conn, 1, "Other"))
    assert wishes.delete(conn, 1, mine["id"])
    assert conn.execute("SELECT COUNT(*) FROM wish_image").fetchone()[0] == 0
    assert [r["id"] for r in conn.execute("SELECT id FROM wish")] == [kept["id"]]


def test_the_cover_and_the_counts(conn, mine):
    first = add(conn, mine, known={"image": "https://cdn.example/a.jpg"})
    add(conn, mine, "https://shop.example/no-picture", known={})
    wishes.reserve(conn, mine["id"], first["id"], "g")
    row, = wishpics.shelf(conn, 1, only_public=False)
    assert (row["count"], row["reserved"]) == (2, 1)
    assert row["covers"] == ["https://cdn.example/a.jpg"]
    wishpics.put_picture(conn, 1, mine["id"], first["id"], "image/png", b"x")
    for n in range(4):
        add(conn, mine, f"https://shop.example/{n}", known={"image": f"https://cdn.example/{n}"})
    row, = wishpics.shelf(conn, 1, only_public=False)
    assert row["covers"] == [f"https://cdn.example/{n}" for n in (3, 2, 1, 0)]
    covers.put(conn, "wishlist", mine["id"], "image/png", b"x")
    row, = wishpics.shelf(conn, 1, only_public=False)
    assert len(row["covers"]) == 1 and row["covers"][0].startswith(f"/w/{mine['token']}/cover?v=")
    assert wishes.lists_of(conn, 1, only_public=True) == []


# --------------------------------------------------------------- the reading


def page(monkeypatch, meta, title="Red shoes"):
    async def enriched(url, preview=None):
        return meta

    async def nothing(*args, **kwargs):
        return ""

    async def sorted_out(url, facts, context, chain=""):
        assert context == []
        return {**categorize.FALLBACK, "title": title or facts["title"] or facts["domain"],
                "tags": ["shoes"]}

    monkeypatch.setattr(enrich, "enrich", enriched)
    monkeypatch.setattr(enrich, "full_page", nothing)
    monkeypatch.setattr(pictures, "from_brand", nothing)
    monkeypatch.setattr(pictures, "from_search", nothing)
    monkeypatch.setattr(categorize, "classify", sorted_out)


@pytest.fixture(autouse=True)
def no_push(monkeypatch):
    monkeypatch.setattr(gitvault, "VAULT_REPO", "")


def state_of(conn, root):
    return SimpleNamespace(conn=conn, vault=root, index=portal.Index(root), writes=asyncio.Lock())


async def read(conn, wish_id, root):
    wishfetch.ensure(state_of(conn, root), wishes.wish_by_id(conn, wish_id))
    await wishfetch._running[wish_id]


def test_the_page_fills_the_wish(conn, mine, monkeypatch, tmp_path):
    wish = add(conn, mine)
    page(monkeypatch, enrich.Meta(
        url=URL, title="Shoes | Shop", description="Red.", image="/a.jpg", price="90 EUR",
        http_status=200))
    asyncio.run(read(conn, wish["id"], tmp_path))
    got = wishes.public(wishes.wish_by_id(conn, wish["id"]))
    assert (got["status"], got["title"]) == ("ready", "Red shoes")
    assert (got["price"], got["image"]) == ("90 EUR", "https://shop.example/a.jpg")
    assert got["tags"] == ["shoes"]


def test_what_the_owner_wrote_meanwhile_stays(conn, mine, monkeypatch, tmp_path):
    wish = add(conn, mine)
    page(monkeypatch, enrich.Meta(url=URL, title="Shop", description="Red.", price="90"))
    wishes.edit(conn, 1, mine["id"], wish["id"], {"title": "These ones", "tags": ["gift"]})
    asyncio.run(read(conn, wish["id"], tmp_path))
    got = wishes.public(wishes.wish_by_id(conn, wish["id"]))
    assert (got["title"], got["tags"], got["price"]) == ("These ones", ["gift"], "90")


def test_a_challenge_page_does_not_name_the_wish(conn, mine, monkeypatch, tmp_path):
    wish = add(conn, mine)
    page(monkeypatch, enrich.Meta(url=URL, title="Just a moment...", http_status=200), title="")
    asyncio.run(read(conn, wish["id"], tmp_path))
    assert wishes.wish_by_id(conn, wish["id"])["title"] == "shop.example"


def test_a_failed_reading_still_ends(conn, mine, monkeypatch, tmp_path):
    async def broken(url, preview=None):
        raise RuntimeError("no")

    wish = add(conn, mine)
    monkeypatch.setattr(enrich, "enrich", broken)
    asyncio.run(read(conn, wish["id"], tmp_path))
    row = wishes.wish_by_id(conn, wish["id"])
    assert (row["status"], row["title"]) == ("ready", "shop.example")


def test_running_out_of_time_keeps_what_is_in(conn, mine, monkeypatch, tmp_path):
    async def stuck(*args, **kwargs):
        await asyncio.sleep(60)

    # a link too private for the vault is read directly
    wish = add(conn, mine, "https://paypal.com/x")
    page(monkeypatch, enrich.Meta(url=URL, title="Shoes", description="Red."))
    monkeypatch.setattr(categorize, "classify", stuck)
    monkeypatch.setattr(wishfetch, "PATIENCE", 0.05)
    asyncio.run(read(conn, wish["id"], tmp_path))
    row = wishes.wish_by_id(conn, wish["id"])
    assert (row["status"], row["title"]) == ("ready", "Shoes")


def test_a_wish_removed_while_it_loads(conn, mine, monkeypatch, tmp_path):
    """Its id is not handed to the next wish, so the late answer lands nowhere."""
    wish = add(conn, mine)

    async def removing(url, preview=None):
        wishes.remove(conn, 1, mine["id"], wish["id"])
        add(conn, mine, "https://shop.example/next")
        return enrich.Meta(url=url, title="Late")

    page(monkeypatch, None)
    monkeypatch.setattr(enrich, "enrich", removing)
    asyncio.run(read(conn, wish["id"], tmp_path))
    row, = wishes.wishes_of(conn, mine["id"])
    assert row["id"] != wish["id"] and row["title"] == "" and row["status"] == "loading"


def test_one_page_is_read_once_and_two_at_most(conn, mine, monkeypatch, tmp_path):
    ids = [add(conn, mine, f"https://shop.example/{n}")["id"] for n in range(5)]
    now, most, calls = 0, 0, 0

    async def slow(url, preview=None):
        nonlocal now, most, calls
        calls, now = calls + 1, now + 1
        most = max(most, now)
        await asyncio.sleep(0.01)
        now -= 1
        return enrich.Meta(url=url, title="T")

    async def everything():
        monkeypatch.setattr(wishfetch, "_slots", asyncio.Semaphore(2))
        # kept out of the vault: the notes are written one at a time anyway
        conn.execute("UPDATE wish SET kept_out = 1")
        for wish_id in ids * 2:
            wishfetch.ensure(state_of(conn, tmp_path), wishes.wish_by_id(conn, wish_id))
        await asyncio.gather(*wishfetch._running.values())

    page(monkeypatch, None)
    monkeypatch.setattr(enrich, "enrich", slow)
    asyncio.run(everything())
    assert (calls, most) == (5, 2)
    assert {r["status"] for r in wishes.wishes_of(conn, mine["id"])} == {"ready"}


def test_tags_and_text_are_cut_to_size():
    out = wishes.cleaned({"title": "x" * 300, "tags": ["#A", "a", "", "b" * 90, *"cdefghijk"],
                          "price": "9\ud800\x07 EUR", "guest_hash": "x", "status": "ready"})
    assert len(out["title"]) == 200 and out["price"] == "9 EUR"
    tags = json.loads(out["tags"])
    assert tags[0] == "a" and len(tags) == 8 and max(map(len, tags)) == 40
    assert set(out) == {"title", "tags", "price"}


def test_the_price_comes_with_its_currency():
    head = '<meta property="product:price:amount" content="{}">' \
           '<meta property="product:price:currency" content="EUR">'
    assert enrich._from_html(head.format("90"), URL).price == "90 EUR"
    assert enrich._from_html(head.format("90 EUR"), URL).price == "90 EUR"


def test_the_ladder_says_where_a_redirect_ended():
    def shop(request):
        if request.url.host == "bit.ly":
            return httpx.Response(302, headers={"location": "https://www.paypal.com/x"})
        return httpx.Response(200, html="<title>Invoice</title>")

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(shop),
                                     follow_redirects=True) as client:
            return [await tier(client, "https://bit.ly/abc")
                    for tier in (enrich.tier_chrome, enrich.tier_crawlers)]

    for meta in asyncio.run(go()):
        assert (meta.url, meta.landed) == ("https://bit.ly/abc", "https://www.paypal.com/x")


def test_a_browser_gets_the_small_picture_beside_the_one_to_edit(conn, mine):
    full = "https://shop.example/cdn/shop/a.jpg?v=1"
    out = wishes.public(add(conn, mine, known={"image": full}))
    assert (out["image"], out["shot"]) == (full, f"{full}&width=800")
