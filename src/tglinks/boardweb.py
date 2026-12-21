"""The user page, the board page and the read-only shared board.

Names, note text and urls are untrusted. Escaping protects the markup, but
only an http(s) url can become a link or picture.
"""

import html
import re
import sqlite3

from . import authweb, boards, boardstyle, brand
from .portal import Item

WEB_URL = re.compile(r"^https?://", re.I)
WIDTH = "1100px"


def _e(text) -> str:
    return html.escape(str(text or ""))


def _href(url: str) -> str:
    """The url fit to be an href or a src, or empty when it is not http(s)."""
    return _e(url) if WEB_URL.match(url or "") else ""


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


def _frame(url: str, domain: str = "") -> str:
    """Keep the cover in place even when an image fails to load."""
    src = _href(url)
    shot = (f'<img src="{src}" alt="" loading="lazy" referrerpolicy="no-referrer" '
            'onerror="this.remove()">') if src else ""
    fallback = brand.GLYPH
    if domain:
        # match the search grid's domain colours, including its 32-bit wrap
        hue = 0
        for char in domain:
            hue = (31 * hue + ord(char)) & 0xFFFFFFFF
        hue = min(hue, 2**32 - hue) % 360
        fallback = f'<span class="pin-word" style="--h:{hue}"><b>{_e(domain)}</b></span>'
    return f'<div class="board-frame" aria-hidden="true">{fallback}{shot}</div>'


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
            f'<form class="pin-remove" method="post" action="/boards/{board_id}/unpin">'
            f'<input type="hidden" name="url" value="{_e(item.url)}">'
            f'<button aria-label="Remove {title} from board" title="Remove from board">'
            f'{CROSS}</button></form>'
        )
    return (
        f'<article class="board-item">{_frame(item.image, item.domain)}'
        f'<div class="board-body"><h2>{title}</h2>'
        f'<p>{_e(item.description)}</p>{out}</div>{remove}</article>'
    )


def _grid(cards: list[str], empty: str) -> str:
    if not cards:
        return f'<p class="board-empty">{_e(empty)}</p>'
    return f'<div class="board-grid">{"".join(cards)}</div>'


def visible(urls: list[str], by_url: dict[str, Item]) -> list[Item]:
    """The urls that still have a card on the site, in the order given."""
    return [by_url[u] for u in urls if u in by_url]


def _count(n: int, noun: str = "card") -> str:
    return f'{n} {noun}{"s" if n != 1 else ""}'


def _badge(public: bool) -> str:
    return f'<span class="board-badge">{"Public" if public else LOCK + "Private"}</span>'


def _tile(owner: str, row: sqlite3.Row, items: list[Item], mine: bool) -> str:
    cover = next((i.image for i in items if WEB_URL.match(i.image or "")), "")
    badge = _badge(row["public"]) if mine else ""
    return (
        f'<a class="board-item" href="{authweb.user_href(owner)}/{row["id"]}">{_frame(cover)}'
        f'<div class="board-body"><h2>{_e(row["name"])}</h2>'
        f'<div class="board-meta">{_count(len(items))}{badge}</div></div></a>'
    )


def _heading(title: str, editor: str = "") -> str:
    return f'<div class="board-heading"><h1>{_e(title)}</h1>{editor}</div>'


def _editor(back: str, row: sqlite3.Row | None = None, taken: bool = False) -> str:
    """A native disclosure and a plain cancel link also work without script."""
    if row is None:
        action, name, submit = "/boards/new", "", "Create"
        trigger = '<summary class="board-new">+ New board</summary>'
    else:
        action, name, submit = f'/boards/{row["id"]}/rename', row["name"], "Save"
        trigger = f'<summary aria-label="Rename" title="Rename">{PENCIL}</summary>'
    error = ' aria-invalid="true" aria-describedby="name-error"' if taken else ""
    return (
        f'<details class="board-editor"{" open" if taken else ""}>{trigger}'
        f'<form method="post" action="{action}">'
        f'<input name="name" type="text" maxlength="{boards.NAME_MAX}" value="{_e(name)}" '
        f'placeholder="Board name" aria-label="Board name" required{error}>'
        f'<button>{submit}</button><a href="{back}">Cancel</a></form></details>'
    )


