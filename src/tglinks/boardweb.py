"""The user page, the board page and the read-only shared board.

Names, note text and urls are untrusted. Escaping protects the markup, but
only an http(s) url can become a link or picture.
"""

import html
import re
import sqlite3

from . import authweb, boards, boardstyle, brand, canon, covers
from .portal import Item

WEB_URL = re.compile(r"^https?://", re.I)
# a picture a member uploaded is served by the site itself, all others are web urls
OWN_PICTURE = re.compile(r"/(w/[\w-]+/(img/\d+|cover)|b/[\w-]+/cover)(\?v=\w+)?")
WIDTH = "1100px"
# data-swap names the parts of a page that a small action changes, for inplace.js.
# this is what a new cover changes, on a board and on a wishlist
COVER = ".board-cover, .cover-remove"


def _e(text) -> str:
    return html.escape(str(text or ""))


def _href(url: str) -> str:
    """The url fit to be an href or a src, or empty when it is not http(s)."""
    return _e(url) if WEB_URL.match(url or "") else ""


def _src(url: str) -> str:
    """The url fit to be a picture: an uploaded one, or whatever `_href` lets through, at card size."""
    return _e(url) if OWN_PICTURE.fullmatch(url or "") else _href(canon.fitted(url))


def _icon(path: str) -> str:
    return (
        '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" '
        'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
        f'<path d="{path}"/></svg>'
    )


PENCIL = _icon("M4 16 16.5 3.5a2.83 2.83 0 0 1 4 4L8 20l-5 1zM14 6l4 4")
TRASH = _icon("M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7")
CROSS = _icon("M5 5l14 14M19 5 5 19")
LINK = _icon("M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2")
LOCK = _icon("M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3")
OUT = _icon("M5 19 18 6M6 6h12v12")
COAST = _icon("M3 14 9 6l4 5 2-2 6 5M3 19c3-2 6 2 9 0s6-2 9 0")


def _img(src: str) -> str:
    return (f'<img src="{src}" alt="" loading="lazy" referrerpolicy="no-referrer" '
            'onerror="this.remove()">')


def at_once(body: str, pictures: int) -> str:
    """The first pictures of a page are not lazy.

    WebKit decodes a lazy picture on the main thread, in the middle of a paint. Four
    covers from its cache stopped the page of an owner for 150 ms after a press of "back".
    """
    return body.replace(' loading="lazy"', "", pictures)


def _frame(src: str, domain: str = "") -> str:
    """Keep the cover in place even when an image fails to load. `src` is already safe."""
    shot = _img(src) if src else ""
    fallback = brand.GLYPH
    if domain:
        # match the search grid's domain colours, including its 32-bit wrap
        hue = 0
        for char in domain:
            hue = (31 * hue + ord(char)) & 0xFFFFFFFF
        hue = min(hue, 2**32 - hue) % 360
        fallback = f'<span class="pin-word" style="--h:{hue}"><b>{_e(domain)}</b></span>'
    return f'<div class="board-frame" aria-hidden="true">{fallback}{shot}</div>'


def cover_box(pictures: list[str], change: str = "") -> str:
    """The square cover: one picture, a collage of four, or the glyph.

    `pictures` is a custom cover alone, or the pictures in page order. Two or
    three make no collage, so then the first one stands alone. `change` is the
    address an owner sends a new cover to. page.js repeats this rule when the
    gifts change on an open wishlist.
    """
    good = [src for src in map(_src, pictures) if src]
    good = good[:4] if len(good) >= 4 else good[:1]
    # a cell of its own, so a picture that fails leaves its place dark
    cells = "".join(f"<i>{_img(src)}</i>" for src in good)
    button = (
        f'<button type="button" class="cover-change" data-cover="{change}" '
        f'data-swap="{COVER}" data-done="Cover changed." '
        f'aria-label="Change cover">{PENCIL}<span>Change cover</span></button>'
    ) if change else ""
    many = " board-collage" if len(good) == 4 else ""
    return f'<div class="board-cover{many}">{brand.GLYPH}{cells}{button}</div>'


def bare_cover(act: str, cover: str) -> str:
    """The way back to the collage. The place of the form stays when there is no cover."""
    form = (f'<form method="post" action="{act}/cover/remove" data-swap="{COVER}" '
            'data-done="Cover removed."><button class="ghost">Remove cover</button></form>'
            ) if cover else ""
    return f'<div class="cover-remove">{form}</div>'


