"""Wishlists: things a member would like, and who has quietly taken one on.

The link of a wish goes to the vault like any other unless the member keeps it
out (`wishfetch` does that). The list, its name and its owner stay here. Every
change by the owner names the owner inside the sql itself, the same as a board:
the id in a request is whatever the browser sent.

A reservation says that somebody took the gift and never who. All that is kept
is the hash of a random cookie, so the same browser can change its mind.
"""

import hashlib
import json
import secrets
import sqlite3
import unicodedata
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from . import canon, covers, db, triage
from .boards import _now, clean_name
from .categorize import listed
from .hidden import clean_url
from .pipeline import SITE_CHAT

# autoincrement, not a plain key: sqlite hands the id of a deleted row to the
# next one, and a page still being read for the old wish would land on the new
SCHEMA = """
CREATE TABLE IF NOT EXISTS wishlist (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner      INTEGER NOT NULL,
  name       TEXT NOT NULL,
  public     INTEGER NOT NULL DEFAULT 0,
  token      TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_wishlist_name ON wishlist(owner, name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS wish (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id     INTEGER NOT NULL,
  url         TEXT NOT NULL,
  domain      TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  price       TEXT NOT NULL DEFAULT '',
  tags        TEXT NOT NULL DEFAULT '[]',
  status      TEXT NOT NULL DEFAULT 'loading',
  guest_hash  TEXT NOT NULL DEFAULT '',
  added_at    TEXT NOT NULL,
  -- 0 in the vault, 1 kept out of it, 2 on its way back in
  kept_out    INTEGER NOT NULL DEFAULT 0,
  -- the site did not let us in: from this moment on the next look asks again
  retry_at    TEXT NOT NULL DEFAULT '',
  UNIQUE (list_id, url)
);
-- wishes that are gone and whose hidden note may still be there
CREATE TABLE IF NOT EXISTS wish_leaving (wish_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS wish_image (
  wish_id INTEGER PRIMARY KEY,
  mime    TEXT NOT NULL,
  data    BLOB NOT NULL,
  rev     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_link_cluster ON link(cluster_id);
"""

# what the owner sets behind a wishlist, and this is the only list of it. the coast is
# also the name of its folder in static/wish/scenes. beside it go the fog, a whole
# number from 0 to 100, and `auto`: static/wish/cycle.js changes the light, the
# weather and the fog by itself, and the ones kept here wait for the owner's return.
# `hand` is what the pointer moves, and it is the owner's in either case
SCENE = {
    "coast": ("Coast", {"cove": "Cove", "headland": "Headland"}),
    "light": ("Time of day", {
        "dawn": "Dawn", "day": "Sunny day", "overcast": "Overcast", "sunset": "Sunset",
        "night": "Night", "moon": "Moonlit night"}),
    "weather": ("Weather", {
        "calm": "Calm", "windy": "Windy", "rain": "Rain", "storm": "Storm", "snow": "Snow"}),
    "hand": ("Pointer", {"all": "Moves land and fog", "fog": "Moves fog only"}),
}
BACKDROP = {"coast": "cove", "auto": True, "light": "overcast", "weather": "storm", "fog": 40,
            "hand": "all"}

# added after the first wishlists existed. a new database gets it here as well
LATER = [("wishlist", "backdrop", f"TEXT NOT NULL DEFAULT '{json.dumps(BACKDROP)}'")]

LISTS_MAX = 50
WISHES_MAX = 200
LIMITS = {"title": 200, "description": 1000, "price": 40}
TAGS_MAX = 8
TAG_MAX = 40

# the picture a card shows: the uploaded one when there is one, else the page's
SHOWN = ("CASE WHEN i.rev IS NULL THEN w.image"
         " ELSE '/w/' || l.token || '/img/' || w.id || '?v=' || i.rev END")
JOINED = ("FROM wish w JOIN wishlist l ON l.id = w.list_id"
          " LEFT JOIN wish_image i ON i.wish_id = w.id")
