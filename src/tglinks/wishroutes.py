"""Every route of the wishlists.

`/w/<token>` is past the door: a guest without an account reads a public list
and reserves on it, so these handlers look the viewer up themselves. The rest
is behind the door, and the owner check is inside the sql.
"""

import asyncio
import secrets
import sqlite3

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

from . import accounts, ask, authweb, boardweb, covers, wishes, wishfetch, wishpics, wishweb
from .coverroutes import served, uploaded
from .httpin import (
    Id, address, fields, is_owner, json_body, may_see, owned, scheme, site_root, viewer,
)

router = APIRouter()
_limiter = ask.Limiter(per_minute=30)

GUEST = "wish_guest"
GUEST_SECONDS = 365 * 86400


def open_list(request: Request, token: str) -> sqlite3.Row | None:
    """The list if this browser may see it. Private and unknown look the same."""
    row = wishes.list_by_token(request.app.state.conn, token)
    return row if row and may_see(request, row) else None


def open_or_404(request: Request, token: str) -> sqlite3.Row:
    row = open_list(request, token)
    if row is None:
        raise HTTPException(status_code=404, detail="This wishlist is not here.")
    return row


def guest_of(request: Request) -> str:
    return wishes.hash_guest(request.cookies.get(GUEST, ""))


def items_of(request: Request, row: sqlite3.Row, mine: bool) -> list[dict]:
    state, guest = request.app.state, guest_of(request)
    wishfetch.let_go(state)
    found = wishes.wishes_of(state.conn, row["id"])
    for wish in found:
        if wishfetch.due(wish):
            wishfetch.ensure(state, wish)
    return [wishes.public(wish, guest, mine) for wish in found]


# ------------------------------------------------------------- past the door


@router.get("/w/{token}", response_class=HTMLResponse)
async def list_page(token: str, request: Request, taken: int = 0) -> HTMLResponse:
    row = open_list(request, token)
    if row is None:
        return HTMLResponse(boardweb.missing(), status_code=404)
    owner, who = accounts.by_id(request.app.state.conn, row["owner"]), viewer(request)
    mine = is_owner(who, row)
    return HTMLResponse(wishweb.list_page(
        row, owner["name"] if owner else "", items_of(request, row, mine), mine,
        f"{site_root(request)}/w/{token}", taken=bool(taken), member=who is not None,
        cover=covers.path(request.app.state.conn, "wishlist", row)))


@router.get("/w/{token}/state")
async def list_state(token: str, request: Request) -> JSONResponse:
    row = open_or_404(request, token)
    return JSONResponse({"items": items_of(request, row, is_owner(viewer(request), row))},
                        headers={"cache-control": "no-store"})


@router.get("/w/{token}/img/{wish_id}")
async def wish_picture(token: str, wish_id: Id, request: Request) -> Response:
    row = open_or_404(request, token)
    return served(wishpics.picture(request.app.state.conn, row["id"], wish_id))


async def guest_change(token: str, wish_id: int, request: Request, take: bool) -> Response:
    """Reserve or release, answered in json to the script and with a redirect to a form."""
    if not await _limiter.allow(address(request), asyncio.get_running_loop().time()):
        raise HTTPException(status_code=429, detail="Too many changes. Wait a minute.")
    row = open_or_404(request, token)
    conn = request.app.state.conn
    wish = wishes.wish_by_id(conn, wish_id)
    if wish is None or wish["list_id"] != row["id"]:
        raise HTTPException(status_code=404, detail="This wish is no longer here.")

    cookie = request.cookies.get(GUEST, "")
    if take:
        cookie = cookie or secrets.token_urlsafe(32)
    guest = wishes.hash_guest(cookie)
    change = wishes.reserve if take else wishes.release
    done = change(conn, row["id"], wish_id, guest)

    if "application/json" in request.headers.get("accept", ""):
        item = wishes.public(wishes.wish_by_id(conn, wish_id), guest,
                             is_owner(viewer(request), row))
        out = JSONResponse({"item": item}, status_code=200 if done else 409 if take else 403)
    else:
        out = RedirectResponse(f"/w/{token}#wish-{wish_id}", status_code=303)
    if take and done:
        out.set_cookie(GUEST, cookie, max_age=GUEST_SECONDS, httponly=True, samesite="lax",
                       # the whole site: an edit by the owner answers with `mine` too
                       secure=scheme(request) == "https", path="/")
    return out


