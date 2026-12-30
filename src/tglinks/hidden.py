"""Links the portal does not show, though the vault still keeps them.

Hiding is a decision about the site, not about the collection. The note stays
on disk exactly as it was written, so the collector goes on deduplicating
against the link and goes on appending whatever the chat says about it next —
a hidden thing mentioned again is still the same thing, and a second note for
it would be worse than the card nobody wanted to see.

That is why the hidden set lives here, in the database, keyed by the url a note
carries, rather than in the note's front matter: writing it into the vault would
put a portal decision into the collection and hand it to git.

The url of a note moves, though: a page read again may name another address, or
turn out to be the same page as another card. So the row also remembers a link
as it was posted, which never changes, and `follow` moves the row after it. The
pins of the boards are rows of the same kind and move the same way.
"""

import sqlite3
from datetime import datetime

from . import canon

SCHEMA = """
CREATE TABLE IF NOT EXISTS hidden_url (
  url       TEXT PRIMARY KEY,
  hidden_at TEXT NOT NULL,
  hidden_by INTEGER,
  -- one of the links behind the card, letter for letter as it was posted
  raw_url   TEXT
);
"""

# a url out of a note is a couple of hundred characters at worst, and the value
# arrives in a request body: whatever is longer than this is not one
URL_MAX = 2000


def setup(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    if "raw_url" not in {r["name"] for r in conn.execute("PRAGMA table_info(hidden_url)")}:
        conn.execute("ALTER TABLE hidden_url ADD COLUMN raw_url TEXT")
    conn.commit()


def clean_url(raw: str) -> str:
    """The url as it will be stored, or empty when it cannot be one."""
    url = " ".join(str(raw or "").split())
    return url if 0 < len(url) <= URL_MAX else ""


def hide(conn: sqlite3.Connection, url: str, account_id: int | None = None) -> bool:
    """Take this url off the site. False when there was nothing to take off.

    Hiding the same url twice is not an error — two tabs open on the same grid
    is the ordinary way it happens — so the second one keeps the first stamp.
    """
    clean = clean_url(url)
    if not canon.key(clean):
        return False
    conn.execute(
        "INSERT OR IGNORE INTO hidden_url(url, hidden_at, hidden_by) VALUES(?,?,?)",
        (clean, datetime.now().isoformat(timespec="seconds"), account_id),
    )
    conn.commit()
    return True


def unhide(conn: sqlite3.Connection, url: str) -> bool:
    clean = clean_url(url)
    if not clean:
        return False
    conn.execute("DELETE FROM hidden_url WHERE url = ?", (clean,))
    conn.commit()
    return True


def follow(conn: sqlite3.Connection, table: str) -> None:
    """Bring every row of `hidden_url` or `pin` to the url its card has now.

    The remembered link leads. Without one, or when that link is gone, the card
    is looked up by its url, and then by the link that url itself would be.
    Two cards that became one become one row.
    """
    # the pins are many and this runs on every publish, so only the rows whose
    # card is not where they say it is are looked up one by one
    moved = conn.execute(
        f"SELECT rowid, url, raw_url FROM {table} WHERE raw_url IS NULL OR (raw_url, url) NOT IN"
        " (SELECT l.raw_url, e.url FROM link l JOIN entry e ON e.cluster_id = l.cluster_id)"
    ).fetchall()
    for row in moved:
        now = conn.execute(
            "SELECT l.raw_url, e.url FROM link l JOIN entry e ON e.cluster_id = l.cluster_id"
            " WHERE l.raw_url = :raw OR e.url = :url OR l.norm_key = :key"
            " ORDER BY l.raw_url IS :raw DESC, e.url = :url DESC, l.id LIMIT 1",
            {"raw": row["raw_url"], "url": row["url"], "key": canon.key(row["url"])},
        ).fetchone()
        if now and tuple(now) != (row["raw_url"], row["url"]):
            conn.execute(f"UPDATE OR REPLACE {table} SET raw_url = ?, url = ? WHERE rowid = ?",
                         (now["raw_url"], now["url"], row["rowid"]))
            conn.commit()


def all_urls(conn: sqlite3.Connection) -> set[str]:
    """Every hidden url at once, as of now: the index holds on to it until the next load."""
    for table in ("hidden_url", "pin"):
        follow(conn, table)
    return {r["url"] for r in conn.execute("SELECT url FROM hidden_url")}


def rows(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """Newest first, which is the order the profile page lists them in."""
    return conn.execute(
        "SELECT * FROM hidden_url ORDER BY hidden_at DESC, url"
    ).fetchall()
