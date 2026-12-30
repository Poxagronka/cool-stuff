"""Open a container link that is already stored as a link of its own.

`pipeline.widen` swaps a wishlist for its contents at the moment a message
turns into rows, which does nothing for the pages collected before it existed:
they sit in the database as one card named after a person. This walks back over
them — expand the page, store what was inside against the same message, and
process the new clusters as if they had arrived that way.

    python scripts/unpack.py 393
    python scripts/unpack.py 675 --tag wishlist --tag vesna
    python scripts/unpack.py --url https://x.notion.site/wishlist-… --tag sasha

`--tag` marks everything that came out of one page, which is the only thing the
categoriser cannot know: whose list it was on.
"""

import argparse
import asyncio
import json
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import yaml  # noqa: E402

from tglinks import canon, containers, db, pipeline, vault  # noqa: E402
from tglinks.config import DB_PATH, VAULT_PATH  # noqa: E402


def source_message(conn: sqlite3.Connection, cluster_id: int) -> dict | None:
    """The message the container arrived in, shaped the way store_link wants.

    Not private, whatever the message was. The triage gate stands between a
    link nobody asked for and the vault, and it reads the words around the
    link: a wishlist saved with "притащить из Осло" beside it looks like a
    private errand and every shop on the page is refused. Running this script
    is the owner saying he wants what is on that page, which is the decision
    the gate was there to ask about — so it is not asked twice.

    A gift is not a message: whatever is filed under it goes when it goes.
    """
    row = conn.execute(
        "SELECT l.chat_id, l.msg_id, l.first_seen_at"
        " FROM link l WHERE l.cluster_id = ? AND l.chat_id <> ? ORDER BY l.id LIMIT 1",
        (cluster_id, pipeline.SITE_CHAT),
    ).fetchone()
    if not row:
        return None
    return {
        "chat_id": row["chat_id"],
        "msg_id": row["msg_id"],
        "sent_at": row["first_seen_at"],
        "private": False,
    }


def add_tags(conn: sqlite3.Connection, root: Path, cluster_id: int, tags: list[str]) -> bool:
    """Put tags on an entry and on the note it wrote, keeping the order stable."""
    row = conn.execute(
        "SELECT tags, note_path FROM entry WHERE cluster_id = ?", (cluster_id,)
    ).fetchone()
    if not row:
        return False
    have = json.loads(row["tags"]) if row["tags"] else []
    merged = have + [t for t in tags if t not in have]
    if merged == have:
        return False
    conn.execute(
        "UPDATE entry SET tags = ? WHERE cluster_id = ?",
        (json.dumps(merged, ensure_ascii=False), cluster_id),
    )
    if not row["note_path"]:
        return True
    note = root / row["note_path"]
    if not note.exists():
        return True
    # the note is frontmatter then body, and only the tag list changes; the
    # body is handed back byte for byte rather than re-rendered from the row
    text = note.read_text(encoding="utf-8")
    parts = text.split("---\n", 2)
    if len(parts) < 3:
        return True
    front = yaml.safe_load(parts[1]) or {}
    front["tags"] = merged
    head = yaml.safe_dump(front, allow_unicode=True, sort_keys=False, width=1000).strip()
    note.write_text(f"---\n{head}\n---\n{parts[2]}", encoding="utf-8")
    return True


# a page handed to this script by name never came through telegram, so it is
# filed under a chat that does not exist. numbering it inside a real chat would
# put a synthetic id in the way of the saved-messages watermark
BY_HAND = pipeline.BY_HAND


def by_hand(conn: sqlite3.Connection, author: str) -> dict:
    """A message for what came through no chat, stored and ready for store_link."""
    seat, = conn.execute(
        "SELECT coalesce(max(msg_id), 0) + 1 FROM message WHERE chat_id = ?", (BY_HAND,)
    ).fetchone()
    msg = {
        "chat_id": BY_HAND, "msg_id": seat, "author": author, "private": False,
        "sent_at": datetime.now().isoformat(timespec="seconds"),
    }
    pipeline.store_message(conn, msg)
    return msg


def bring_in(conn: sqlite3.Connection, url: str, author: str) -> int:
    """Store a container the collector has never seen, and hand back its cluster.

    Everything below starts from a row, and a page pasted in by the owner has
    none. It is stored as public on purpose, for the same reason the unpacking
    itself is: asking for a page is the decision the triage gate exists to ask
    about, and it is not asked twice.
    """
    known = conn.execute(
        "SELECT cluster_id FROM link WHERE norm_key = ? AND cluster_id IS NOT NULL LIMIT 1",
        (canon.key(url),),
    ).fetchone()
    if known:
        return known["cluster_id"]
    return pipeline.store_link(conn, by_hand(conn, author), url)