@router.post("/w/{token}/reserve/{wish_id}")
async def reserve(token: str, wish_id: Id, request: Request) -> Response:
    return await guest_change(token, wish_id, request, take=True)


@router.post("/w/{token}/release/{wish_id}")
async def release(token: str, wish_id: Id, request: Request) -> Response:
    return await guest_change(token, wish_id, request, take=False)


# ----------------------------------------------------------- behind the door


def own_list(request: Request, list_id: int) -> sqlite3.Row:
    return owned(request, wishes.list_by_id(request.app.state.conn, list_id))


def own_wish(request: Request, list_id: int, wish_id: int) -> sqlite3.Row:
    own_list(request, list_id)
    wish = wishes.wish_by_id(request.app.state.conn, wish_id)
    if wish is None or wish["list_id"] != list_id:
        raise HTTPException(status_code=404, detail="This wish is no longer here.")
    return wish


def item_json(request: Request, wish_id: int) -> dict:
    wish = wishes.wish_by_id(request.app.state.conn, wish_id)
    return {"item": wishes.public(wish, guest_of(request), mine=True)}


def home_of(request: Request) -> str:
    return authweb.user_href(request.state.account["name"])


def list_json(row: sqlite3.Row, count: int, has: bool) -> dict:
    return {"id": row["id"], "name": row["name"], "token": row["token"],
            "public": bool(row["public"]), "count": count, "has": has}


def put_wish(request: Request, row: sqlite3.Row, url: str) -> sqlite3.Row:
    """The link on the list. A card already on the site needs no second reading."""
    state = request.app.state
    wish = wishes.add(state.conn, row["owner"], row["id"], url, wishfetch.from_card(state, url))
    if isinstance(wish, str):
        raise HTTPException(status_code=400, detail=wish)
    if wishfetch.due(wish):
        wishfetch.ensure(state, wish)
    return wish


@router.get("/api/wishlists")
async def my_lists(request: Request, url: str = "") -> list[dict]:
    """The viewer's wishlists for the save menu, each saying whether it holds the url."""
    conn, me = request.app.state.conn, request.state.account["id"]
    has = wishes.holding(conn, me, url) if url else set()
    return [list_json(row, row["count"], row["id"] in has)
            for row in wishes.lists_of(conn, me, only_public=False)]


@router.post("/api/wishlists")
async def new_list_api(request: Request) -> dict:
    """A new private list from the save menu, with the card already on it."""
    payload = await json_body(request)
    # the link first: a refused one must not leave an empty list behind
    url = wishes.web_url(payload.get("url"))
    if not url:
        raise HTTPException(status_code=400, detail="That is not a web link.")
    row = wishes.create(request.app.state.conn, request.state.account["id"],
                        str(payload.get("name") or ""))
    if row is None:
        raise HTTPException(status_code=400, detail="The name is taken or empty, "
                            "or there are too many wishlists.")
    put_wish(request, row, url)
    return list_json(row, 1, True)


@router.post("/wishlists/new")
async def new_list(request: Request) -> Response:
    form = await fields(request)
    row = wishes.create(request.app.state.conn, request.state.account["id"],
                        form.get("name", [""])[0])
    return RedirectResponse(f"/w/{row['token']}#edit" if row else home_of(request),
                            status_code=303)


@router.post("/wishlists/{list_id}/rename")
async def rename_list(list_id: Id, request: Request) -> Response:
    row = own_list(request, list_id)
    form = await fields(request)
    done = wishes.rename(request.app.state.conn, row["owner"], list_id, form.get("name", [""])[0])
    return RedirectResponse(f"/w/{row['token']}" + ("" if done else "?taken=1"), status_code=303)


