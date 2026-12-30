"""Boards: what each member keeps for themselves out of the vault.

A board is a decision about the site, the same as hiding, so it lives in the
database keyed by the url a note carries and the notes on disk never learn of
it. A board belongs to one account and every change to it names that
account inside the sql itself: the id in a request is whatever the browser
sent, and the owner check is what makes it someone's board.
"""

import secrets
import sqlite3
from datetime import datetime

from . import covers
from .hidden import clean_url

SCHEMA = """
CREATE TABLE IF NOT EXISTS board (
  id         INTEGER PRIMARY KEY,
  owner      INTEGER NOT NULL,
  name       TEXT NOT NULL,
  public     INTEGER NOT NULL DEFAULT 0,
  token      TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_board_name ON board(owner, name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS pin (
  board_id  INTEGER NOT NULL,
  url       TEXT NOT NULL,
  pinned_at TEXT NOT NULL,
  -- one of the links behind the card: its url can move, see hidden.follow
  raw_url   TEXT,
  PRIMARY KEY (board_id, url)
);
"""

NAME_MAX = 60
BOARDS_MAX = 200
PINS_MAX = 1000


def setup(conn: sqlite3.Connection) -> None:
    covers.setup(conn)
    conn.executescript(SCHEMA)
    if "raw_url" not in {r["name"] for r in conn.execute("PRAGMA table_info(pin)")}:
        conn.execute("ALTER TABLE pin ADD COLUMN raw_url TEXT")
    conn.commit()


def _now() -> str:
    # microseconds, so two things done inside one second still sort newest first
    return datetime.now().isoformat(timespec="microseconds")


def clean_name(raw: str) -> str:
    name = " ".join(str(raw or "").split())
    return name if 0 < len(name) <= NAME_MAX else ""


def create(conn: sqlite3.Connection, owner: int, name: str,
           public: bool = False) -> sqlite3.Row | None:
    """A new board, or None for a bad name, a name already taken, or too many."""
    clean = clean_name(name)
    if not clean:
        return None
    held = conn.execute("SELECT COUNT(*) FROM board WHERE owner = ?", (owner,)).fetchone()[0]
    if held >= BOARDS_MAX:
        return None
    try:
        cur = conn.execute(
            "INSERT INTO board(owner, name, public, token, created_at) VALUES(?,?,?,?,?)",
            (owner, clean, int(public), secrets.token_urlsafe(16), _now()),
        )
    except sqlite3.IntegrityError:
        # the unique index is NOCASE, so "Shoes" and "shoes" are one board
        return None
    conn.commit()
    return board_by_id(conn, cur.lastrowid)


def set_public(conn: sqlite3.Connection, owner: int, board_id: int, on: bool) -> bool:
    """Open or close the shared link. Opening it again mints a new token: making
    the board private is how a leaked link is revoked, and it must stay dead."""
    if on:
        done = conn.execute(
            "UPDATE board SET public = 1, token = ? WHERE id = ? AND owner = ? AND public = 0",
            (secrets.token_urlsafe(16), board_id, owner),
        ).rowcount
    else:
        done = conn.execute(
            "UPDATE board SET public = 0 WHERE id = ? AND owner = ?", (board_id, owner)
        ).rowcount
    conn.commit()
    return bool(done)


def rename(conn: sqlite3.Connection, owner: int, board_id: int, name: str) -> bool:
    """False for a bad name, a name another of the owner's boards holds, or not yours."""
    clean = clean_name(name)
    if not clean:
        return False
    try:
        done = conn.execute(
            "UPDATE board SET name = ? WHERE id = ? AND owner = ?", (clean, board_id, owner)
        ).rowcount
    except sqlite3.IntegrityError:
        return False
    conn.commit()
    return bool(done)


def delete(conn: sqlite3.Connection, owner: int, board_id: int) -> bool:
    """The board and its pins together, or nothing at all when it is not yours."""
    with conn:
        gone = conn.execute(
            "DELETE FROM board WHERE id = ? AND owner = ?", (board_id, owner)
        ).rowcount
        if gone:
            conn.execute("DELETE FROM pin WHERE board_id = ?", (board_id,))
            covers.drop(conn, "board", board_id)
    return bool(gone)


def _owned(conn: sqlite3.Connection, owner: int, board_id: int) -> bool:
    return conn.execute(
        "SELECT 1 FROM board WHERE id = ? AND owner = ?", (board_id, owner)
    ).fetchone() is not None


def toggle_pin(conn: sqlite3.Connection, owner: int, board_id: int, url: str) -> bool | None:
    """Put the url on the board or take it off. None when the board is not yours,
    or when it is full and the url is not already on it."""
    if not _owned(conn, owner, board_id):
        return None
    if conn.execute(
        "DELETE FROM pin WHERE board_id = ? AND url = ?", (board_id, url)
    ).rowcount:
        conn.commit()
        return False
    held = conn.execute("SELECT COUNT(*) FROM pin WHERE board_id = ?", (board_id,)).fetchone()[0]
    if held >= PINS_MAX:
        return None
    # or ignore: two tabs pinning the same card at once is not an error
    conn.execute(
        "INSERT OR IGNORE INTO pin(board_id, url, pinned_at, raw_url) VALUES(?,?,?,"
        " (SELECT l.raw_url FROM link l JOIN entry e ON e.cluster_id = l.cluster_id"
        "  WHERE e.url = ? ORDER BY l.id LIMIT 1))",
        (board_id, url, _now(), url),
    )
    conn.commit()
    return True


def unpin(conn: sqlite3.Connection, owner: int, board_id: int, url: str) -> bool:
    if not _owned(conn, owner, board_id):
        return False
    gone = conn.execute(
        "DELETE FROM pin WHERE board_id = ? AND url = ?", (board_id, clean_url(url))
    ).rowcount
    conn.commit()
    return bool(gone)


def boards_of(conn: sqlite3.Connection, owner: int, only_public: bool) -> list[sqlite3.Row]:
    """Each board with its pin count, newest board first.

    The cover is not picked here: the newest pin may be a hidden card, and only
    the index knows which urls are still visible, so the page reads `pins()`.
    """
    return conn.execute(
        "SELECT b.*, COUNT(p.url) AS count FROM board b"
        " LEFT JOIN pin p ON p.board_id = b.id"
        " WHERE b.owner = ?" + (" AND b.public = 1" if only_public else "") +
        " GROUP BY b.id ORDER BY b.created_at DESC, b.id DESC",
        (owner,),
    ).fetchall()


def board_by_id(conn: sqlite3.Connection, board_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM board WHERE id = ?", (board_id,)).fetchone()


def board_by_token(conn: sqlite3.Connection, token: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM board WHERE token = ?", (token,)).fetchone()


def pins(conn: sqlite3.Connection, board_id: int) -> list[str]:
    rows = conn.execute(
        "SELECT url FROM pin WHERE board_id = ? ORDER BY pinned_at DESC", (board_id,)
    )
    return [r["url"] for r in rows]


def holding(conn: sqlite3.Connection, owner: int, url: str) -> set[int]:
    """Which of this owner's boards already carry the url."""
    rows = conn.execute(
        "SELECT p.board_id FROM pin p JOIN board b ON b.id = p.board_id"
        " WHERE b.owner = ? AND p.url = ?",
        (owner, url),
    )
    return {r["board_id"] for r in rows}
