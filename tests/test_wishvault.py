"""A gift in the vault: one note, no names, and a member who may take it back."""

import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest

from tglinks import (
    accounts, boards, categorize, db, enrich, gitvault, hidden, pictures, pipeline, portal,
    triage, wishes, wishfetch,
)
from tglinks import app as app_module

URL = "https://shop.example/red-shoes"
CHAT = {"chat_id": -1001, "msg_id": 7, "sent_at": "2030-01-01T10:00:00+00:00",
        "author": "Dima", "text": "look at these", "reply_to": None}


@pytest.fixture
def site(tmp_path, monkeypatch):
    conn = db.connect(tmp_path / "t.db")
    for part in (accounts, hidden, boards, wishes):
        part.setup(conn)
    state = SimpleNamespace(conn=conn, vault=tmp_path / "vault", writes=asyncio.Lock(),
                            index=portal.Index(tmp_path / "vault"), fetched=[], pushed=[])

    async def enriched(url, preview=None):
        state.fetched.append(url)
        return enrich.Meta(url=url, title="Shoes", description="Red.", price="90 EUR",
                           image="/a.jpg", http_status=200)

    async def sorted_out(url, facts, context, chain=""):
        return {**categorize.FALLBACK, "title": "Red shoes", "description": "Red ones.",
                "tags": ["shoes"], "category": "clothing"}

    async def nothing(*args, **kwargs):
        return ""

    async def push(root, message):
        state.pushed.append(message)

    monkeypatch.setattr(enrich, "enrich", enriched)
    monkeypatch.setattr(enrich, "full_page", nothing)
    monkeypatch.setattr(pictures, "from_brand", nothing)
    monkeypatch.setattr(pictures, "from_search", nothing)
    monkeypatch.setattr(categorize, "classify", sorted_out)
    monkeypatch.setattr(gitvault, "VAULT_REPO", "somewhere")
    monkeypatch.setattr(gitvault, "commit_push", push)
    state.mine = wishes.create(conn, 1, "Birthday of Darina")
    return state


def notes(site):
    return [p.read_text(encoding="utf-8") for p in (site.vault / "links").rglob("*.md")]


def answer(site, wish):
    return wishes.public(wishes.wish_by_id(site.conn, wish["id"]), mine=True)


async def settle(site, wish):
    now = wishes.wish_by_id(site.conn, wish["id"])
    if now and wishfetch.due(now):
        wishfetch.ensure(site, now)
    if wish["id"] in wishfetch._running:
        await wishfetch._running[wish["id"]]


async def give(site, url=URL, row=None):
    row = row or site.mine
    wish = wishes.add(site.conn, row["owner"], row["id"], url, wishfetch.from_card(site, url))
    await settle(site, wish)
    return wish


async def switch(site, wish, on):
    wishes.choose_vault(site.conn, wishes.wish_by_id(site.conn, wish["id"]), on)
    await settle(site, wish)


def posted(site, message=CHAT, url=URL):
    """The same link out of the chat, handled the way the webhook does it."""
    pipeline.store_message(site.conn, message)
    cluster = pipeline.store_link(site.conn, message, url)
    site.conn.commit()
    return pipeline.process_entry(site.conn, cluster, site.vault)


def test_a_new_link_is_one_note_and_one_fetch(site):
    wish = asyncio.run(give(site))
    note, = notes(site)
    assert site.fetched == [URL]
    got = answer(site, wish)
    assert (got["status"], got["title"], got["price"]) == ("ready", "Red shoes", "90 EUR")
    assert (got["image"], got["tags"]) == ("https://shop.example/a.jpg", ["shoes"])
    assert got["vault"] is True
    assert URL in site.index.by_url and site.pushed == ["link: Red shoes"]
    # the note says where it came from and not from whom
    assert "source: site" in note and "shared_by: ''" in note
    for word in ("Darina", "Birthday", "From the chat", "tg_link"):
        assert word not in note
    item = site.index.by_url[URL].public()
    assert item["date"] and item["by"] == "" and item["source"] == "site"


def test_a_link_the_vault_has_makes_nothing(site):
    async def go():
        await posted(site)
        site.index.load()
        site.fetched.clear()
        return await give(site, URL + "?utm_source=mail")

    wish = asyncio.run(go())
    assert site.fetched == [] and len(notes(site)) == 1
    assert answer(site, wish)["title"] == "Red shoes" and answer(site, wish)["vault"] is None
    assert site.conn.execute("SELECT COUNT(*) FROM link").fetchone()[0] == 1


