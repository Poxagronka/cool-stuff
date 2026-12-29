"""The cover a member puts on a board or a wishlist, and the rules for any upload.

A list without a row here has no cover of its own, and the page makes one out of
the pictures on it.
"""

import hashlib
import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS cover (
  kind   TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  mime   TEXT NOT NULL,
  data   BLOB NOT NULL,
  rev    TEXT NOT NULL,
  PRIMARY KEY (kind, ref_id)
);
"""

# where each kind lives past the door
HOME = {"board": "/b", "wishlist": "/w"}

PICTURE_MAX = 1024 * 1024
# the volume is one gigabyte and the vault lives on it too, so every upload of
# every member counts against one number
PICTURES_MAX = 200 * 1024 * 1024


def setup(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    conn.commit()


def mime_of(data: bytes) -> str:
    """What the bytes are, whatever the upload called itself. Empty: not a picture."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return ""


def rev_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


def room_for(conn: sqlite3.Connection, size: int) -> bool:
    held = conn.execute(
        "SELECT (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM wish_image)"
        " + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM cover)").fetchone()[0]
    return held + size <= PICTURES_MAX


def put(conn: sqlite3.Connection, kind: str, ref_id: int, mime: str, data: bytes) -> None:
    conn.execute("INSERT OR REPLACE INTO cover(kind, ref_id, mime, data, rev) VALUES(?,?,?,?,?)",
                 (kind, ref_id, mime, data, rev_of(data)))
    conn.commit()


def drop(conn: sqlite3.Connection, kind: str, ref_id: int) -> None:
    """No commit in here: deleting a board has to take its cover in one transaction.
    Sqlite gives the id away again, and the next board would wear the old cover."""
    conn.execute("DELETE FROM cover WHERE kind = ? AND ref_id = ?", (kind, ref_id))


def of(conn: sqlite3.Connection, kind: str, ref_id: int) -> str:
    row = conn.execute(
        "SELECT rev FROM cover WHERE kind = ? AND ref_id = ?", (kind, ref_id)).fetchone()
    return row["rev"] if row else ""


def path(conn: sqlite3.Connection, kind: str, row: sqlite3.Row) -> str:
    """The address of the cover of this board or wishlist, or empty without one."""
    rev = of(conn, kind, row["id"])
    return f"{HOME[kind]}/{row['token']}/cover?v={rev}" if rev else ""


def picture(conn: sqlite3.Connection, kind: str, ref_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT mime, data FROM cover WHERE kind = ? AND ref_id = ?",
                        (kind, ref_id)).fetchone()
