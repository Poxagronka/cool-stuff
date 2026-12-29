"""The routes of the covers: the same three for a board and for a wishlist."""

import sqlite3

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse, Response

from . import authweb, boards, covers, wishes
from .httpin import Id, is_owner, read, viewer

router = APIRouter()


async def uploaded(request: Request) -> tuple[str, bytes]:
    """The picture in the body and its type, or the refusal."""
    data = await read(request, covers.PICTURE_MAX, "The picture is")
    mime = covers.mime_of(data)
    if not mime:
        raise HTTPException(status_code=415, detail="The picture must be a jpeg, png or webp.")
    if not covers.room_for(request.app.state.conn, len(data)):
        raise HTTPException(status_code=413, detail="There is no room left for pictures.")
    return mime, data


def served(found: sqlite3.Row | None) -> Response:
    if found is None:
        raise HTTPException(status_code=404, detail="This picture is no longer here.")
    # the address carries the hash of the bytes, so it never means another picture
    return Response(found["data"], media_type=found["mime"], headers={
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=31536000, immutable",
    })


def show(request: Request, kind: str, row: sqlite3.Row | None) -> Response:
    """Whoever may see the page may see its cover, and nobody else."""
    seen = row and (row["public"] or is_owner(viewer(request), row))
    return served(covers.picture(request.app.state.conn, kind, row["id"]) if seen else None)


def owned(request: Request, row: sqlite3.Row | None) -> sqlite3.Row:
    if row is None or row["owner"] != request.state.account["id"]:
        raise HTTPException(status_code=404, detail="This page is not here.")
    return row


@router.get("/b/{token}/cover")
async def board_cover(token: str, request: Request) -> Response:
    return show(request, "board", boards.board_by_token(request.app.state.conn, token))


@router.get("/w/{token}/cover")
async def wishlist_cover(token: str, request: Request) -> Response:
    return show(request, "wishlist", wishes.list_by_token(request.app.state.conn, token))


@router.post("/boards/{board_id}/cover")
async def put_board_cover(board_id: Id, request: Request) -> dict:
    conn = request.app.state.conn
    owned(request, boards.board_by_id(conn, board_id))
    mime, data = await uploaded(request)
    # asked again: it can be deleted while the bytes are on their way
    row = owned(request, boards.board_by_id(conn, board_id))
    covers.put(conn, "board", board_id, mime, data)
    return {"cover": covers.path(conn, "board", row)}


@router.post("/wishlists/{list_id}/cover")
async def put_wishlist_cover(list_id: Id, request: Request) -> dict:
    conn = request.app.state.conn
    owned(request, wishes.list_by_id(conn, list_id))
    mime, data = await uploaded(request)
    row = owned(request, wishes.list_by_id(conn, list_id))
    covers.put(conn, "wishlist", list_id, mime, data)
    return {"cover": covers.path(conn, "wishlist", row)}


@router.post("/boards/{board_id}/cover/remove")
async def drop_board_cover(board_id: Id, request: Request) -> Response:
    conn = request.app.state.conn
    owned(request, boards.board_by_id(conn, board_id))
    covers.drop(conn, "board", board_id)
    conn.commit()
    home = authweb.user_href(request.state.account["name"])
    return RedirectResponse(f"{home}/{board_id}", status_code=303)


@router.post("/wishlists/{list_id}/cover/remove")
async def drop_wishlist_cover(list_id: Id, request: Request) -> Response:
    conn = request.app.state.conn
    row = owned(request, wishes.list_by_id(conn, list_id))
    covers.drop(conn, "wishlist", list_id)
    conn.commit()
    return RedirectResponse(f"/w/{row['token']}", status_code=303)