def test_a_hidden_card_is_read_and_not_written_again(site):
    async def go():
        await posted(site)
        site.index.set_hidden({URL})
        return await give(site)

    wish = asyncio.run(go())
    assert answer(site, wish)["status"] == "ready" and answer(site, wish)["vault"] is None
    assert len(notes(site)) == 1 and URL not in site.index.by_url


def test_out_of_the_vault_and_back(site):
    async def go():
        wish = await give(site)
        wishes.edit(site.conn, 1, site.mine["id"], wish["id"], {"title": "Mine"})
        await switch(site, wish, False)
        assert notes(site) == [] and URL not in site.index.by_url
        assert site.conn.execute("SELECT COUNT(*) FROM entry").fetchone()[0] == 0
        assert site.pushed[-1] == "remove: Red shoes"
        assert answer(site, wish)["vault"] is False

        wishes.choose_vault(site.conn, wishes.wish_by_id(site.conn, wish["id"]), True)
        assert answer(site, wish)["status"] == "ready" and answer(site, wish)["vault"] is True
        await settle(site, wish)
        return wish

    wish = asyncio.run(go())
    assert len(notes(site)) == 1 and URL in site.index.by_url
    assert (answer(site, wish)["title"], answer(site, wish)["vault"]) == ("Mine", True)
    assert not wishfetch.due(wishes.wish_by_id(site.conn, wish["id"]))


def test_what_the_chat_also_posted_stays(site):
    async def go():
        wish = await give(site)
        await posted(site)
        assert answer(site, wish)["vault"] is None
        await switch(site, wish, False)
        # and the row alone goes when the chat came in just before the hiding
        pipeline.retract(site.conn, pipeline.SITE_CHAT, wish["id"], site.vault)

    asyncio.run(go())
    note, = notes(site)
    assert "source: chat" in note and "shared_by: Dima" in note and "look at these" in note


def test_the_chat_posts_a_link_a_member_hid(site):
    async def go():
        wish = await give(site)
        await switch(site, wish, False)
        await posted(site)
        return wish

    wish = asyncio.run(go())
    note, = notes(site)
    assert "source: chat" in note and answer(site, wish)["vault"] is False


def test_the_second_gift_with_the_link_has_no_say(site):
    async def go():
        theirs = wishes.create(site.conn, 2, "Other")
        return await give(site), await give(site, row=theirs)

    first, second = asyncio.run(go())
    assert answer(site, first)["vault"] is True and answer(site, second)["vault"] is None
    assert len(site.fetched) == 1 and len(notes(site)) == 1


@pytest.mark.parametrize("url", [
    "https://www.paypal.com/invoice/1",
    "https://www.google.com/url?q=https://www.paypal.com/invoice/1",
])
def test_a_private_host_never_reaches_the_vault(site, url):
    wish = asyncio.run(give(site, url))
    assert notes(site) == [] and site.pushed == []
    assert answer(site, wish)["status"] == "ready" and answer(site, wish)["vault"] is False
    assert site.conn.execute("SELECT COUNT(*) FROM link").fetchone()[0] == 0


def test_a_gift_that_folds_into_an_older_link(site, monkeypatch):
    """Two addresses of one page: the older cluster keeps the note and it is not the gift's."""
    async def go():
        await posted(site)
        site.index.load()
        monkeypatch.setattr(enrich, "final_url", lambda url, meta: URL)
        return await give(site, "https://shop.example/s/123")

    wish = asyncio.run(go())
    assert len(notes(site)) == 1
    assert answer(site, wish)["status"] == "ready" and answer(site, wish)["vault"] is None


def test_the_owners_private_copy_goes_back_to_the_gate(site):
    private = {**CHAT, "chat_id": 777, "author": "Sasha", "private": True}

    async def go():
        pipeline.store_message(site.conn, private)
        pipeline.store_link(site.conn, private, URL)
        wish = await give(site)
        note, = notes(site)
        assert "Sasha" not in note and "look at these" not in note and "source: site" in note
        assert answer(site, wish)["vault"] is True
        await switch(site, wish, False)

    asyncio.run(go())
    entry = site.conn.execute("SELECT status, note_path FROM entry").fetchone()
    assert notes(site) == [] and tuple(entry) == ("new", None)


