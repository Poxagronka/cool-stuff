"""Reading a request: the body under a ceiling, the origin, the caller's address.

It stands apart from `app` so that a router can use it without importing the
application that includes the router.
"""

import sqlite3
from collections.abc import AsyncIterator
from typing import Annotated
from urllib.parse import parse_qs

from fastapi import HTTPException, Request
from pydantic import AfterValidator

from . import accounts

# sqlite holds 64 bits, and a bigger id is no row at all. neither is zero
Id = Annotated[int, AfterValidator(lambda n: n if 0 < n < 2**63 else 0)]

# a name and a password fit in a fraction of this; anything larger is not a form
FORM_LIMIT = 8 * 1024
# the longest wish text with every letter escaped as \uXXXX still fits
JSON_LIMIT = 32 * 1024


async def capped(chunks: AsyncIterator[bytes], limit: int, what: str) -> AsyncIterator[bytes]:
    """The same chunks, cut off with a 413 once they add up to more than the limit.

    A body is never buffered whole first: some of these routes are open to
    anyone on the internet, and `await request.body()` on a chunked upload
    happily takes as much memory as the sender feels like sending.
    """
    size = 0
    async for chunk in chunks:
        size += len(chunk)
        if size > limit:
            raise HTTPException(status_code=413, detail=f"{what} too large.")
        yield chunk


async def read(request: Request, limit: int, what: str) -> bytes:
    return b"".join([chunk async for chunk in capped(request.stream(), limit, what)])


async def fields(request: Request) -> dict[str, list[str]]:
    """A urlencoded form, without pulling in python-multipart."""
    raw = await read(request, FORM_LIMIT, "The form is")
    return parse_qs(raw.decode("utf-8", "replace"))


async def json_body(request: Request) -> dict:
    # request.json() reads through request.stream(), so the ceiling goes there
    whole = request.stream
    request.stream = lambda: capped(whole(), JSON_LIMIT, "The request is")
    try:
        payload = await request.json()
    except (ValueError, RecursionError):
        return {}
    return payload if isinstance(payload, dict) else {}


def scheme(request: Request) -> str:
    """What the browser speaks, which behind the proxy is not what this process hears."""
    return request.headers.get("x-forwarded-proto") or request.url.scheme


def site_root(request: Request) -> str:
    """The public origin, so invite links are shareable rather than localhost."""
    host = request.headers.get("x-forwarded-host") or request.headers.get("host", "")
    return f"{scheme(request)}://{host}" if host else str(request.base_url).rstrip("/")


def address(request: Request) -> str:
    """Who to count against a rate limit."""
    return request.headers.get("fly-client-ip") or (
        request.client.host if request.client else "?")


def viewer(request: Request) -> sqlite3.Row | None:
    """Who is looking, on the pages past the door where nobody has asked yet."""
    return accounts.whoami(request.app.state.conn, request.cookies.get(accounts.COOKIE, ""))


def is_owner(who: sqlite3.Row | None, row: sqlite3.Row) -> bool:
    return who is not None and who["id"] == row["owner"]


def may_see(request: Request, row: sqlite3.Row) -> bool:
    """A public board or wishlist is for whoever has the link, a private one for its owner."""
    return bool(row["public"]) or is_owner(viewer(request), row)


def owned(request: Request, row: sqlite3.Row | None) -> sqlite3.Row:
    """The row if it is the viewer's, else a 404: the browser's id is not proof."""
    if row is None or not is_owner(request.state.account, row):
        raise HTTPException(status_code=404, detail="This page is not here.")
    return row
