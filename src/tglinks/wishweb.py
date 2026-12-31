"""The wishlist page and the wishlists part of a member's page.

The page is the same html for everybody. The owner's copy only adds a dock and
the edit controls, and a guest is never sent those at all. Titles, prices, tags
and urls are untrusted, exactly as on the boards.

static/wish/page.js refills these cards in place and clones the blank one in the
<template>, so the markup of a card has this one home.
"""

import json

from . import assets, authweb, boards, boardstyle, wishes
from .boardweb import (
    COAST, CROSS, LINK, LOCK, OUT, PENCIL, TRASH, WIDTH, _badge, _count, _e, _editor, _frame, _grid,
    _heading, _href, _src, at_once, bare_cover, cover_box, masthead, section_heading, tile,
)

TAGS_SHOWN = 3
BLANK = {
    "id": "", "url": "", "domain": "", "title": "", "description": "", "image": "",
    "price": "", "tags": [], "status": "ready", "reserved": False, "mine": False,
}
NOTE = "Reservations are anonymous, and only the browser that made one can undo it."


def _tally(gifts: int, reserved: int) -> str:
    return _count(gifts, "gift") + (f" / {reserved} reserved" if reserved else "")


def _act(token: str, wish: dict) -> str:
    """A real form, so a reservation does not need javascript."""
    verb = "release" if wish["mine"] else "reserve"
    label = "Undo" if wish["mine"] else "Reserved" if wish["reserved"] else "Reserve"
    off = " disabled" if wish["reserved"] and not wish["mine"] else ""
    return (
        f'<form class="wish-act" method="post" action="/w/{_e(token)}/{verb}/{wish["id"]}">'
        '<span class="wish-yours">Reserved by you</span>'
        f'<button aria-describedby="wish-{wish["id"]}-name"{off}>{label}</button></form>'
    )


def _card(token: str, wish: dict, mine: bool) -> str:
    """Every slot is always there, empty ones hidden: page.js fills them later."""
    state = "mine" if wish["mine"] else "taken" if wish["reserved"] else "free"
    loading = " data-loading" if wish["status"] == "loading" else ""
    link = _href(wish["url"])
    href = f' href="{link}"' if link else ""
    tags = wish["tags"][:TAGS_SHOWN]
    chips = "".join(f"<span>{_e(tag)}</span>" for tag in tags)

    def gone(value) -> str:
        return "" if value else " hidden"

    pencil = (
        f'<button type="button" class="wish-pencil" aria-label="Edit gift" title="Edit gift" '
        f'aria-describedby="wish-{wish["id"]}-name">{PENCIL}</button>'
    ) if mine else ""
    return (
        f'<article class="board-item wish-card" id="wish-{wish["id"]}" '
        f'data-id="{wish["id"]}" data-state="{state}"{loading}>'
        f'<div class="wish-picture">{_frame(_src(wish["image"]), wish["domain"] or " ")}'
        '<div class="wish-fog" aria-hidden="true"><i></i><i></i></div></div>'
        f'<div class="board-body"><h2 id="wish-{wish["id"]}-name">'
        f'{_e(wish["title"] or wish["domain"])}</h2>'
        f'<div class="wish-price"{gone(wish["price"])}>{_e(wish["price"])}</div>'
        f'<p class="wish-about"{gone(wish["description"])}>{_e(wish["description"])}</p>'
        '<div class="wish-bones" aria-hidden="true"><i></i><i></i></div>'
        f'<div class="wish-tags"{gone(tags)}>{chips}</div>'
        f'<a class="pin-link"{href} target="_blank" rel="noopener noreferrer">'
        f'<span>{_e(wish["domain"])}</span>{OUT}</a>'
        f'{_act(token, wish)}</div>{pencil}</article>'
    )