def test_the_switch_does_nothing_while_the_page_is_being_read(site):
    """There is no answer yet to say no to, and the member is not shown the switch."""
    wish = wishes.add(site.conn, 1, site.mine["id"], URL)
    wishes.choose_vault(site.conn, wish, False)
    assert wishes.wish_by_id(site.conn, wish["id"])["kept_out"] == 0
    bank = wishes.add(site.conn, 1, site.mine["id"], "https://paypal.com/x")
    wishes.choose_vault(site.conn, bank, True)
    assert wishes.wish_by_id(site.conn, bank["id"])["kept_out"] == 1


def test_hidden_again_on_the_way_back(site, monkeypatch):
    fast = enrich.enrich

    async def go():
        wish = await give(site)
        await switch(site, wish, False)

        async def hiding(url, preview=None):
            wishes.choose_vault(site.conn, wishes.wish_by_id(site.conn, wish["id"]), False)
            return await fast(url)

        monkeypatch.setattr(enrich, "enrich", hiding)
        await switch(site, wish, True)
        return wish

    wish = asyncio.run(go())
    assert notes(site) == [] and answer(site, wish)["vault"] is False


@pytest.mark.parametrize("how", ["resolved", "landed"])
def test_a_short_link_to_a_private_host_never_reaches_the_vault(site, monkeypatch, how):
    bank = "https://www.paypal.com/invoice/1"

    async def redirected(url, preview=None):
        return enrich.Meta(url=url, title="Invoice", http_status=200,
                           landed=bank if how == "landed" else url)

    monkeypatch.setattr(enrich, "enrich", redirected)
    if how == "resolved":
        monkeypatch.setattr(enrich, "final_url", lambda url, meta: bank)
    wish = asyncio.run(give(site, "https://bit.ly/abc"))
    assert notes(site) == [] and site.pushed == []
    assert answer(site, wish)["status"] == "ready" and answer(site, wish)["vault"] is None
    assert site.conn.execute("SELECT COUNT(*) FROM entry").fetchone()[0] == 0


def test_a_slow_page_is_read_once(site, monkeypatch):
    calls = []

    async def stuck(url, *rest, **kwargs):
        calls.append(url)
        await asyncio.sleep(60)

    monkeypatch.setattr(categorize, "classify", stuck)
    monkeypatch.setattr(wishfetch, "PATIENCE", 0.05)
    wish = asyncio.run(give(site))
    assert (len(calls), site.fetched) == (1, [URL])
    got = answer(site, wish)
    assert (got["status"], got["title"], got["vault"]) == ("ready", "Shoes", None)
    # what the page had said before the model ran out of time is still good
    assert (got["price"], got["image"]) == ("90 EUR", "https://shop.example/a.jpg")


def test_a_gift_does_not_take_over_an_older_note(site, monkeypatch):
    """The owner's own link has been through the gate and has its note."""
    private = {**CHAT, "chat_id": 777, "author": "Sasha", "private": True}

    async def allowed(*args):
        return True, ""

    async def go():
        monkeypatch.setattr(triage, "keep", allowed)
        await posted(site, private)
        site.index.load()
        before = notes(site)
        monkeypatch.setattr(enrich, "final_url", lambda url, meta: URL)
        wish = await give(site, "https://shop.example/s/123")
        assert answer(site, wish)["vault"] is None and answer(site, wish)["title"] == "Red shoes"
        await switch(site, wish, False)
        assert notes(site) == before and "source: saved" in before[0]

    asyncio.run(go())
    assert site.conn.execute("SELECT status FROM entry").fetchone()[0] == "ok"
    assert URL in site.index.by_url


async def member(site, monkeypatch):
    """Darina's browser on the real app, wired to this vault."""
    for name in ("conn", "vault", "index", "writes"):
        monkeypatch.setattr(app_module.app.state, name, getattr(site, name), raising=False)
    row, _ = accounts.join(site.conn, accounts.mint(site.conn, None), "Darina",
                           "correct horse battery")
    assert row["id"] == site.mine["owner"]
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app_module.app), base_url="https://links.test",
        cookies={accounts.COOKIE: accounts.start_session(site.conn, row["id"])})


