"""Boards: whose they are, who sees them, and what never shows on one."""

import asyncio
import re
from types import SimpleNamespace
from urllib.parse import urlencode

import pytest
from fastapi import HTTPException

from tglinks import accounts, boards, boardweb, db, hidden, portal, vault, wishes
from tglinks import app as app_module

PASS = "correct horse battery"
JACKET = "https://arcteryx.com/beta-jacket"
FFMPEG = "https://ffmpeg.org"
HOSTILE = "javascript:alert(1)"


@pytest.fixture
def conn(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    accounts.setup(conn)
    hidden.setup(conn)
    boards.setup(conn)
    wishes.setup(conn)
    return conn


@pytest.fixture
def site(conn, tmp_path):
    """Three notes, one of them hostile, wired into the app the way startup does."""
    root = tmp_path / "vault"
    vault.write(root, {
        "url": JACKET, "domain": "arcteryx.com", "title": "Beta Jacket",
        "image": "https://example.test/coat?a=1&b=2",
        "description": "A light shell.", "category": "clothing",
        "tags": ["outdoor"], "shared_at": "2024-05-11T10:00:00",
    }, [])
    vault.write(root, {
        "url": FFMPEG, "domain": "ffmpeg.org", "title": "FFmpeg",
        "description": "A video converter.", "category": "software",
        "tags": ["cli"], "shared_at": "2024-06-01T09:00:00",
    }, [])
    vault.write(root, {
        "url": HOSTILE, "domain": "evil.example", "title": "<script>alert(1)</script>",
        "description": "x", "category": "misc", "image": "javascript:alert(2)",
        "tags": ["x"], "shared_at": "2024-07-01T09:00:00",
    }, [])
    app_module.app.state.conn = conn
    app_module.app.state.index = portal.Index(root, hidden.all_urls(conn))
    app_module.app.state.index.load()
    return root


def swapped(page: str) -> set[str]:
    """What the small actions of a page replace. Each part is on the page exactly once,
    in every state it can be drawn in: inplace.js reads it there and in the answer."""
    named = {part for row in re.findall(r'data-swap="([^"]*)"', page) for part in row.split(", ")}
    for part in named:
        held = "id" if part[0] == "#" else "class"
        values = re.findall(rf'<[^>]*\b{held}="([^"]*)"', page)
        assert sum(part[1:] in value.split() for value in values) == 1, part
    return named


def account(conn, name):
    row, _ = accounts.join(conn, accounts.mint(conn, None), name, PASS)
    return accounts.by_id(conn, row["id"])


class Ask:
    """Enough of a Request for these handlers: an account, a body, a host."""

    def __init__(self, who=None, body=None, form=None, path="/"):
        self.state = SimpleNamespace(account=who)
        self._body = body or {}
        self._form = urlencode(form or {}).encode()
        self.headers = {"host": "links.test"}
        self.url = SimpleNamespace(scheme="https", path=path)
        self.base_url = "https://links.test/"
        self.cookies = {}

    async def json(self):
        return self._body

    async def stream(self):
        yield self._form


def run(coro):
    return asyncio.run(coro)


def html_of(response) -> str:
    return response.body.decode()


# ------------------------------------------------------------------ the data


def test_a_name_is_one_board_whatever_its_case(conn):
    darina = account(conn, "Darina")
    assert boards.create(conn, darina["id"], "  Shoes  ")["name"] == "Shoes"
    assert boards.create(conn, darina["id"], "shoes") is None
    assert boards.create(conn, darina["id"], "   ") is None
    assert boards.create(conn, darina["id"], "x" * 61) is None
    # another account is free to use the same name
    sasha = account(conn, "Sasha")
    assert boards.create(conn, sasha["id"], "Shoes") is not None


def test_nobody_touches_a_board_that_is_not_theirs(conn):
    darina, sasha = account(conn, "Darina"), account(conn, "Sasha")
    board = boards.create(conn, darina["id"], "Shoes")
    assert boards.toggle_pin(conn, sasha["id"], board["id"], JACKET) is None
    assert boards.set_public(conn, sasha["id"], board["id"], True) is False
    assert boards.delete(conn, sasha["id"], board["id"]) is False
    assert boards.board_by_id(conn, board["id"])["public"] == 0

    assert boards.toggle_pin(conn, darina["id"], board["id"], JACKET) is True
    assert boards.unpin(conn, sasha["id"], board["id"], JACKET) is False
    assert boards.pins(conn, board["id"]) == [JACKET]
    assert boards.holding(conn, darina["id"], JACKET) == {board["id"]}
    assert boards.holding(conn, sasha["id"], JACKET) == set()
    # deleting takes the pins with it
    assert boards.delete(conn, darina["id"], board["id"])
    assert conn.execute("SELECT COUNT(*) FROM pin").fetchone()[0] == 0


def test_the_api_refuses_someone_elses_board(conn, site):
    darina, sasha = account(conn, "Darina"), account(conn, "Sasha")
    board = boards.create(conn, darina["id"], "Shoes")
    with pytest.raises(HTTPException) as refused:
        run(app_module.pin_card(Ask(sasha, {"board": board["id"], "url": JACKET})))
    assert refused.value.status_code == 404
    for handler in (app_module.publish_board, app_module.delete_board):
        with pytest.raises(HTTPException):
            run(handler(board["id"], Ask(sasha)))
    with pytest.raises(HTTPException):
        run(app_module.unpin_card(board["id"], Ask(sasha, form={"url": JACKET})))
    assert boards.board_by_id(conn, board["id"]) is not None

    assert run(app_module.pin_card(Ask(darina, {"board": board["id"], "url": JACKET}))) == {
        "has": True}
    listed = run(app_module.my_boards(Ask(darina), url=JACKET))
    assert listed == [{"id": board["id"], "name": "Shoes", "public": False,
                       "count": 1, "has": True}]


def test_a_board_is_told_which_state_to_take(conn, site):
    """A second press, or a tab that has not heard of the first one, changes nothing."""
    darina = account(conn, "Darina")
    board = boards.create(conn, darina["id"], "Shoes")
    page = html_of(run(app_module.board_page("Darina", board["id"], Ask(darina))))
    assert 'name="on" value="1"' in page
    links = set()
    for on in ("1", "1", "0", "0"):
        run(app_module.publish_board(board["id"], Ask(darina, form={"on": on})))
        row = boards.board_by_id(conn, board["id"])
        assert row["public"] == int(on)
        links.add(row["token"])
    assert len(links) == 1
    for form in ({}, {"on": ""}, {"on": "2"}):
        with pytest.raises(HTTPException) as refused:
            run(app_module.publish_board(board["id"], Ask(darina, form=form)))
        assert refused.value.status_code == 400


@pytest.mark.parametrize("public", [0, 1])
@pytest.mark.parametrize("cover", ["", "/b/tok/cover?v=ab12"])
@pytest.mark.parametrize("cards", [[], [portal.Item(url=JACKET, title="Beta Jacket")]])
@pytest.mark.parametrize("taken", [False, True])
def test_a_board_changes_in_place(public, cover, cards, taken):
    row = {"id": 3, "name": "Shoes", "public": public, "token": "tok"}
    page = boardweb.board_page(row, "Darina", cards, True, "https://x.test/b/tok", taken, cover)
    assert swapped(page) >= {".board-words", ".board-label", ".board-actions", ".board-cover",
                             ".cover-remove"}
    # it leads to another page
    assert "data-swap" not in page.split('/delete"')[1].split(">")[0]
    assert "data-swap" not in boardweb.board_page(row, "Darina", cards, False, "", cover=cover)


def test_a_new_board_from_the_menu_holds_the_card(conn, site):
    darina = account(conn, "Darina")
    made = run(app_module.new_board_api(Ask(darina, {"name": "Tools", "url": FFMPEG})))
    assert made["has"] and made["count"] == 1 and made["public"] is False
    assert boards.pins(conn, made["id"]) == [FFMPEG]
    with pytest.raises(HTTPException) as refused:
        run(app_module.new_board_api(Ask(darina, {"name": "tools"})))
    assert refused.value.status_code == 400


def test_only_a_visible_card_can_be_pinned(conn, site):
    darina = account(conn, "Darina")
    board = boards.create(conn, darina["id"], "Shoes")
    with pytest.raises(HTTPException) as refused:
        run(app_module.pin_card(Ask(darina, {"board": board["id"],
                                             "url": "https://never.posted"})))
    assert refused.value.status_code == 404


# ------------------------------------------------------------------ who sees what


def test_a_private_board_is_404_to_everyone_but_its_owner(conn, site):
    darina, sasha = account(conn, "Darina"), account(conn, "Sasha")
    board = boards.create(conn, darina["id"], "Secret")
    boards.toggle_pin(conn, darina["id"], board["id"], JACKET)

    mine = run(app_module.board_page("Darina", board["id"], Ask(darina)))
    assert mine.status_code == 200 and "Beta Jacket" in html_of(mine)
    theirs = run(app_module.board_page("Darina", board["id"], Ask(sasha)))
    assert theirs.status_code == 404
    missing = run(app_module.board_page("Darina", 9999, Ask(sasha)))
    assert html_of(theirs) == html_of(missing)
    # nor does the link work while the board is private
    assert run(app_module.shared_board(board["token"])).status_code == 404
    assert html_of(run(app_module.shared_board(board["token"]))) == html_of(
        run(app_module.shared_board("no-such-token")))
    # and the user page lists it for the owner only
    assert "Secret" in html_of(run(app_module.user_page("Darina", Ask(darina))))
    assert "Secret" not in html_of(run(app_module.user_page("Darina", Ask(sasha))))
    assert run(app_module.user_page("Nobody", Ask(sasha))).status_code == 404


def test_a_public_board_opens_by_its_link_and_stays_safe(conn, site):
    darina = account(conn, "Darina")
    board = boards.create(conn, darina["id"], "Odd things")
    for url in (JACKET, HOSTILE):
        boards.toggle_pin(conn, darina["id"], board["id"], url)
    run(app_module.publish_board(board["id"], Ask(darina, form={"on": "1"})))
    # publishing mints the token the link carries
    board = boards.board_by_id(conn, board["id"])

    page = run(app_module.shared_board(board["token"]))
    body = html_of(page)
    assert page.status_code == 200
    assert "Odd things" in body and "Darina" in body and "Beta Jacket" in body
    # model-written text is escaped, and a javascript: url never becomes a link
    assert "<script>alert(1)" not in body
    assert "&lt;script&gt;" in body
    assert 'href="javascript:' not in body and 'src="javascript:' not in body
    # read-only: no controls and no way into the site
    assert "<form" not in body and '<a href="/' not in body
    assert "<button" not in body and "<script" not in body
    assert not re.search(r'<a\b[^>]*href="/', body)
    assert f'href="{JACKET}"' in body

    # the owner sees the share link on the board page
    own = html_of(run(app_module.board_page("Darina", board["id"], Ask(darina))))
    assert f"https://links.test/b/{board['token']}" in own
    assert f'data-copy="https://links.test/b/{board["token"]}"' in own
    assert ">Public board<" in own and ">Make private<" in own and ">Copy link<" in own
    assert "<code>" not in own
    assert 'aria-label="Remove &lt;script&gt;alert(1)&lt;/script&gt; from board"' in own
    assert 'href="javascript:' not in own and 'src="javascript:' not in own
    visitor = account(conn, "Sasha")
    other = html_of(run(app_module.board_page("Darina", board["id"], Ask(visitor), taken=1)))
    assert "Beta Jacket" in other and board["token"] not in other
    assert "<form" not in other and "<details" not in other and "<button" not in other
    assert "already has it" not in other
    # making it private again is how a leaked link is revoked
    run(app_module.publish_board(board["id"], Ask(darina, form={"on": "0"})))
    assert run(app_module.shared_board(board["token"])).status_code == 404


def test_a_hidden_card_leaves_every_board(conn, site):
    darina = account(conn, "Darina")
    board = boards.create(conn, darina["id"], "Coats", public=True)
    boards.toggle_pin(conn, darina["id"], board["id"], JACKET)
    hidden.hide(conn, JACKET)
    app_module.reread_hidden()
    assert "Beta Jacket" not in html_of(run(app_module.shared_board(board["token"])))
    assert "Beta Jacket" not in html_of(
        run(app_module.board_page("Darina", board["id"], Ask(darina))))
    # the pin stays in the database: unhiding brings the card back
    assert boards.pins(conn, board["id"]) == [JACKET]


# ------------------------------------------------------------------ the door


def test_user_pages_are_locked_and_a_shared_board_is_open(conn, site):
    async def through(path):
        async def call_next(request):
            return "passed"
        return await app_module.gate(Ask(path=path), call_next)

    assert run(through("/b/sometoken")) == "passed"
    for path in ("/u/Darina", "/u/Darina/1", "/boards/new", "/boardsx"):
        assert run(through(path)) != "passed"
    assert run(through("/api/boards")).status_code == 401


def test_the_page_links_to_the_viewers_boards():
    from tglinks import web
    page = web.page(False, "Darina K")
    assert 'href="/u/Darina%20K"' in page
    assert 'data-save="${esc(it.url)}"' in page
    # a wishlist holding the link is a way to it, never a toggle that takes it off
    assert '"/api/wishlists"' in page and "/remove" not in page
    # both sections of the save menu are always there, each with its own input
    menu = page[page.index('id="pop"'):page.index('id="psay"')]
    boards_part, wishes_part = menu.split('<div class="plists">')[1:]
    assert ">Boards<" in boards_part and 'id="pnew"' in boards_part
    assert ">Wishlists<" in wishes_part and 'id="wnew"' in wishes_part
    assert "hidden" not in boards_part + wishes_part.split('<div class="psay"')[0]
    assert menu.count(f'maxlength="{boards.NAME_MAX}"') == 2


def test_publishing_again_mints_a_new_link(conn):
    darina = account(conn, "Darina")
    board = boards.create(conn, darina["id"], "Shoes")
    assert boards.set_public(conn, darina["id"], board["id"], True)
    first = boards.board_by_id(conn, board["id"])["token"]
    boards.set_public(conn, darina["id"], board["id"], False)
    boards.set_public(conn, darina["id"], board["id"], True)
    assert boards.board_by_token(conn, first) is None


def test_a_malformed_pin_is_a_404_not_a_crash(conn, site):
    darina = account(conn, "Darina")
    for board in ("x", None, float("inf"), 2**70, [1]):
        with pytest.raises(HTTPException) as refused:
            run(app_module.pin_card(Ask(darina, {"board": board, "url": JACKET})))
        assert refused.value.status_code == 404


def test_a_board_is_renamed_by_its_owner_only(conn):
    darina, sasha = account(conn, "Darina"), account(conn, "Sasha")
    shoes = boards.create(conn, darina["id"], "Shoes")
    boards.create(conn, darina["id"], "Rings")
    assert boards.rename(conn, darina["id"], shoes["id"], "  Sneakers ") is True
    assert boards.board_by_id(conn, shoes["id"])["name"] == "Sneakers"
    # a case-only change is a rename, not a clash with itself
    assert boards.rename(conn, darina["id"], shoes["id"], "sneakers") is True
    assert boards.rename(conn, darina["id"], shoes["id"], "RINGS") is False
    assert boards.rename(conn, darina["id"], shoes["id"], "   ") is False
    assert boards.rename(conn, sasha["id"], shoes["id"], "Mine now") is False
    assert boards.board_by_id(conn, shoes["id"])["name"] == "sneakers"


def test_a_taken_name_comes_back_to_the_board_with_a_reason(conn, site):
    darina = account(conn, "Darina")
    shoes = boards.create(conn, darina["id"], "Shoes")
    boards.create(conn, darina["id"], "Rings")
    who = Ask(darina, form={"name": "rings"})
    out = run(app_module.rename_board(shoes["id"], who))
    assert out.status_code == 303 and out.headers["location"].endswith("?taken=1")
    page = html_of(run(app_module.board_page("Darina", shoes["id"], Ask(darina), taken=1)))
    assert "already has it" in page and 'action="/boards/' in page
    assert '<details class="board-editor" open>' in page
    assert 'aria-describedby="name-error"' in page and 'id="name-error"' in page
    with pytest.raises(HTTPException):
        run(app_module.rename_board(shoes["id"], Ask(account(conn, "Sasha"), form={"name": "x"})))


def test_owner_edits_a_private_board_on_demand(conn, site):
    darina = account(conn, "Darina")
    board = boards.create(conn, darina["id"], 'Shoes & "boots" <3')
    boards.toggle_pin(conn, darina["id"], board["id"], JACKET)
    page = html_of(run(app_module.board_page("Darina", board["id"], Ask(darina))))
    title = "Shoes &amp; &quot;boots&quot; &lt;3"
    assert f"<h1>{title}</h1>" in page
    editor = page.split('<details class="board-editor">')[1].split("</details>")[0]
    assert 'aria-label="Rename"' in editor and f'value="{title}"' in editor
    assert f'method="post" action="/boards/{board["id"]}/rename"' in editor
    assert 'name="name"' in editor and ">Save<" in editor and ">Cancel<" in editor
    assert ">Make public<" in page and board["token"] not in page and "data-copy=" not in page
    assert f'action="/boards/{board["id"]}/delete"' in page
    assert f'action="/boards/{board["id"]}/unpin"' in page
    assert f'name="url" value="{JACKET}"' in page
    assert 'aria-label="Remove Beta Jacket from board"' in page
    assert "Shoes" not in page.split("<script>")[1]


def test_board_tiles_use_only_visible_web_covers(conn, site):
    darina, sasha = account(conn, "Darina"), account(conn, "Sasha")
    board = boards.create(conn, darina["id"], "Gear")
    boards.create(conn, darina["id"], "Books", public=True)
    for url in (JACKET, HOSTILE):
        boards.toggle_pin(conn, darina["id"], board["id"], url)
    mine = html_of(run(app_module.user_page("Darina", Ask(darina))))
    assert '<details class="board-editor">' in mine and ">+ New board<" in mine
    assert 'method="post" action="/boards/new"' in mine and 'name="name"' in mine
    assert f'href="/u/Darina/{board["id"]}"' in mine
    assert "2 cards" in mine and "Private</span>" in mine
    assert 'src="https://example.test/coat?a=1&amp;b=2"' in mine and 'src="javascript:' not in mine
    hidden.hide(conn, JACKET)
    app_module.reread_hidden()
    reduced = html_of(run(app_module.user_page("Darina", Ask(darina))))
    assert "1 card" in reduced and "<img" not in reduced
    other = html_of(run(app_module.user_page("Darina", Ask(sasha))))
    assert "Books" in other and "Gear" not in other and "0 cards" in other
    assert "<details" not in other and "<form" not in other


def test_board_classes_do_not_redefine_the_shell():
    page = boardweb.shared_page({"name": "Shoes"}, "Darina", [])
    names = re.findall(r"^  ((?:\.[a-z][a-z-]*)+) \{", page, re.M)
    assert len(names) == len(set(names))


def test_the_delete_control_does_not_need_javascript(conn, site):
    darina = account(conn, "Darina")
    board = boards.create(conn, darina["id"], "Shoes")
    page = html_of(run(app_module.board_page("Darina", board["id"], Ask(darina))))
    form = page.split(f'action="/boards/{board["id"]}/delete"', 1)[1].split(">", 1)[0]
    assert "hidden" not in form


@pytest.mark.parametrize(("pictures", "drawn"), [(0, 0), (1, 1), (3, 1), (4, 4), (6, 4)])
def test_a_cover_is_a_collage_only_from_four_pictures(pictures, drawn):
    # a card without a usable picture is stepped over and does not take a cell
    urls = ["", "javascript:alert(1)", *[f"https://a.test/{n}.jpg" for n in range(pictures)]]
    box = boardweb.cover_box(urls)
    assert box.count("<img") == drawn and "javascript:" not in box
    assert ("board-collage" in box) is (drawn == 4)
    assert [f"/{n}.jpg" in box for n in range(6)] == [n < drawn for n in range(6)]


def test_the_covers_of_the_first_screen_are_not_lazy(conn):
    darina = account(conn, "Darina")
    by_url = {f"https://a.test/{n}": portal.Item(image=f"https://a.test/{n}.jpg") for n in range(4)}
    for n in range(10):
        board = boards.create(conn, darina["id"], f"Board {n}")
        for url in by_url:
            boards.toggle_pin(conn, darina["id"], board["id"], url)
    page = boardweb.user_page(conn, by_url, darina, mine=True)
    lazy = ['loading="lazy"' in tag for tag in re.findall("<img[^>]*>", page)]
    assert lazy == [False] * 36 + [True] * 4


def test_only_the_owner_can_change_a_cover():
    row = {"id": 3, "name": "Shoes", "public": 1, "token": "tok"}
    path = "/b/tok/cover?v=ab12"
    own = boardweb.board_page(row, "Darina", [], True, "https://x.test/b/tok", cover=path)
    assert 'data-cover="/boards/3/cover"' in own and "/boards/3/cover/remove" in own
    for page in (boardweb.board_page(row, "Darina", [], False, "", cover=path),
                 boardweb.shared_page(row, "Darina", [], cover=path)):
        assert f'src="{path}"' in page
        assert "data-cover" not in page and "cover/remove" not in page