def _head(row, owner: str, items: list[dict], share: str, cover: str, mine: bool) -> str:
    """The boards' stylesheet first, so page.css can answer it. A preview only when public."""
    scene = f'wish/scenes/{wishes.backdrop_of(row)["coast"]}/scene'
    # the page itself and the workers of the coast first: the land takes longest
    scripts = assets.modules("wish/page.js", f"{scene}-hire.js", f"{scene}-worker.js", f"{scene}.js",
                             f"{scene}-warm.js", "wish/fog.js", "wish/burst.js", *(["wish/edit.js"] if mine else []))
    head = boardstyle.STYLE + (
        f'<link rel="stylesheet" href="{assets.ROOT}/wish/page.css">'
        + "".join(f'<link rel="modulepreload" href="{assets.ROOT}/{name}">' for name in scripts) +
        # nothing draws the diorama without javascript, so its room is given back
        "<noscript><style>:root { --hero: 260px; }</style></noscript>"
    )
    if not row["public"]:
        return head
    # a preview is fetched from outside, so the site's own path needs its host
    first = cover or next((i["image"] for i in items if _src(i["image"])), "")
    shown = _href(share.rsplit("/w/", 1)[0] + first if first.startswith("/") else first)
    tags = [
        ("og:type", "website"), ("og:title", _e(row["name"])),
        ("og:description", f'A wishlist by {_e(owner)}, {_count(len(items), "gift")}'),
        ("og:image", shown),
    ]
    return head + "".join(
        f'<meta property="{key}" content="{value}">' for key, value in tags if value)


def _tools(row, taken: bool, cover: str) -> str:
    """Adding, renaming and deleting. Shown in edit mode, sent to the owner only."""
    act = f'/wishlists/{row["id"]}'
    bad = ' aria-invalid="true" aria-describedby="wish-taken"' if taken else ""
    error = "That name is empty, or another of your wishlists already has it." if taken else ""
    return (
        # no script to open edit mode, so the parts that are plain forms stay open.
        # adding is not one of them: its route takes json only
        '<noscript><style>.wish-tools { display: grid; } .wish-tools .wish-add { display: none; }'
        '</style></noscript>'
        '<section class="wish-tools" aria-label="Edit this wishlist">'
        '<form class="wish-add" id="wish-add"><input name="url" type="text" inputmode="url" '
        'autocomplete="off" autocapitalize="off" spellcheck="false" required '
        'placeholder="Paste a link to add a gift" aria-label="Link to a gift">'
        '<button>Add gift</button></form>'
        f'<div class="wish-manage"><form method="post" action="{act}/rename" id="wish-rename" '
        'data-swap=".board-heading, #wish-rename, #wish-taken" data-done="Renamed.">'
        f'<input name="name" type="text" maxlength="{boards.NAME_MAX}" required '
        f'value="{_e(row["name"])}" aria-label="Wishlist name"{bad}>'
        f'<button class="ghost">Rename</button></form>{bare_cover(act, cover)}'
        f'<form method="post" action="{act}/delete" id="wish-delete">'
        f'<button class="ghost wish-danger">{TRASH}Delete list</button></form></div>'
        f'<p id="wish-taken" class="wish-bad" role="alert">{error}</p></section>'
    )


def _dock(row, share: str) -> str:
    public = bool(row["public"])
    state, flip = ("Public", "Make private") if public else ("Private", "Make public")
    link = _href(share)
    copy = (f'<button type="button" id="wish-copy" data-copy="{link}">{LINK}Copy link</button>'
            if link else "")
    return (
        '<div class="wish-dock" role="group" aria-label="Your wishlist">'
        f'<button type="button" id="wish-edit" aria-pressed="false">{PENCIL}'
        '<span>Edit</span></button>'
        f'<form method="post" action="/wishlists/{row["id"]}/public">'
        # the wanted state and not a flip: a double press or a stale tab changes nothing
        f'<button name="on" value="{int(not public)}" title="{flip}" aria-label="{state}. {flip}">'
        # a public list hides the lock in css, so the script has it at hand
        f'{LOCK}<span>{state}</span>'
        f'<i class="wish-switch{" wish-on" if public else ""}"></i></button></form>'
        '<button type="button" class="wish-look" popovertarget="wish-backdrop" '
        f'aria-label="Backdrop" title="Backdrop">{COAST}<span>Backdrop</span></button>{copy}</div>'
    )