@pytest.mark.parametrize("whole_list", [False, True])
@pytest.mark.parametrize("hide", [False, True])
def test_a_removed_gift_takes_only_a_hidden_note(site, monkeypatch, whole_list, hide):
    async def go():
        owner = await member(site, monkeypatch)
        base = f"/wishlists/{site.mine['id']}"
        item = (await owner.post(f"{base}/add", json={"url": URL})).json()["item"]
        await asyncio.gather(*wishfetch._running.values())
        assert len(notes(site)) == 1
        path = f"{base}/wish/{item['id']}"
        # other gifts take both places, so the hiding has not begun by the removal
        busy = asyncio.Semaphore(0)
        monkeypatch.setattr(wishfetch, "_slots", busy)
        if hide:
            await owner.post(path, json={"in_vault": False})
            assert len(notes(site)) == 1
        gone = await owner.post(f"{base}/delete" if whole_list else f"{path}/remove")
        assert gone.status_code == (303 if whole_list else 200)
        busy.release()
        await asyncio.gather(*wishfetch._running.values(), *wishfetch._leaving)

    asyncio.run(go())
    assert len(notes(site)) == (0 if hide else 1)
    assert (URL in site.index.by_url) is not hide
    assert site.conn.execute("SELECT COUNT(*) FROM wish").fetchone()[0] == 0


def test_a_note_that_fails_still_leaves_a_gift(site, monkeypatch):
    async def broken(*args):
        raise RuntimeError("no")

    monkeypatch.setattr(pipeline, "process_entry", broken)
    wish = asyncio.run(give(site))
    assert answer(site, wish)["title"] == "Red shoes" and answer(site, wish)["vault"] is None
    assert site.conn.execute("SELECT COUNT(*) FROM entry").fetchone()[0] == 0


def test_a_push_that_fails_costs_the_gift_nothing(site, monkeypatch):
    async def broken(*args):
        raise OSError("no git")

    monkeypatch.setattr(gitvault, "commit_push", broken)
    wish = asyncio.run(give(site))
    assert answer(site, wish)["title"] == "Red shoes" and answer(site, wish)["vault"] is True


def test_the_switch_over_http(site, monkeypatch):
    async def go():
        owner = await member(site, monkeypatch)
        base = f"/wishlists/{site.mine['id']}"
        item = (await owner.post(f"{base}/add", json={"url": URL})).json()["item"]
        assert item["vault"] is None and item["status"] == "loading"
        await asyncio.gather(*wishfetch._running.values())
        state, = (await owner.get(f"/w/{site.mine['token']}/state")).json()["items"]
        assert state["vault"] is True
        path = f"{base}/wish/{item['id']}"
        off = await owner.post(path, json={"in_vault": False, "title": "Coat"})
        assert (off.json()["item"]["vault"], off.json()["item"]["title"]) == (False, "Coat")
        await asyncio.gather(*wishfetch._running.values())
        assert notes(site) == []

        bank = (await owner.post(f"{base}/add", json={"url": "https://paypal.com/x"})).json()
        await asyncio.gather(*wishfetch._running.values())
        refused = await owner.post(f"{base}/wish/{bank['item']['id']}", json={"in_vault": True})
        assert refused.status_code == 400

    asyncio.run(go())


def test_a_gift_is_not_a_page_filed_by_hand(site):
    # unpack.py files a whole list under one message, and that message is number
    # one of its chat, as the first gift is of the site's
    old = "https://other.example/ear-cuff"
    pipeline.store_link(site.conn, {
        "chat_id": pipeline.BY_HAND, "msg_id": 1, "sent_at": "2029-01-01T10:00:00+00:00"}, old)

    async def go():
        await pipeline.process_entry(site.conn, 1, site.vault)
        return await give(site)

    wish = asyncio.run(go())
    assert wish["id"] == 1 and site.fetched == [old, URL]
    assert [row["raw_url"] for row in site.conn.execute("SELECT raw_url FROM link ORDER BY id")
            ] == [old, URL]
    assert answer(site, wish)["vault"] is True


def test_a_link_does_not_inherit_an_entry_left_without_links(site):
    # sqlite hands the id of the newest link out again once that link is deleted
    pipeline.store_link(site.conn, CHAT, "https://other.example/ear-cuff")
    site.conn.execute("DELETE FROM link")
    cluster = pipeline.store_link(site.conn, CHAT, URL)
    row = site.conn.execute("SELECT url FROM entry WHERE cluster_id = ?", (cluster,)).fetchone()
    assert row["url"] == URL