# the wish's own row among the links, and whether the note is there because of
# that row alone. a note the chat gave as well is not the member's to hide
LINKED = f"SELECT 1 FROM link k WHERE k.chat_id = {SITE_CHAT} AND k.msg_id = w.id"
ALONE = (" AND EXISTS (SELECT 1 FROM entry e WHERE e.cluster_id = k.cluster_id"
         " AND e.note_path <> '') AND NOT EXISTS (SELECT 1 FROM link o"
         " WHERE o.cluster_id = k.cluster_id AND o.id <> k.id AND o.private = 0)")
WISH = (f"SELECT w.*, {SHOWN} AS shown, EXISTS ({LINKED}) AS linked,"
        f" EXISTS ({LINKED}{ALONE}) AS alone {JOINED}")
OWNED = "list_id = (SELECT id FROM wishlist WHERE id = ? AND owner = ?)"


def setup(conn: sqlite3.Connection) -> None:
    covers.setup(conn)
    conn.executescript(SCHEMA)
    db.add_columns(conn, LATER)
    if "retry_at" not in {r["name"] for r in conn.execute("PRAGMA table_info(wish)")}:
        conn.execute("ALTER TABLE wish ADD COLUMN retry_at TEXT NOT NULL DEFAULT ''")
        # the gifts a refusal left empty before anybody took note of refusals
        conn.execute("UPDATE wish SET retry_at = added_at WHERE status = 'ready'"
                     " AND title = domain AND image = '' AND price = ''")
    conn.commit()


# ------------------------------------------------------------- what comes in


def plain(raw) -> str:
    """One line of text without control characters or lone surrogates.

    Json can spell half of a surrogate pair, and sqlite cannot store one.
    """
    text = str("" if raw is None else raw)
    kind = unicodedata.category
    return " ".join("".join(
        " " if kind(ch) == "Cc" else ch for ch in text if kind(ch) != "Cs").split())


def web_url(raw) -> str:
    """An http(s) url with a real hostname, or empty."""
    url = plain(raw)
    if not url or " " in url:
        return ""
    url = clean_url(canon.add_scheme(url))
    if not canon.key(url):
        return ""
    parts = urlsplit(url)
    if parts.scheme.lower() not in ("http", "https") or "." not in (parts.hostname or ""):
        return ""
    return url


def clean_tags(raw) -> list[str]:
    tags = (plain(tag).lstrip("#").lower()[:TAG_MAX].strip() for tag in listed(raw))
    return list(dict.fromkeys(tag for tag in tags if tag))[:TAGS_MAX]


def cleaned(values: dict) -> dict[str, str]:
    """The known fields out of a request or a fetch, as the columns hold them."""
    out = {key: plain(values[key])[:limit] for key, limit in LIMITS.items() if key in values}
    if "image" in values:
        out["image"] = web_url(values["image"])
    if "tags" in values:
        out["tags"] = json.dumps(clean_tags(values["tags"]), ensure_ascii=False)
    return out


def hash_guest(cookie: str) -> str:
    return hashlib.sha256(cookie.encode()).hexdigest() if cookie else ""


# ----------------------------------------------------------------- the lists


def create(conn: sqlite3.Connection, owner: int, name: str) -> sqlite3.Row | None:
    """A new private list, or None for a bad name, a taken one, or too many."""
    clean = clean_name(plain(name))
    held = conn.execute("SELECT COUNT(*) FROM wishlist WHERE owner = ?", (owner,)).fetchone()[0]
    if not clean or held >= LISTS_MAX:
        return None
    try:
        cur = conn.execute(
            "INSERT INTO wishlist(owner, name, token, created_at) VALUES(?,?,?,?)",
            (owner, clean, secrets.token_urlsafe(16), _now()),
        )
    except sqlite3.IntegrityError:
        # the refused statement has opened a transaction, and it would lock the
        # scripts on the machine out of the database until the next change
        conn.commit()
        return None
    conn.commit()
    return list_by_id(conn, cur.lastrowid)


def rename(conn: sqlite3.Connection, owner: int, list_id: int, name: str) -> bool:
    clean = clean_name(plain(name))
    if not clean:
        return False
    try:
        done = conn.execute(
            "UPDATE wishlist SET name = ? WHERE id = ? AND owner = ?", (clean, list_id, owner)
        ).rowcount
    except sqlite3.IntegrityError:
        conn.commit()
        return False
    conn.commit()
    return bool(done)


