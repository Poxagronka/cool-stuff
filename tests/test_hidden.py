"""Hiding a card: who may do it, what disappears, and what carries on regardless."""

import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from tglinks import (
    accounts, boards, categorize, db, enrich, gitvault, hidden, pipeline, portal, vault, web,
)
from tglinks import app as app_module

PASS = "correct horse battery"
JACKET = "https://arcteryx.com/beta-jacket"


@pytest.fixture
def conn(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    accounts.setup(conn)
    hidden.setup(conn)
    boards.setup(conn)
    return conn


def account(conn, name, admin=False):
    row, _ = accounts.join(conn, accounts.mint(conn, None), name, PASS)
    if admin:
        accounts.set_admin(conn, name)
    return accounts.by_id(conn, row["id"])


@pytest.fixture
def root(tmp_path):
    """Two notes, the same pair the portal tests read."""
    vault.write(tmp_path / "vault", {
        "url": JACKET, "domain": "arcteryx.com", "title": "Beta Jacket",
        "description": "A light shell.", "category": "clothing",
        "tags": ["outdoor", "shell"], "shared_at": "2024-05-11T10:00:00",
    }, [])
    vault.write(tmp_path / "vault", {
        "url": "https://ffmpeg.org", "domain": "ffmpeg.org", "title": "FFmpeg",
        "description": "A video converter.", "category": "software",
        "tags": ["cli"], "shared_at": "2024-06-01T09:00:00",
    }, [])
    return tmp_path / "vault"


# ------------------------------------------------------------------ the flag


def test_admin_is_a_column_and_nobody_starts_with_it(conn):
    ordinary = account(conn, "Darina")
    assert not accounts.is_admin(ordinary)
    boss = account(conn, "poxagronka", admin=True)
    assert accounts.is_admin(boss)
    # granted by name from the machine, and taken back the same way
    assert accounts.set_admin(conn, "poxagronka", False)
    assert not accounts.is_admin(accounts.by_name(conn, "poxagronka"))
    assert accounts.set_admin(conn, "nobody at all") is False


def test_an_older_database_gains_the_column(tmp_path):
    """The flag arrived after the accounts did, so it is added on startup."""
    import sqlite3

    conn = sqlite3.connect(tmp_path / "old.db")
    conn.row_factory = sqlite3.Row
    conn.execute(
        "CREATE TABLE account (id INTEGER PRIMARY KEY, name TEXT NOT NULL,"
        " key TEXT NOT NULL UNIQUE, invited_by INTEGER, created_at TEXT NOT NULL)"
    )
    conn.execute(
        "INSERT INTO account(name, key, created_at) VALUES('Sasha','k','2024-01-01')"
    )
    accounts.setup(conn)
    # the rows that predate the column are ordinary accounts, which is the
    # only answer that fails safe
    assert not accounts.is_admin(accounts.by_name(conn, "Sasha"))


# ------------------------------------------------------------------ the guard


class Ask:
    """Enough of a Request for these handlers: an account and a json body."""

    def __init__(self, who, body=None):
        self.state = SimpleNamespace(account=who)
        self._body = body or {}

    async def json(self) -> dict:
        return self._body


def test_a_normal_account_cannot_hide_anything(conn, root):
    """The button is not the check: the endpoint is asked directly here."""
    app_module.app.state.conn = conn
    app_module.app.state.index = portal.Index(root, hidden.all_urls(conn))
    app_module.app.state.index.load()

    ordinary = account(conn, "Darina")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(app_module.hide_card(Ask(ordinary, {"url": JACKET})))
    assert refused.value.status_code == 403
    assert hidden.all_urls(conn) == set()

    # nobody at all is refused the same way, and so is the unhide beside it
    with pytest.raises(HTTPException):
        asyncio.run(app_module.hide_card(Ask(None, {"url": JACKET})))
    with pytest.raises(HTTPException):
        asyncio.run(app_module.unhide_card(Ask(ordinary)))

    boss = account(conn, "poxagronka", admin=True)
    assert asyncio.run(app_module.hide_card(Ask(boss, {"url": JACKET}))) == {"ok": True}
    assert hidden.all_urls(conn) == {JACKET}
    # and the index the endpoint refreshed no longer carries it
    assert [i.url for i in app_module.app.state.index.items] == ["https://ffmpeg.org"]


def test_a_url_that_is_not_one_is_refused(conn, root):
    app_module.app.state.conn = conn
    app_module.app.state.index = portal.Index(root, hidden.all_urls(conn))
    app_module.app.state.index.load()
    boss = account(conn, "poxagronka", admin=True)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(app_module.hide_card(Ask(boss, {"url": "   "})))
    assert refused.value.status_code == 400


# ------------------------------------------------------------------ the index


def test_a_hidden_url_is_gone_from_everything(root):
    index = portal.Index(root)
    index.load()
    assert index.search("jacket")[1] == 1
    assert len(index.items) == 2

    index.set_hidden({JACKET})
    # out of the results, out of the count, out of the tags and off the web
    assert index.search("jacket")[1] == 0
    assert index.search("")[1] == 1
    assert dict(index.top_tags()) == {"cli": 1}
    assert [n["tag"] for n in index.graph(index.items, [])["nodes"]] == ["cli"]
    # the note is still on disk and the profile page needs its title
    assert [i.title for i in index.buried] == ["Beta Jacket"]

    # unhiding puts it straight back
    index.set_hidden(set())
    assert index.search("jacket")[1] == 1
    assert index.buried == []


def test_the_hidden_set_survives_a_reload(root):
    """The collector reloads the index whenever it writes a note."""
    index = portal.Index(root, {JACKET})
    index.load()
    assert len(index.items) == 1
    index.load()
    assert len(index.items) == 1


def test_hiding_the_same_url_twice_is_not_an_error(conn):
    assert hidden.hide(conn, JACKET, None)
    assert hidden.hide(conn, JACKET, None)
    assert hidden.all_urls(conn) == {JACKET}
    assert len(hidden.rows(conn)) == 1
    assert hidden.unhide(conn, JACKET)
    assert hidden.all_urls(conn) == set()
    # nothing to store, nothing stored
    assert hidden.hide(conn, "") is False
    assert hidden.hide(conn, "x" * (hidden.URL_MAX + 1)) is False


# ------------------------------------------------------------------ the pipeline


def test_a_hidden_link_still_deduplicates_and_still_collects(tmp_path):
    """Hiding is about the site. The collector must not learn about it at all."""
    conn = db.connect(tmp_path / "t.db")
    hidden.setup(conn)
    boards.setup(conn)
    hidden.hide(conn, "https://shop.com/jacket")

    base = {"chat_id": -1001, "reply_to": None}
    first = {**base, "msg_id": 1, "sent_at": "2024-11-03T21:14:00",
             "author": "Дима", "text": "вот куртка"}
    second = {**base, "msg_id": 9, "sent_at": "2025-02-01T10:00:00",
              "author": "Саша", "text": "взял её, размер мал"}
    for msg in (first, second):
        pipeline.store_message(conn, msg)
        cluster = pipeline.store_link(conn, msg, "https://shop.com/jacket")

    # one note, not two, and the second remark landed on it
    assert conn.execute("SELECT COUNT(*) FROM entry").fetchone()[0] == 1
    assert [m["text"] for m in pipeline.context_for_cluster(conn, cluster)] == [
        "вот куртка", "взял её, размер мал"]


def reread(conn, monkeypatch, cluster, root, url):
    """The page of this cluster is read once more and turns out to live at `url`."""
    async def page(asked, preview=None):
        return enrich.Meta(url=asked, title="Jacket", description="Warm.",
                           image="https://i.example/a", http_status=200)

    async def classify(*args, **kwargs):
        return {**categorize.FALLBACK, "title": "Jacket"}

    async def nothing(*args, **kwargs):
        return ""

    monkeypatch.setattr(enrich, "enrich", page)
    monkeypatch.setattr(enrich, "full_page", nothing)
    monkeypatch.setattr(enrich, "final_url", lambda asked, meta: url)
    monkeypatch.setattr(categorize, "classify", classify)
    asyncio.run(pipeline.process_entry(conn, cluster, root))


def posted(conn, mid, url):
    msg = {"chat_id": -1001, "msg_id": mid, "sent_at": f"2025-02-0{mid}T10:00:00",
           "author": "Dima", "text": "", "reply_to": None}
    pipeline.store_message(conn, msg)
    return pipeline.store_link(conn, msg, url)


def shown(state):
    asyncio.run(gitvault.publish(state, "link", ["Jacket"]))
    return [item.url for item in state.index.items]


@pytest.fixture
def site(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(gitvault, "VAULT_REPO", "")
    root = tmp_path / "vault"
    return SimpleNamespace(conn=conn, vault=root, index=portal.Index(root))


def test_a_hidden_card_stays_hidden_when_its_url_moves(conn, site, monkeypatch):
    cluster = posted(conn, 1, "https://bit.ly/x")
    reread(conn, monkeypatch, cluster, site.vault, "http://shop.com/p")
    assert shown(site) == ["http://shop.com/p"]
    hidden.hide(conn, "http://shop.com/p")
    assert shown(site) == []

    # twice, because the second move no longer knows the url that was hidden
    for moved in ("https://shop.com/p", "https://shop.com/jacket"):
        reread(conn, monkeypatch, cluster, site.vault, moved)
        assert shown(site) == []
        # one row, under the address the profile page finds a title for
        assert [r["url"] for r in hidden.rows(conn)] == [moved]
        assert [i.url for i in site.index.buried] == [moved]

    hidden.unhide(conn, "https://shop.com/jacket")
    assert shown(site) == ["https://shop.com/jacket"]


def test_a_search_in_the_middle_of_the_work_does_not_show_it_either(conn, site, monkeypatch):
    """The vault moved on disk, and nobody has published yet."""
    cluster = posted(conn, 1, "http://shop.com/p")
    reread(conn, monkeypatch, cluster, site.vault, "http://shop.com/p")
    hidden.hide(conn, "http://shop.com/p")
    assert shown(site) == []
    reread(conn, monkeypatch, cluster, site.vault, "https://shop.com/p")
    for name in ("conn", "index"):
        monkeypatch.setattr(app_module.app.state, name, getattr(site, name), raising=False)
    site.index._checked = -100.0
    site.index.stamp = (0, 0.0)
    assert app_module.live_index().items == []


def test_a_card_that_merges_into_another_takes_the_hiding_along(conn, site, monkeypatch):
    other = posted(conn, 1, "https://shop.com/p")
    reread(conn, monkeypatch, other, site.vault, "https://shop.com/p")
    cluster = posted(conn, 2, "https://bit.ly/x")
    reread(conn, monkeypatch, cluster, site.vault, "https://bit.ly/x")
    hidden.hide(conn, "https://bit.ly/x")
    assert shown(site) == ["https://shop.com/p"]
    reread(conn, monkeypatch, cluster, site.vault, "https://shop.com/p")
    assert shown(site) == []


def test_a_row_from_before_finds_its_card_by_the_link(tmp_path):
    """Hidden under http, moved to https before anybody wrote down which link it was."""
    conn = db.connect(tmp_path / "old.db")
    conn.execute("CREATE TABLE hidden_url (url TEXT PRIMARY KEY, hidden_at TEXT NOT NULL,"
                 " hidden_by INTEGER)")
    conn.execute("INSERT INTO hidden_url VALUES('http://shop.com/p', '2026-01-01', 1)")
    hidden.setup(conn)
    boards.setup(conn)
    posted(conn, 1, "http://shop.com/p")
    conn.execute("UPDATE entry SET url = 'https://shop.com/jacket'")
    assert hidden.all_urls(conn) == {"https://shop.com/jacket"}


# ------------------------------------------------------------------ the page


def test_the_page_says_whether_to_draw_the_hide_button():
    assert "const ADMIN = true" in web.page(True)
    assert "const ADMIN = false" in web.page()
    # the control is one button on the card, and its mark is drawn rather than
    # typed: an emoji in a source file wears the reader's own font
    assert 'class="hide" data-hide=' in web.page(True)
    assert "<svg" in web.page(True).split("HIDE_SVG = ")[1][:400]


@pytest.mark.parametrize("url", ["http://a:b", "https://[cdn]/x"])
def test_a_broken_address_cannot_be_hidden_and_stops_nothing(conn, url):
    assert hidden.hide(conn, url) is False
    # a row from before anybody checked
    conn.execute("INSERT INTO hidden_url(url, hidden_at) VALUES(?, '2026-01-01')", (url,))
    hidden.hide(conn, JACKET)
    assert hidden.all_urls(conn) == {url, JACKET}
    assert hidden.unhide(conn, url) and hidden.all_urls(conn) == {JACKET}


def test_a_pin_follows_its_card(conn, site, monkeypatch):
    first = posted(conn, 1, "https://bit.ly/x")
    reread(conn, monkeypatch, first, site.vault, "http://shop.com/p")
    other = posted(conn, 2, "https://shop.com/other")
    reread(conn, monkeypatch, other, site.vault, "https://shop.com/other")
    shown(site)
    mine = boards.create(conn, 1, "Mine")["id"]
    boards.toggle_pin(conn, 1, mine, "http://shop.com/p")
    boards.toggle_pin(conn, 1, mine, "https://shop.com/other")

    # twice, because the second move no longer knows the url that was pinned
    for moved in ("https://shop.com/p", "https://shop.com/jacket"):
        reread(conn, monkeypatch, first, site.vault, moved)
        shown(site)
        assert set(boards.pins(conn, mine)) == {moved, "https://shop.com/other"}


def test_two_pinned_cards_that_became_one_are_one_pin(conn, site, monkeypatch):
    for mid, url in ((1, "https://shop.com/p"), (2, "https://bit.ly/x")):
        reread(conn, monkeypatch, posted(conn, mid, url), site.vault, url)
    board = boards.create(conn, 1, "Mine")["id"]
    for url in ("https://shop.com/p", "https://bit.ly/x"):
        boards.toggle_pin(conn, 1, board, url)
    reread(conn, monkeypatch, 2, site.vault, "https://shop.com/p")
    shown(site)
    assert boards.pins(conn, board) == ["https://shop.com/p"]


def test_boards_from_before_learn_the_link_behind_a_pin(tmp_path):
    conn = db.connect(tmp_path / "old.db")
    conn.execute("CREATE TABLE pin (board_id INTEGER NOT NULL, url TEXT NOT NULL,"
                 " pinned_at TEXT NOT NULL, PRIMARY KEY (board_id, url))")
    conn.execute("INSERT INTO pin VALUES(1, 'http://shop.com/p', '2026-01-01')")
    hidden.setup(conn)
    boards.setup(conn)
    posted(conn, 1, "http://shop.com/p")
    hidden.all_urls(conn)
    assert conn.execute("SELECT raw_url FROM pin").fetchone()[0] == "http://shop.com/p"