def test_a_gift_is_not_an_old_page_because_of_a_reused_id(site):
    pipeline.store_link(site.conn, CHAT, "https://other.example/ear-cuff")
    asyncio.run(pipeline.process_entry(site.conn, 1, site.vault))
    site.conn.execute("DELETE FROM link")
    wish = asyncio.run(give(site))
    assert site.conn.execute("SELECT raw_url FROM link").fetchone()["raw_url"] == URL
    assert answer(site, wish)["vault"] is True and site.pushed == ["link: Red shoes"]


def test_a_gift_that_takes_in_a_newer_cluster_does_not_own_its_note(site, monkeypatch):
    """A restart left the gift's link without a note, and the owner's link got one."""
    private = {**CHAT, "chat_id": 777, "author": "Sasha", "private": True}

    async def allowed(*args):
        return True, ""

    async def go():
        monkeypatch.setattr(triage, "keep", allowed)
        short = "https://shop.example/s/123"
        wish = wishes.add(site.conn, 1, site.mine["id"], short)
        pipeline.store_link(site.conn, {
            "chat_id": pipeline.SITE_CHAT, "msg_id": wish["id"], "sent_at": wish["added_at"]}, short)
        await posted(site, private)
        monkeypatch.setattr(enrich, "final_url", lambda url, meta: URL)
        await settle(site, wish)
        return wish

    wish = asyncio.run(go())
    note, = notes(site)
    assert "source: saved" in note
    assert (answer(site, wish)["title"], answer(site, wish)["vault"]) == ("Red shoes", None)
    assert site.conn.execute("SELECT status FROM entry").fetchone()[0] == "ok"


@pytest.mark.parametrize("whole_list", [False, True])
def test_a_hidden_note_goes_even_when_a_restart_came_first(site, monkeypatch, whole_list):
    async def go():
        owner = await member(site, monkeypatch)
        other = wishes.create(site.conn, 1, "Other")
        wish = await give(site)
        wishes.choose_vault(site.conn, wishes.wish_by_id(site.conn, wish["id"]), False)
        base = f"/wishlists/{site.mine['id']}"
        await site.writes.acquire()
        await owner.post(f"{base}/delete" if whole_list else f"{base}/wish/{wish['id']}/remove")
        for task in wishfetch._leaving:
            task.cancel()
        await asyncio.gather(*wishfetch._leaving, return_exceptions=True)
        site.writes.release()
        assert len(notes(site)) == 1
        # any list will do: the one the gift was on may be gone
        await owner.get(f"/w/{other['token']}/state")
        await asyncio.gather(*wishfetch._leaving)

    asyncio.run(go())
    assert notes(site) == [] and site.pushed[-1] == "remove: Red shoes"
    assert wishes.leaving(site.conn) == []


def test_a_card_gives_its_price_and_a_whole_picture(site):
    async def go():
        await posted(site)
        path, = (site.vault / "links").rglob("*.md")
        # a note from before the pictures were stored whole
        path.write_text(path.read_text(encoding="utf-8").replace(
            "https://shop.example/a.jpg", "/a.jpg"), encoding="utf-8")
        site.index.load()
        return await give(site)

    got = answer(site, asyncio.run(go()))
    assert (got["price"], got["image"]) == ("90 EUR", "https://shop.example/a.jpg")


LAMP = ('<script type="application/ld+json">{"@type": "Product", "offers":'
        ' {"price": 65.95, "priceCurrency": "EUR", "url": "/red-shoes?variant=3"}}</script>')


@pytest.mark.parametrize("url, head, said", [
    (URL, "", "65.95 EUR"), (URL, "90 EUR", "90 EUR"),
    # the head of a shop names the cheapest variant, whichever one the link is about
    (URL + "?variant=3", "11,49 EUR", "65.95 EUR"),
])
@pytest.mark.parametrize("first", ["gift", "private gift", "chat"])
def test_a_price_the_head_does_not_know_is_read_from_the_page(site, monkeypatch, url, head, said, first):
    bodies = []

    async def enriched(url, preview=None):
        return enrich.Meta(url=url, title="Shoes", description="Red. " * 20, price=head,
                           image="/a.jpg", http_status=200)

    async def body(url):
        bodies.append(url)
        return LAMP

    monkeypatch.setattr(enrich, "enrich", enriched)
    monkeypatch.setattr(enrich, "full_page", body)

    async def go():
        if first == "chat":
            await posted(site, url=url)
            site.index.load()
            # a link from the chat shows no price, so nobody pays for a second fetch
            assert bodies == []
        elif first == "private gift":
            monkeypatch.setattr(wishes, "too_private", lambda url: True)
        return await give(site, url)

    wish = asyncio.run(go())
    assert answer(site, wish)["price"] == said
    assert len(bodies) == (said != head)
    assert not wishfetch.due(wishes.wish_by_id(site.conn, wish["id"]))