def reopen(conn: sqlite3.Connection, url: str) -> int | None:
    """Put a link this script already stored back in the queue, unguarded."""
    row = conn.execute(
        "SELECT cluster_id FROM link WHERE norm_key = ? AND cluster_id IS NOT NULL LIMIT 1",
        (canon.key(url),),
    ).fetchone()
    if not row:
        return None
    conn.execute("UPDATE link SET private = 0 WHERE cluster_id = ?", (row["cluster_id"],))
    conn.execute("UPDATE entry SET status = 'new' WHERE cluster_id = ?", (row["cluster_id"],))
    return row["cluster_id"]


async def unpack(
    conn: sqlite3.Connection, root: Path, cluster_id: int, author: str
) -> list[int]:
    entry = conn.execute(
        "SELECT url, note_path FROM entry WHERE cluster_id = ?", (cluster_id,)
    ).fetchone()
    if not entry:
        print(f"cluster {cluster_id}: no such link", file=sys.stderr)
        return []

    inside = await containers.expand(entry["url"])
    if not inside:
        print(f"cluster {cluster_id}: {entry['url']} is not a container")
        return []
    # the page hands its own address back when some of it did not open
    whole = entry["url"] not in inside
    inside = [url for url in inside if url != entry["url"]]
    print(f"cluster {cluster_id}: {len(inside)} links inside"
          + ("" if whole else ", the rest did not open: its card stays, run this again later"))

    msg = source_message(conn, cluster_id) or by_hand(conn, author)
    touched: list[int] = []
    for url in inside:
        got = pipeline.store_link(conn, msg, url)
        if got is None:
            # already carried over by an earlier run of this script; reopen it
            # rather than leaving it at whatever the gate decided last time
            got = reopen(conn, url)
        if got is not None and got not in touched:
            touched.append(got)
    conn.commit()
    if whole:
        # the page itself stops being a card: what it was about is the links now
        pipeline.skipped(conn, cluster_id, entry["url"], "a container, unpacked")
        if entry["note_path"]:
            if vault.retire(root, entry["note_path"], entry["url"]):
                conn.execute("UPDATE entry SET note_path = NULL WHERE cluster_id = ?",
                             (cluster_id,))
                conn.commit()
            else:
                print(f"cluster {cluster_id}: {entry['note_path']} is not provably its note,"
                      " left alone")
    print(f"cluster {cluster_id}: {len(touched)} clusters to write")
    return touched


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("clusters", nargs="*", type=int, help="cluster ids to open")
    ap.add_argument("--url", action="append", default=[],
                    help="a container the collector has never seen")
    ap.add_argument("--by", default="Poxagronka", help="who the page belongs to")
    ap.add_argument("--tag", action="append", default=[],
                    help="tag every link that came out of the page")
    args = ap.parse_args()

    conn = db.connect(DB_PATH)
    root = Path(VAULT_PATH)
    vault.scaffold(root)

    starts = list(args.clusters) + [bring_in(conn, u, args.by) for u in args.url]
    conn.commit()

    touched: list[int] = []
    for cluster_id in starts:
        touched += await unpack(conn, root, cluster_id, args.by)

    # a cluster can fold into another on the way, and its links say which one
    links = {c: conn.execute("SELECT id FROM link WHERE cluster_id = ?", (c,)).fetchone()["id"]
             for c in touched}
    # one at a time: two clusters that turn out to be one page would otherwise
    # both write a note for it
    written: list[int] = []
    for cluster_id in touched:
        try:
            path = await pipeline.process_entry(conn, cluster_id, root)
        except Exception as exc:
            print(f"  cluster {cluster_id} failed: {exc}", file=sys.stderr, flush=True)
            continue
        written.append(cluster_id)
        print(f"  [{len(written)}/{len(touched)}] {path.name if path else 'skipped'}",
              flush=True)
    conn.commit()

    if args.tag:
        ended = {conn.execute("SELECT cluster_id FROM link WHERE id = ?", (links[c],))
                 .fetchone()["cluster_id"] for c in written}
        tagged = sum(add_tags(conn, root, c, args.tag) for c in ended)
        conn.commit()
        print(f"tagged {tagged} notes with {', '.join(args.tag)}")
    print(f"Done: {len(written)} of {len(touched)}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