def set_public(conn: sqlite3.Connection, owner: int, list_id: int, on: bool) -> bool:
    """Open or close the list. Unlike a board the link survives: it has already
    been sent to the people the list is for."""
    done = conn.execute(
        "UPDATE wishlist SET public = ? WHERE id = ? AND owner = ?", (int(on), list_id, owner)
    ).rowcount
    conn.commit()
    return bool(done)


def clean_backdrop(raw: dict) -> dict | None:
    """All the settings out of a request, or None when one is missing or unknown.

    Only `hand` may be missing: older rows and pages that were open before it do not have it.
    """
    raw = {"hand": BACKDROP["hand"]} | raw
    fog = raw.get("fog")
    # a bool is an int too, and `list` because a json value may have no hash
    if type(raw.get("auto")) is not bool or type(fog) is not int or not 0 <= fog <= 100 or any(
            raw.get(name) not in list(options) for name, (_, options) in SCENE.items()):
        return None
    return {name: raw[name] for name in BACKDROP}


def backdrop_of(row: sqlite3.Row) -> dict:
    """The settings of a list. Ones saved before there was `auto` were the owner's own.

    What is broken or no longer known gives way to the default: the page must open.
    """
    try:
        saved = json.loads(row["backdrop"])
    except ValueError:
        return BACKDROP
    known = clean_backdrop({"auto": False} | saved) if isinstance(saved, dict) else None
    return known or BACKDROP


def set_backdrop(conn: sqlite3.Connection, owner: int, list_id: int, look: dict) -> bool:
    done = conn.execute("UPDATE wishlist SET backdrop = ? WHERE id = ? AND owner = ?",
                        (json.dumps(look), list_id, owner)).rowcount
    conn.commit()
    return bool(done)


def delete(conn: sqlite3.Connection, owner: int, list_id: int) -> bool:
    """The list, its wishes and their pictures together, or nothing at all."""
    with conn:
        gone = conn.execute(
            "DELETE FROM wishlist WHERE id = ? AND owner = ?", (list_id, owner)
        ).rowcount
        if gone:
            conn.execute("INSERT OR IGNORE INTO wish_leaving"
                         " SELECT id FROM wish WHERE list_id = ? AND kept_out = 1", (list_id,))
            conn.execute("DELETE FROM wish_image WHERE wish_id IN"
                         " (SELECT id FROM wish WHERE list_id = ?)", (list_id,))
            conn.execute("DELETE FROM wish WHERE list_id = ?", (list_id,))
            covers.drop(conn, "wishlist", list_id)
    return bool(gone)