def shop(monkeypatch, head="", landed="", html=LAMP, tier="chrome"):
    """A page whose head and body can disagree about the price."""
    bodies = []

    async def enriched(url, preview=None):
        return enrich.Meta(url=url, title="Shoes", description="Red. " * 20, price=head, tier=tier,
                           image="/a.jpg", http_status=200, landed=landed or url)

    async def body(url):
        bodies.append(url)
        return html

    monkeypatch.setattr(enrich, "enrich", enriched)
    monkeypatch.setattr(enrich, "full_page", body)
    return bodies


@pytest.mark.parametrize("carded", [True, False])
@pytest.mark.parametrize("landed, query, html, said", [
    # the product is gone, and the price on the front page is of something else
    ("https://shop.example/", "", LAMP.replace(', "url": "/red-shoes?variant=3"', ""), ""),
    # the variant is lost on the way, so the head is not to be believed
    ("https://shop.example/en/red-shoes", "?variant=3", "", ""),
    ("https://shop.example/en/red-shoes", "?variant=3", LAMP, "65.95 EUR"),
])
def test_the_price_goes_by_the_link_and_by_where_it_ended(
        site, monkeypatch, carded, landed, query, html, said):
    shop(monkeypatch, head="11,49 EUR" if query else "", landed=landed, html=html)

    async def go():
        if carded:
            await posted(site, url=URL + query)
            site.index.load()
        return await give(site, URL + query)

    assert answer(site, asyncio.run(go()))["price"] == said


@pytest.mark.parametrize("query, head", [("?variant=3", "11,49 EUR"), ("", "")])
def test_a_short_link_to_a_card_gets_the_price_of_the_page(site, monkeypatch, query, head):
    shop(monkeypatch, head=head, landed=URL + query)

    async def go():
        await posted(site, url=URL + query)
        site.index.load()
        return await give(site, "https://sho.rt/abc")

    got = answer(site, asyncio.run(go()))
    assert (got["status"], got["title"], got["price"]) == ("ready", "Red shoes", "65.95 EUR")
    assert len(notes(site)) == 1


def test_nothing_is_left_open_while_the_page_is_read(site, monkeypatch):
    shop(monkeypatch, landed=URL)
    seen = []

    async def body(url):
        seen.append(site.conn.in_transaction)
        # the owner takes the gift off the list during the wait
        wishes.remove(site.conn, 1, site.mine["id"], 1)
        return LAMP

    async def go():
        await posted(site)
        site.index.load()
        monkeypatch.setattr(enrich, "full_page", body)
        await give(site, "https://sho.rt/abc")

    asyncio.run(go())
    assert seen == [False] and not site.conn.in_transaction
    assert site.conn.execute("SELECT COUNT(*) FROM link").fetchone()[0] == 1


def test_a_slow_page_costs_only_the_price(site, monkeypatch):
    shop(monkeypatch)
    monkeypatch.setattr(pipeline, "PRICE_PATIENCE", 0.05, raising=False)
    monkeypatch.setattr(wishfetch, "PATIENCE", 1)

    async def body(url):
        await asyncio.sleep(5)

    monkeypatch.setattr(enrich, "full_page", body)
    got = answer(site, asyncio.run(give(site)))
    assert (got["title"], got["price"], got["tags"]) == ("Red shoes", "", ["shoes"])
    assert got["image"] and len(notes(site)) == 1


def test_a_known_endpoint_is_not_asked_for_its_page(site, monkeypatch):
    bodies = shop(monkeypatch, tier="oembed")

    async def go():
        await posted(site)
        site.index.load()
        return await give(site)

    assert answer(site, asyncio.run(go()))["price"] == "" and bodies == []