def card(item: Item, board_id: int | None = None) -> str:
    """Only the domain links out. Only an owner gets an unpin form."""
    title = _e(item.title or item.domain or item.url)
    domain = _e(item.domain or item.url)
    link = _href(item.url)
    out = (f'<a class="pin-link" href="{link}" target="_blank" rel="noopener noreferrer">'
           f'<span>{domain}</span>{OUT}</a>' if link else f'<span class="pin-link">{domain}</span>')
    remove = ""
    if board_id is not None:
        remove = (
            f'<form class="pin-remove" method="post" action="/boards/{board_id}/unpin" '
            'data-swap=".board-cover, .board-by, #board-cards" data-done="Removed from the board.">'
            f'<input type="hidden" name="url" value="{_e(item.url)}">'
            f'<button aria-label="Remove {title} from board" title="Remove from board">'
            f'{CROSS}</button></form>'
        )
    return (
        f'<article class="board-item">{_frame(_src(item.image), item.domain)}'
        f'<div class="board-body"><h2>{title}</h2>'
        f'<p>{_e(item.description)}</p>{out}</div>{remove}</article>'
    )


def _grid(cards: list[str], empty: str, kind: str = "board-grid", part: str = "") -> str:
    """`part` is an id that the grid and the words for an empty one share."""
    name = f' id="{part}"' if part else ""
    if not cards:
        return f'<p class="board-empty"{name}>{_e(empty)}</p>'
    return f'<div class="{kind}"{name}>{"".join(cards)}</div>'


def visible(urls: list[str], by_url: dict[str, Item]) -> list[Item]:
    """The urls that still have a card on the site, in the order given."""
    return [by_url[u] for u in urls if u in by_url]


def _count(n: int, noun: str = "card") -> str:
    return f'{n} {noun}{"s" if n != 1 else ""}'


def _badge(public: bool) -> str:
    return f'<span class="board-badge">{"Public" if public else LOCK + "Private"}</span>'


def tile(href: str, pictures: list[str], name: str, tally: str, badge: str) -> str:
    """A board or a wishlist on its owner's page."""
    return (
        f'<a class="board-item" href="{href}">{cover_box(pictures)}'
        f'<div class="board-body"><h2>{_e(name)}</h2>'
        f'<div class="board-meta">{tally}{badge}</div></div></a>'
    )


def _pictures(custom: str, items: list[Item]) -> list[str]:
    return [custom] if custom else [i.image for i in items]


def _heading(title: str, editor: str = "") -> str:
    # a long name in the largest size would push the page off the screen
    long = ' class="board-long"' if len(title) > 22 else ""
    return f'<div class="board-heading"><h1{long}>{_e(title)}</h1>{editor}</div>'


def masthead(box: str, noun: str, public: bool, heading: str, under: str) -> str:
    """The cover, and beside it what this is, its name and whose it is."""
    label = f"Public {noun}" if public else f"{LOCK}Private {noun}"
    return (f'<header class="board-head">{box}<div class="board-words">'
            f'<div class="board-label">{label}</div>{heading}{under}</div></header>')


def section_heading(title: str, editor: str = "") -> str:
    return f'<div class="board-heading board-section"><h2>{title}</h2>{editor}</div>'


def _editor(back: str, row: sqlite3.Row | None = None, taken: bool = False,
            noun: str = "board") -> str:
    """A native disclosure and a plain cancel link also work without script."""
    if row is None:
        action, name, submit, swap = f"/{noun}s/new", "", "Create", ""
        trigger = f'<summary class="board-new">+ New {noun}</summary>'
    else:
        action, name, submit = f'/boards/{row["id"]}/rename', row["name"], "Save"
        swap = ' data-swap=".board-words" data-done="Renamed."'
        trigger = f'<summary aria-label="Rename" title="Rename">{PENCIL}</summary>'
    error = ' aria-invalid="true" aria-describedby="name-error"' if taken else ""
    return (
        f'<details class="board-editor"{" open" if taken else ""}>{trigger}'
        f'<form method="post" action="{action}"{swap}>'
        f'<input name="name" type="text" maxlength="{boards.NAME_MAX}" value="{_e(name)}" '
        f'placeholder="{noun.capitalize()} name" aria-label="{noun.capitalize()} name" required{error}>'
        f'<button>{submit}</button><a href="{back}">Cancel</a></form></details>'
    )