def list_by_id(conn: sqlite3.Connection, list_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM wishlist WHERE id = ?", (list_id,)).fetchone()


def list_by_token(conn: sqlite3.Connection, token: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM wishlist WHERE token = ?", (token,)).fetchone()


def lists_of(conn: sqlite3.Connection, owner: int, only_public: bool) -> list[sqlite3.Row]:
    """Each list with its counts, newest list first."""
    return conn.execute(
        "SELECT l.*,"
        " (SELECT COUNT(*) FROM wish w WHERE w.list_id = l.id) AS count,"
        " (SELECT COUNT(*) FROM wish w WHERE w.list_id = l.id AND w.guest_hash <> '')"
        "   AS reserved"
        " FROM wishlist l WHERE l.owner = ?" + (" AND l.public = 1" if only_public else "") +
        " ORDER BY l.id DESC",
        (owner,),
    ).fetchall()


def holding(conn: sqlite3.Connection, owner: int, url: str) -> set[int]:
    """Which of this owner's lists already carry the product, the way `add` sees it."""
    if not (url := web_url(url)):
        return set()
    key = canon.key(url)
    rows = conn.execute(
        "SELECT w.list_id, w.url FROM wish w JOIN wishlist l ON l.id = w.list_id"
        " WHERE l.owner = ?", (owner,))
    return {r["list_id"] for r in rows if canon.key(r["url"]) == key}


# ---------------------------------------------------------------- the wishes


def wishes_of(conn: sqlite3.Connection, list_id: int) -> list[sqlite3.Row]:
    return conn.execute(
        f"{WISH} WHERE w.list_id = ? ORDER BY w.id DESC", (list_id,)).fetchall()


def wish_by_id(conn: sqlite3.Connection, wish_id: int) -> sqlite3.Row | None:
    return conn.execute(f"{WISH} WHERE w.id = ?", (wish_id,)).fetchone()


def in_vault(row: sqlite3.Row) -> bool | None:
    """Whether the vault has this gift, or None when that is not the member's to say."""
    if row["status"] == "loading":
        return None
    if row["kept_out"] == 1:
        return False
    return True if row["kept_out"] == 2 or row["alone"] else None


def choose_vault(conn: sqlite3.Connection, row: sqlite3.Row, on: bool) -> None:
    """Write down what the member asked for. The note itself follows in the background."""
    now = in_vault(row)
    if now is None or now == on:
        return
    # a wait left from an earlier refusal can be as long as the gift is old
    conn.execute("UPDATE wish SET kept_out = ?, retry_at = CASE WHEN ? AND retry_at <> ''"
                 " THEN ? ELSE retry_at END WHERE id = ?", (2 if on else 1, on, _now(), row["id"]))
    conn.commit()


def brought_back(conn: sqlite3.Connection, wish_id: int, done: bool) -> None:
    """The way back is over. The member may have changed their mind on the way."""
    conn.execute("UPDATE wish SET kept_out = ? WHERE id = ? AND kept_out = 2",
                 (int(not done), wish_id))
    conn.commit()


def public(row: sqlite3.Row, guest: str = "", mine: bool = False) -> dict:
    """The wish as a browser may see it: whether it is taken, never by whom.

    `image` is the address the owner edits, `shot` is the same picture at card size.

    Only the owner of the list hears about the vault. It would tell a stranger
    what the collection holds.
    """
    out = {
        "id": row["id"], "url": row["url"], "domain": row["domain"], "title": row["title"],
        "description": row["description"], "image": row["shown"], "shot": canon.fitted(row["shown"]),
        "price": row["price"],
        "tags": json.loads(row["tags"]), "status": row["status"],
        "reserved": bool(row["guest_hash"]),
        "mine": bool(guest) and row["guest_hash"] == guest,
    }
    return {**out, "vault": in_vault(row)} if mine else out


def too_private(url: str) -> bool:
    """A bank or an adult host, behind a redirect wrapper too. Never for the vault."""
    return triage.obviously_private(url) or triage.obviously_private(canon.normalise(url))


def add(conn: sqlite3.Connection, owner: int, list_id: int, url: str,
        known: dict | None = None) -> sqlite3.Row | str:
    """The new wish, or a sentence saying why there is none.

    With `known` the wish is complete at once, without it the page is still to be
    read. A card without a price is there at once and `loading`, and its `retry_at`
    is the mark that the price is all it still needs. The url has been through `web_url` already.
    """
    row = list_by_id(conn, list_id)
    if row is None or row["owner"] != owner:
        return "There is no such wishlist."
    held = [r["url"] for r in conn.execute("SELECT url FROM wish WHERE list_id = ?", (list_id,))]
    if len(held) >= WISHES_MAX:
        return f"This wishlist is full: {WISHES_MAX} wishes."
    # the same product with other tracking words behind it is the same wish
    if canon.key(url) in {canon.key(one) for one in held}:
        return "That link is already on this wishlist."
    values = {
        "list_id": list_id, "url": url, "added_at": _now(),
        "domain": (urlsplit(url).hostname or "").removeprefix("www."),
        "status": "ready" if known and known.get("price") else "loading",
        "retry_at": "" if known is None or known.get("price") else _now(),
        "kept_out": int(known is None and too_private(url)), **cleaned(known or {}),
    }
    cur = conn.execute(
        f"INSERT INTO wish({', '.join(values)}) VALUES({', '.join('?' * len(values))})",
        tuple(values.values()),
    )
    conn.commit()
    return wish_by_id(conn, cur.lastrowid)


def edit(conn: sqlite3.Connection, owner: int, list_id: int, wish_id: int, changes: dict) -> bool:
    """The owner's own words over whatever the page said. False when not theirs."""
    values = cleaned(changes)
    if changes.get("clear_reservation") is True:
        values["guest_hash"] = ""
    # the id is set to itself so that an empty change still answers whose it is
    sets = ", ".join(["id = id", *(f"{column} = ?" for column in values)])
    with conn:
        done = conn.execute(f"UPDATE wish SET {sets} WHERE id = ? AND {OWNED}",
                            (*values.values(), wish_id, list_id, owner)).rowcount
        if done and "image" in values:
            conn.execute("DELETE FROM wish_image WHERE wish_id = ?", (wish_id,))
    return bool(done)


def remove(conn: sqlite3.Connection, owner: int, list_id: int, wish_id: int) -> bool:
    with conn:
        conn.execute("INSERT OR IGNORE INTO wish_leaving SELECT id FROM wish"
                     f" WHERE id = ? AND kept_out = 1 AND {OWNED}", (wish_id, list_id, owner))
        gone = conn.execute(
            f"DELETE FROM wish WHERE id = ? AND {OWNED}", (wish_id, list_id, owner)).rowcount
        if gone:
            conn.execute("DELETE FROM wish_image WHERE wish_id = ?", (wish_id,))
    return bool(gone)


def leaving(conn: sqlite3.Connection) -> list[int]:
    """The removed wishes whose hidden note is still to be taken away."""
    return [r["wish_id"] for r in conn.execute("SELECT wish_id FROM wish_leaving")]


def left(conn: sqlite3.Connection, wish_id: int) -> None:
    conn.execute("DELETE FROM wish_leaving WHERE wish_id = ?", (wish_id,))
    conn.commit()


def finish(conn: sqlite3.Connection, wish_id: int, found: dict, again: bool = False) -> None:
    """What the page gave, into the fields nobody has filled in meanwhile.

    With `again` the page is worth another reading. The wait for it is as long
    as the gift is old, so it doubles each time and a shop is never pestered.
    A gift on its way back into the vault waits a day at most: it can be a year
    old, and the member has asked for it today.
    """
    row = conn.execute("SELECT added_at, kept_out FROM wish WHERE id = ?", (wish_id,)).fetchone()
    if row is None:
        return
    now, retry_at = datetime.now(), ""
    if again:
        age = now - datetime.fromisoformat(row["added_at"])
        if row["kept_out"] == 2:
            age = min(age, timedelta(days=1))
        retry_at = (now + max(age, timedelta(minutes=10))).isoformat(timespec="microseconds")
    new = {"title": "", "description": "", "image": "", "price": "", "tags": "[]",
           **cleaned(found), "retry_at": retry_at}
    conn.execute(
        "UPDATE wish SET status = 'ready', retry_at = :retry_at,"
        " title = COALESCE(NULLIF(NULLIF(title, ''), domain), NULLIF(:title, ''), domain),"
        " description = COALESCE(NULLIF(description, ''), :description),"
        " image = COALESCE(NULLIF(image, ''), :image),"
        " price = COALESCE(NULLIF(price, ''), :price),"
        " tags = COALESCE(NULLIF(tags, '[]'), :tags)"
        " WHERE id = :id AND (status = 'loading' OR retry_at <> '' OR :again AND kept_out = 2)",
        {**new, "id": wish_id, "again": again},
    )
    conn.commit()


# ---------------------------------------------------------- the reservations


def reserve(conn: sqlite3.Connection, list_id: int, wish_id: int, guest: str) -> bool:
    """Take the gift if it is still free. One statement, so two cannot both win."""
    done = conn.execute(
        "UPDATE wish SET guest_hash = ? WHERE id = ? AND list_id = ? AND guest_hash = ''",
        (guest, wish_id, list_id),
    ).rowcount
    conn.commit()
    return bool(done)


def release(conn: sqlite3.Connection, list_id: int, wish_id: int, guest: str) -> bool:
    if not guest:
        return False
    done = conn.execute(
        "UPDATE wish SET guest_hash = '' WHERE id = ? AND list_id = ? AND guest_hash = ?",
        (wish_id, list_id, guest),
    ).rowcount
    conn.commit()
    return bool(done)