@pytest.mark.parametrize("typed, said", [("70 EUR", "70 EUR"), ("", "65.95 EUR")])
def test_the_look_for_a_price_brings_nothing_else_back(site, monkeypatch, typed, said):
    shop(monkeypatch)

    async def go():
        await posted(site)
        site.index.load()
        wish = wishes.add(site.conn, 1, site.mine["id"], URL, wishfetch.from_card(site, URL))
        # the card is there at once, and `loading` is what makes the page ask again
        now = answer(site, wish)
        assert (now["status"], now["title"], now["tags"]) == ("loading", "Red shoes", ["shoes"])
        wishes.edit(site.conn, 1, site.mine["id"], wish["id"], {
            "title": "Mine", "price": typed, "description": "", "tags": [], "image": ""})
        await settle(site, wish)
        return wish

    got = answer(site, asyncio.run(go()))
    assert (got["status"], got["title"], got["price"]) == ("ready", "Mine", said)
    assert (got["description"], got["tags"], got["image"]) == ("", [], "")


@pytest.mark.parametrize("url", [URL, "https://paypal.com/x"])
@pytest.mark.parametrize("answered", [
    {"http_status": 429},
    {"http_status": 200, "title": "Just a moment...", "image": "/challenge.jpg"},
])
def test_a_refused_page_is_asked_again_later(site, monkeypatch, url, answered):
    good, asked = enrich.enrich, []

    async def refused(url, preview=None):
        asked.append(url)
        return enrich.Meta(url=url, **answered)

    async def go():
        monkeypatch.setattr(enrich, "enrich", refused)
        wish = await give(site, url)
        got = answer(site, wish)
        assert (got["status"], got["image"]) == ("ready", "") and "moment" not in got["title"]
        assert notes(site) == []
        # not at every look: that is how a shop comes to refuse for good
        await settle(site, wish)
        assert asked == [url]
        site.conn.execute("UPDATE wish SET retry_at = '2020-01-01T00:00:00'")
        await settle(site, wish)
        assert len(asked) == 2 and not wishfetch.due(wishes.wish_by_id(site.conn, wish["id"]))

        monkeypatch.setattr(enrich, "enrich", good)
        site.conn.execute("UPDATE wish SET retry_at = '2020-01-01T00:00:00'")
        await settle(site, wish)
        return wish

    wish = asyncio.run(go())
    got = answer(site, wish)
    assert (got["title"], got["price"]) == ("Red shoes", "90 EUR")
    assert got["image"].endswith("/a.jpg") and len(notes(site)) == (1 if url == URL else 0)
    assert wishes.wish_by_id(site.conn, wish["id"])["retry_at"] == ""


@pytest.mark.parametrize("answered", [
    {"http_status": 403},
    {"http_status": 200, "title": "Just a moment..."},
])
def test_a_refusal_does_not_switch_a_gift_out_of_the_vault(site, monkeypatch, answered):
    good, asked = enrich.enrich, []

    async def refused(url, preview=None):
        asked.append(url)
        return enrich.Meta(url=url, **answered)

    def asked_again():
        site.conn.execute("UPDATE wish SET retry_at = '2020-01-01T00:00:00'")

    async def go():
        wish = await give(site)
        # an old gift: a wait as long as its age would never end
        site.conn.execute("UPDATE wish SET added_at = '2020-01-01T00:00:00'")
        await switch(site, wish, False)
        monkeypatch.setattr(enrich, "enrich", refused)
        await switch(site, wish, True)
        assert answer(site, wish)["vault"] is True and notes(site) == []
        now = wishes.wish_by_id(site.conn, wish["id"])
        assert asked == [URL] and not wishfetch.due(now)
        assert now["retry_at"] < (datetime.now() + timedelta(days=2)).isoformat()
        asked_again()
        await settle(site, wish)
        # one question each time, and the gift is still what it was
        assert asked == [URL, URL] and answer(site, wish)["title"] == "Red shoes"
        # off and on again is asking for it now, whatever the wait was
        site.conn.execute("UPDATE wish SET kept_out = 1, retry_at = '2099-01-01T00:00:00'")
        await switch(site, wish, True)
        assert asked == [URL] * 3

        monkeypatch.setattr(enrich, "enrich", good)
        asked_again()
        site.fetched.clear()
        await settle(site, wish)
        assert site.fetched == [URL]
        return wish

    wish = asyncio.run(go())
    assert len(notes(site)) == 1 and answer(site, wish)["vault"] is True
    now = wishes.wish_by_id(site.conn, wish["id"])
    assert (now["kept_out"], now["retry_at"]) == (0, "")