def user_page(conn: sqlite3.Connection, by_url: dict[str, Item],
              owner: sqlite3.Row, mine: bool, lists: str = "") -> str:
    """Someone's wishlists and boards. Private ones only for their owner."""
    name = owner["name"]
    tiles = []
    for row in boards.boards_of(conn, owner["id"], only_public=not mine):
        items = visible(boards.pins(conn, row["id"]), by_url)
        custom = covers.path(conn, "board", row)
        tiles.append(tile(
            f'{authweb.user_href(name)}/{row["id"]}', _pictures(custom, items), row["name"],
            _count(len(items)), _badge(row["public"]) if mine else ""))
    new = _editor(authweb.user_href(name)) if mine else ""
    body = (
        boardstyle.STYLE + '<a class="board-back" href="/">&larr; Back to search</a>'
        + _heading(name) + lists + section_heading("Boards", new)
        + _grid(tiles, "No boards yet.", "board-tiles")
    )
    # the first screen of a laptop holds 34 of them, and a phone loads 36 of a lazy page anyway
    return authweb.page(f"cool stuff — {_e(name)}", at_once(body, 36), width=WIDTH,
                        script=boardstyle.SCRIPT if mine else "")


def _actions(row: sqlite3.Row, share: str, custom: str) -> str:
    act = f"/boards/{row['id']}"
    public = bool(row["public"])
    flip, done = (("Make private", "Only you can open this board.") if public else
                  ("Make public", "Anyone with the link can open this board."))
    link = _href(share) if public else ""
    copy = (
        f'<button type="button" data-copy="{link}">{LINK}'
        '<span aria-live="polite">Copy link</span></button>'
        f'<noscript><a href="{link}">Share link</a></noscript>'
    ) if link else ""
    return (
        f'<div class="board-actions">{copy}'
        f'<form method="post" action="{act}/public" data-swap=".board-label, .board-actions" '
        # the wanted state and not a flip: a double press or a stale tab changes nothing
        f'data-done="{done}"><input type="hidden" name="on" value="{int(not public)}">'
        f'<button>{flip}</button></form>{bare_cover(act, custom)}'
        f'<form method="post" action="{act}/delete" data-delete>'
        f'<button aria-label="Delete board" title="Delete board">{TRASH}</button></form></div>'
    )


def board_page(row: sqlite3.Row, owner: str, items: list[Item], mine: bool,
               share: str, taken: bool = False, cover: str = "") -> str:
    """A board inside the site. The owner also gets the controls."""
    home = authweb.user_href(owner)
    editor = _editor(f'{home}/{row["id"]}', row, taken) if mine else ""
    error = (
        '<p id="name-error" role="alert">That name is empty, or another of your boards '
        'already has it.</p>'
    ) if mine and taken else ""
    actions = _actions(row, share, cover) if mine else ""
    box = cover_box(_pictures(cover, items), f'/boards/{row["id"]}/cover' if mine else "")
    cards = [card(i, row["id"] if mine else None) for i in items]
    empty = "Nothing on this board yet."
    if mine:
        empty += " Save cards to it from the search page."
    body = (
        boardstyle.STYLE + f'<a class="board-back" href="{home}">&larr; {_e(owner)}</a>'
        + masthead(box, "board", bool(row["public"]), _heading(row["name"], editor) + error,
                   f'<p class="board-by"><b>{_e(owner)}</b> &middot; {_count(len(items))}</p>')
        + actions
        + _grid(cards, empty, part="board-cards")
    )
    return authweb.page(f"cool stuff — {_e(row['name'])}", body, width=WIDTH,
                        script=boardstyle.SCRIPT if mine else "")


def shared_page(row: sqlite3.Row, owner: str, items: list[Item], cover: str = "") -> str:
    """The board as anyone with its link sees it: the cards and nothing else."""
    body = (
        boardstyle.STYLE
        + masthead(cover_box(_pictures(cover, items)), "board", True, _heading(row["name"]),
                   f'<p class="board-by">A board by <b>{_e(owner)}</b> &middot; '
                   f'{_count(len(items))}</p>')
        + _grid([card(i) for i in items], "Nothing on this board yet.")
    )
    return authweb.page(f"{_e(row['name'])} — cool stuff", body, width=WIDTH)


def missing() -> str:
    """One answer for a board that does not exist and one that is not yours to see."""
    return authweb.page(
        "cool stuff — not found",
        "<h1>Nothing here</h1><p>This page does not exist, or it is not shared.</p>",
    )
