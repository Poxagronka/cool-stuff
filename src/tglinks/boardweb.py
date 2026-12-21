"""The user page, the board page and the shared board: plain html, no script.

Every title, description and domain here is a model's writing about a page off
the internet, every name was typed by a person, and every url came out of a
chat. All of it goes through `html.escape`, and a url only becomes a link or a
picture when it is plainly http(s) — `javascript:alert(1)` survives escaping
whole, so escaping is not the check.
"""

import html
import re
import sqlite3

from . import authweb, boards
from .portal import Item

WEB_URL = re.compile(r"^https?://", re.I)
WIDTH = "1100px"

STYLE = """<style>
  /* the shell centres a short form; a board grows downwards from the top */
  body { align-items: start; }
  .grid { display: grid; gap: 14px; margin-top: 14px;
          grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
  .c { display: flex; flex-direction: column; overflow: hidden;
       background: var(--raise); border: 1px solid var(--line); border-radius: 12px; }
  .c img { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover;
           background: #17171b; }
  .c .in { display: flex; flex-direction: column; gap: 6px; padding: 12px 13px 13px;
           font-size: 13.5px; flex: 1; }
  .c b { font-weight: 600; line-height: 1.35; }
  .c .dsc { color: var(--dim); flex: 1; }
  .c .dm { color: var(--dimmer); font-size: 12px; overflow-wrap: anywhere; }
  .c .dm a { color: var(--dim); }
  .c a.cover { color: inherit; text-decoration: none; }
  .c a.cover:hover b { text-decoration: underline; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .bar form { margin: 0; }
  .bar code { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace;
              color: var(--dim); overflow-wrap: anywhere; }
  .inline { display: flex; gap: 10px; align-items: center; max-width: 420px; }
  .inline input { margin: 0; }
  .inline button { margin: 0; white-space: nowrap; }
  .lead { color: var(--dim); font-size: 13px; margin: -16px 0 18px; }
  .empty { margin-top: 14px; }
</style>"""


def _e(text) -> str:
    return html.escape(str(text or ""))


def _href(url: str) -> str:
    """The url fit to be an href or a src, or empty when it is not http(s)."""
    return _e(url) if WEB_URL.match(url or "") else ""


def card(item: Item, extra: str = "") -> str:
    """One note as a static card. `extra` is the owner's control, if any."""
    src = _href(item.image)
    shot = f'<img src="{src}" alt="" loading="lazy">' if src else ""
    link = _href(item.url)
    domain = _e(item.domain or item.url)
    out = (f'<a href="{link}" target="_blank" rel="noopener noreferrer">{domain}</a>'
           if link else domain)
    return (
        f'<div class="c">{shot}<div class="in">'
        f"<b>{_e(item.title or item.domain)}</b>"
        f'<div class="dsc">{_e(item.description)}</div>'
        f'<div class="dm">{out}</div>{extra}</div></div>'
    )


def _grid(cards: list[str], empty: str) -> str:
    if not cards:
        return f'<p class="empty">{_e(empty)}</p>'
    return f'<div class="grid">{"".join(cards)}</div>'


def visible(urls: list[str], by_url: dict[str, Item]) -> list[Item]:
    """The urls that still have a card on the site, in the order given."""
    return [by_url[u] for u in urls if u in by_url]


def _tile(owner: str, row: sqlite3.Row, items: list[Item], mine: bool) -> str:
    cover = next((_href(i.image) for i in items if _href(i.image)), "")
    shot = f'<img src="{cover}" alt="" loading="lazy">' if cover else ""
    badge = ""
    if mine:
        badge = f' <span class="tag">{"public" if row["public"] else "private"}</span>'
    count = len(items)
    return (
        f'<div class="c"><a class="cover" href="{authweb.user_href(owner)}/{row["id"]}">{shot}'
        f'<div class="in"><b>{_e(row["name"])}</b>'
        f'<div class="dm">{count} {"card" if count == 1 else "cards"}{badge}</div>'
        "</div></a></div>"
    )


