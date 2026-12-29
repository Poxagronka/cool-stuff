"""The pictures of a wishlist: the ones uploaded for its wishes, and its cover."""

import sqlite3

from . import covers, wishes


def put_picture(conn: sqlite3.Connection, owner: int, list_id: int, wish_id: int,
                mime: str, data: bytes) -> bool:
    done = conn.execute(
        "INSERT OR REPLACE INTO wish_image(wish_id, mime, data, rev)"
        f" SELECT id, ?, ?, ? FROM wish WHERE id = ? AND {wishes.OWNED}",
        (mime, data, covers.rev_of(data), wish_id, list_id, owner),
    ).rowcount
    conn.commit()
    return bool(done)


def picture(conn: sqlite3.Connection, list_id: int, wish_id: int) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT i.mime, i.data FROM wish_image i JOIN wish w ON w.id = i.wish_id"
        " WHERE w.id = ? AND w.list_id = ?", (wish_id, list_id)).fetchone()


def shelf(conn: sqlite3.Connection, owner: int, only_public: bool) -> list[dict]:
    """The lists for the owner's page, each with `covers`: its own cover alone, or
    up to four pictures off the list in page order."""
    out = []
    for row in wishes.lists_of(conn, owner, only_public):
        custom = covers.path(conn, "wishlist", row)
        shown = [r["shown"] for r in conn.execute(
            f"SELECT {wishes.SHOWN} AS shown {wishes.JOINED}"
            " WHERE w.list_id = ? AND shown <> '' ORDER BY w.id DESC LIMIT 4", (row["id"],))]
        out.append({**row, "covers": [custom] if custom else shown})
    return out