def _auto(on: bool) -> str:
    def choice(value: str, label: str, more: str) -> str:
        return (f'<label><input type="radio" name="auto" value="{value}" autocomplete="off"{more}>'
                f"<span>{label}</span></label>")
    return (
        '<fieldset class="wish-pick wish-pick-auto" aria-label="Weather and time of day"><div>'
        + choice("true", "Dynamic",
                 ' aria-describedby="wish-auto-note"' + (" checked" if on else ""))
        + choice("false", "Custom", "" if on else " checked")
        + '</div></fieldset><p class="wish-auto-note" id="wish-auto-note">'
        "<span>Day turns to night, the weather and the wind are a surprise.</span>"
        '<span class="wish-calm">Each visit has its own hour. Nothing moves, because this device '
        "asks for less motion.</span></p>"
    )


def _backdrop(look: dict) -> str:
    """The settings. The browser opens and closes the panel by itself.

    page.css hides the light, the weather and the fog while the backdrop is dynamic.
    """
    groups = ""
    fog = f'{look["fog"]}%' if look["fog"] else "Off"
    for name, (title, options) in wishes.SCENE.items():
        choices = "".join(
            f'<label><input type="radio" name="{name}" value="{value}" autocomplete="off"'
            f'{" checked" if value == look[name] else ""}>'
            # a background and not an <img>: a picture that is not there leaves a plain tile
            + (f'<i style="background-image:url({assets.ROOT}/wish/scenes/{value}.jpg)"></i>'
               if name == "coast" else "")
            + f"<span>{label}</span></label>" for value, label in options.items())
        groups += (f'<fieldset class="wish-pick wish-pick-{name}"><legend>{title}</legend>'
                   f"<div>{choices}</div></fieldset>")
        if name == "coast":
            groups += _auto(look["auto"])
        elif name == "weather":
            groups += (
                '<label class="wish-haze">Fog<input type="range" name="fog" min="0" max="100" '
                f'value="{look["fog"]}" aria-valuetext="{fog}" autocomplete="off">'
                f'<b aria-hidden="true">{fog}</b></label>')
    return (
        '<div class="wish-panel" id="wish-backdrop" popover role="dialog" aria-label="Backdrop">'
        f'<form>{groups}<p class="wish-bad" role="alert"></p></form></div>'
    )


DIALOG = f"""<dialog class="wish-dialog" id="wish-dialog" aria-labelledby="wish-dialog-name">
<form method="dialog">
  <div class="wish-top"><h2 id="wish-dialog-name" tabindex="-1" autofocus>Edit gift</h2>
    <button type="button" class="wish-x" data-do="close" aria-label="Close">{CROSS}</button></div>
  <div class="wish-shot"><div class="wish-preview"></div>
    <div class="wish-swap">
      <div><button type="button" class="ghost" data-do="pick">Replace picture</button>
      <button type="button" class="ghost" data-do="bare">Remove picture</button></div>
      <p>You can also paste or drop a picture here.</p>
      <input type="file" name="file" accept="image/*" hidden>
      <label>Picture link<input name="image" type="text" inputmode="url" autocomplete="off"
        placeholder="https://"></label></div></div>
  <div class="wish-pair"><label>Title<input name="title" type="text" maxlength="{wishes.LIMITS['title']}"></label>
    <label>Price<input name="price" type="text" maxlength="{wishes.LIMITS['price']}"
      autocomplete="off"></label></div>
  <label>Description<textarea name="description" rows="3"
    maxlength="{wishes.LIMITS['description']}"></textarea></label>
  <label>Tags, separated by commas<input name="tags" type="text" autocomplete="off"></label>
  <label class="wish-check" id="wish-vault"><input name="in_vault" type="checkbox">
    <span>Show in the cool stuff collection<small>Without your name or the list's name</small>
    </span></label>
  <a class="pin-link" id="wish-source" target="_blank" rel="noopener noreferrer"
    ><span></span>{OUT}</a>
  <p class="wish-bad" id="wish-error" role="alert"></p>
  <div class="wish-foot">
    <button type="button" class="ghost wish-danger" data-do="remove">Remove gift</button>
    <button type="button" class="ghost" data-do="clear">Clear reservation</button>
    <button data-do="save">Save</button></div>
</form></dialog>"""