def user_page(conn: sqlite3.Connection, by_url: dict[str, Item],
              owner: sqlite3.Row, mine: bool) -> str:
    """Someone's boards. Private boards only for their owner."""
    name = owner["name"]
    tiles = [
        _tile(name, row, visible(boards.pins(conn, row["id"]), by_url), mine)
        for row in boards.boards_of(conn, owner["id"], only_public=not mine)
    ]
    new = (
        '<form class="inline" method="post" action="/boards/new">'
        '<input name="name" type="text" maxlength="60" placeholder="New board" required>'
        "<button>Create</button></form>"
    ) if mine else ""
    body = (
        STYLE + '<div class="head">'
        f"<h1>{_e(name)}</h1>"
        '<a href="/">&larr; back to search</a></div>'
        f"{new}"
        '<div class="sub">boards</div>'
        + _grid(tiles, "No boards yet.")
    )
    return authweb.page(f"cool stuff — {_e(name)}", body, width=WIDTH)


def _owner_bar(row: sqlite3.Row, share: str, taken: bool) -> str:
    act = f"/boards/{row['id']}"
    flip = "Make private" if row["public"] else "Make public"
    bad = ('<div class="bad">That name is empty, or another of your boards already has it.</div>'
           if taken else "")
    rename = (
        f'<form class="inline" style="margin-bottom:12px" method="post" action="{act}/rename">'
        f'<input name="name" type="text" maxlength="60" value="{_e(row["name"])}" '
        'aria-label="Board name" required>'
        f'<button class="copy">Rename</button></form>{bad}'
    )
    link = ""
    if row["public"]:
        link = (f"<code>{_e(share)}</code>"
                f'<button class="copy" type="button" data-copy="{_e(share)}">copy link</button>')
    return rename + (
        '<div class="bar">'
        f'<form method="post" action="{act}/public"><button class="copy">{flip}</button></form>'
        f"{link}"
        f'<form method="post" action="{act}/delete" '
        "onsubmit=\"return confirm('Delete this board? The cards stay on the site.')\">"
        '<button class="copy">Delete board</button></form></div>'
    )


def board_page(row: sqlite3.Row, owner: str, items: list[Item], mine: bool,
               share: str, taken: bool = False) -> str:
    """A board inside the site. The owner also gets the controls."""
    act = f"/boards/{row['id']}/unpin"

    def remove(item: Item) -> str:
        return (f'<form method="post" action="{act}">'
                f'<input type="hidden" name="url" value="{_e(item.url)}">'
                '<button class="copy">Remove</button></form>')

    cards = [card(i, remove(i) if mine else "") for i in items]
    body = (
        STYLE + '<div class="head">'
        f"<h1>{_e(row['name'])}</h1>"
        f'<a href="{authweb.user_href(owner)}">&larr; {_e(owner)}</a></div>'
        + (_owner_bar(row, share, taken) if mine else "")
        + _grid(cards, "Nothing on this board yet. Save cards to it from the search page.")
    )
    return authweb.page(f"cool stuff — {_e(row['name'])}", body, width=WIDTH,
                        script=authweb.COPY_JS if mine else "")


def shared_page(row: sqlite3.Row, owner: str, items: list[Item]) -> str:
    """The board as anyone with its link sees it: the cards and nothing else."""
    body = (
        STYLE + f"<h1>{_e(row['name'])}</h1>"
        f'<p class="lead">A board by {_e(owner)}</p>'
        + _grid([card(i) for i in items], "Nothing on this board yet.")
    )
    return authweb.page(f"{_e(row['name'])} — cool stuff", body, width=WIDTH)


def missing() -> str:
    """One answer for a board that does not exist and one that is not yours to see."""
    return authweb.page(
        "cool stuff — not found",
        "<h1>Nothing here</h1><p>This page does not exist, or it is not shared.</p>",
    )