@router.post("/wishlists/{list_id}/public")
async def publish_list(list_id: Id, request: Request) -> Response:
    """Open or close the list. The form says which: a second click, or a tab that
    has not heard of the first one, must not open what was just closed."""
    row = own_list(request, list_id)
    on = (await fields(request)).get("on", [""])[0]
    if on not in ("0", "1"):
        raise HTTPException(status_code=400, detail="Say whether to open or close the list.")
    wishes.set_public(request.app.state.conn, row["owner"], list_id, on == "1")
    if "application/json" in request.headers.get("accept", ""):
        return JSONResponse({"public": on == "1"})
    return RedirectResponse(f"/w/{row['token']}", status_code=303)


@router.post("/wishlists/{list_id}/backdrop")
async def choose_backdrop(list_id: Id, request: Request) -> dict:
    row = own_list(request, list_id)
    look = wishes.clean_backdrop(await json_body(request))
    if look is None:
        raise HTTPException(status_code=400, detail="There is no such backdrop.")
    wishes.set_backdrop(request.app.state.conn, row["owner"], list_id, look)
    return {"backdrop": look}


@router.post("/wishlists/{list_id}/delete")
async def delete_list(list_id: Id, request: Request) -> Response:
    row, state = own_list(request, list_id), request.app.state
    wishes.delete(state.conn, row["owner"], list_id)
    wishfetch.let_go(state)
    return RedirectResponse(home_of(request), status_code=303)


@router.post("/wishlists/{list_id}/add")
async def add_wish(list_id: Id, request: Request) -> dict:
    """A new wish by its link."""
    row = own_list(request, list_id)
    url = wishes.web_url((await json_body(request)).get("url"))
    if not url:
        raise HTTPException(status_code=400, detail="That is not a web link.")
    return item_json(request, put_wish(request, row, url)["id"])


@router.post("/wishlists/{list_id}/wish/{wish_id}")
async def edit_wish(list_id: Id, wish_id: Id, request: Request) -> dict:
    # the body first: the wish can finish loading while it arrives
    changes = await json_body(request)
    wish = own_wish(request, list_id, wish_id)
    if "image" in changes:
        if changes["image"] == wish["shown"]:
            # a form that sends every field back must not drop the uploaded picture
            del changes["image"]
        elif changes["image"] and not wishes.web_url(changes["image"]):
            raise HTTPException(status_code=400, detail="The picture is not a web link.")
    state, on = request.app.state, changes.get("in_vault")
    if on is True and wishes.in_vault(wish) is False and wishes.too_private(wish["url"]):
        raise HTTPException(status_code=400,
                            detail="This link looks private, so it stays out of the collection.")
    wishes.edit(state.conn, request.state.account["id"], list_id, wish_id, changes)
    if isinstance(on, bool):
        wishes.choose_vault(state.conn, wish, on)
        wish = wishes.wish_by_id(state.conn, wish_id)
        if wishfetch.due(wish):
            wishfetch.ensure(state, wish)
    return item_json(request, wish_id)


@router.post("/wishlists/{list_id}/wish/{wish_id}/picture")
async def upload_picture(list_id: Id, wish_id: Id, request: Request) -> dict:
    own_wish(request, list_id, wish_id)
    mime, data = await uploaded(request)
    if not wishpics.put_picture(request.app.state.conn, request.state.account["id"],
                                list_id, wish_id, mime, data):
        # removed from another tab while the bytes were on their way
        raise HTTPException(status_code=404, detail="This wish is no longer here.")
    return item_json(request, wish_id)


@router.post("/wishlists/{list_id}/wish/{wish_id}/remove")
async def remove_wish(list_id: Id, wish_id: Id, request: Request) -> dict:
    own_wish(request, list_id, wish_id)
    state = request.app.state
    wishes.remove(state.conn, request.state.account["id"], list_id, wish_id)
    wishfetch.let_go(state)
    return {"ok": True}