def list_page(row, owner_name: str, items: list[dict], mine: bool, share: str,
              taken: bool = False, member: bool = False, cover: str = "") -> str:
    """`member` is any signed-in viewer: only they get a link into the site."""
    token, look = row["token"], wishes.backdrop_of(row)
    back = (f'<a class="board-back" href="{authweb.user_href(owner_name)}">&larr; '
            f'{_e(owner_name)}</a>') if mine or member else ""
    cards = "".join(_card(token, wish, mine) for wish in items)
    island = {"id": row["id"] if mine else None, "token": token, "public": bool(row["public"]),
              "mine": mine, "taken": taken, "cover": cover, "items": items,
              "backdrop": look}
    box = cover_box([cover] if cover else [i["image"] for i in items],
                    f'/wishlists/{row["id"]}/cover' if mine else "")
    under = (
        f'<p class="board-by">A wishlist by <b>{_e(owner_name)}</b></p>'
        f'<p class="wish-count" id="wish-count">'
        f'{_tally(len(items), sum(i["reserved"] for i in items))}</p>'
    )
    body = (
        f'{back}<div class="wish-hero">'
        + masthead(box, "wishlist", bool(row["public"]), _heading(row["name"]), under)
        + "</div>" + (_tools(row, taken, cover) if mine else "")
        + f'<p class="wish-hint">{NOTE}</p>'
        f'<p class="board-empty" id="wish-empty"{" hidden" if items else ""}>No gifts yet.</p>'
        f'<div class="board-grid" id="wish-grid">{cards}</div>'
        f'<template id="wish-blank">{_card(token, BLANK, mine)}</template>'
    )
    # outside the sheet: its entrance animation would become the box that these
    # fixed elements are placed in
    after = (
        '<canvas class="wish-scene" id="wish-scene" aria-hidden="true"></canvas>'
        + (_dock(row, share) + _backdrop(look) + DIALOG if mine else "")
        + '<div class="wish-toast" id="wish-toast" role="status"></div>'
        # a title holding "</script>" would end the block, so no "<" survives in it
        '<script type="application/json" id="wish-data">'
        + json.dumps(island).replace("<", "\\u003c")
        + f'</script><script type="module" src="{assets.ROOT}/wish/page.js"></script>'
    )
    # the cover and the first row of gifts are on the first screen
    return authweb.page(f"{_e(row['name'])} — cool stuff", at_once(body, 8), width=WIDTH, script=after,
                        head=_head(row, owner_name, items, share, cover, mine))


def section(rows, mine: bool) -> str:
    """The wishlists on `/u/<name>`. A visitor with nothing to see gets no heading."""
    if not rows and not mine:
        return ""
    # an empty href is this same page, which is where Cancel has to stay
    new = _editor("", noun="wishlist") if mine else ""
    return section_heading("Wishlists", new) + _grid(
        [tile(f'/w/{_e(row["token"])}', row["covers"], row["name"],
              _tally(row["count"], row["reserved"]), _badge(row["public"]) if mine else "")
         for row in rows], "No wishlists yet.", "board-tiles")