def user_page(conn: sqlite3.Connection, by_url: dict[str, Item],
              owner: sqlite3.Row, mine: bool) -> str:
    """Someone's boards. Private boards only for their owner."""
    name = owner["name"]
    tiles = [
        _tile(name, row, visible(boards.pins(conn, row["id"]), by_url), mine)
        for row in boards.boards_of(conn, owner["id"], only_public=not mine)
    ]
    new = _editor(authweb.user_href(name)) if mine else ""
    body = (
        boardstyle.STYLE + '<a class="board-back" href="/">&larr; Back to search</a>'
        + _heading(name, new)
        + f'<div class="board-meta">{_count(len(tiles), "board")}</div>'
        + _grid(tiles, "No boards yet.")
    )
    return authweb.page(f"cool stuff — {_e(name)}", body, width=WIDTH,
                        script=boardstyle.SCRIPT if mine else "")


def _actions(row: sqlite3.Row, share: str) -> str:
    act = f"/boards/{row['id']}"
    flip = "Make private" if row["public"] else "Make public"
    link = _href(share) if row["public"] else ""
    copy = (
        f'<button type="button" data-copy="{link}" hidden>{LINK}'
        '<span aria-live="polite">Copy link</span></button>'
        f'<noscript><a href="{link}">Share link</a></noscript>'
    ) if link else ""
    return (
        f'<div class="board-actions">{copy}'
        f'<form method="post" action="{act}/public"><button>{flip}</button></form>'
        f'<form method="post" action="{act}/delete" data-delete hidden>'
        f'<button aria-label="Delete board" title="Delete board">{TRASH}</button></form></div>'
    )


def board_page(row: sqlite3.Row, owner: str, items: list[Item], mine: bool,
               share: str, taken: bool = False) -> str:
    """A board inside the site. The owner also gets the controls."""
    home = authweb.user_href(owner)
    editor = _editor(f'{home}/{row["id"]}', row, taken) if mine else ""
    error = (
        '<p id="name-error" role="alert">That name is empty, or another of your boards '
        'already has it.</p>'
    ) if mine and taken else ""
    actions = _actions(row, share) if mine else ""
    cards = [card(i, row["id"] if mine else None) for i in items]
    empty = "Nothing on this board yet."
    if mine:
        empty += " Save cards to it from the search page."
    body = (
        boardstyle.STYLE + f'<a class="board-back" href="{home}">&larr; {_e(owner)}</a>'
        + _heading(row["name"], editor) + error
        + f'<div class="board-meta">{_badge(row["public"])}{_count(len(items))}{actions}</div>'
        + _grid(cards, empty)
    )
    return authweb.page(f"cool stuff — {_e(row['name'])}", body, width=WIDTH,
                        script=boardstyle.SCRIPT if mine else "")


def shared_page(row: sqlite3.Row, owner: str, items: list[Item]) -> str:
    """The board as anyone with its link sees it: the cards and nothing else."""
    body = (
        boardstyle.STYLE + _heading(row["name"])
        + f'<div class="board-meta">A board by {_e(owner)} &middot; {_count(len(items))}</div>'
        + _grid([card(i) for i in items], "Nothing on this board yet.")
    )
    return authweb.page(f"{_e(row['name'])} — cool stuff", body, width=WIDTH)


def missing() -> str:
    """One answer for a board that does not exist and one that is not yours to see."""
    return authweb.page(
        "cool stuff — not found",
        "<h1>Nothing here</h1><p>This page does not exist, or it is not shared.</p>",
    )
