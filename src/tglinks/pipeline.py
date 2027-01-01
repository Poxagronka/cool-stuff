"""Ties the stages together: dedup, enrich, categorise, write a note."""

import asyncio
import json
import logging
import os
import re
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

from . import canon, categorize, containers, enrich, llm, pagetext, pictures, prices, triage, vault

log = logging.getLogger("tglinks")

CONTEXT_WINDOW = timedelta(minutes=5)
# how far the walk goes on either side of a link before it gives up on its own
NEIGHBOURS = 15
HAS_URL = re.compile(r"(https?://|www\.)\S+", re.I)

# the gate on privately saved links. three free providers in turn, because no
# verdict means no note
TRIAGE_CHAIN = os.getenv(
    "TRIAGE_CHAIN",
    "gemini/gemini-3.5-flash-lite,groq/openai/gpt-oss-120b,"
    "groq/qwen/qwen3.8-27b",
)


# two chats that do not exist, for the links that came through no chat. telegram's
# ids are never zero and never this large. a gift is filed under the id of its wish.
# the two stay apart: both count from one, and when they shared a chat the first
# gift of the site took over the first list that scripts/unpack.py had filed
BY_HAND = 0
SITE_CHAT = 1 << 62


# seconds. a shop that answers at all takes one or two
PRICE_PATIENCE = 10


class Refused(Exception):
    """The site turned us away for now, and a gift has nothing else to say."""


async def widen(found: list[str]) -> list[str]:
    """Swap a container page for the links inside it, before anything is stored.

    Somebody posting a wishlist is posting everything on it, not the page. If
    the page were stored as itself, the shops inside would never reach the
    vault and never dedup against the ones already there — and the note would
    be about a person rather than a thing. So the substitution happens here,
    at the one point where a message's urls turn into rows, and everything
    downstream sees ordinary links it has never heard of.
    """
    out: list[str] = []
    seen: set[str] = set()
    for url in found:
        inside = await containers.expand(url)
        for one in inside or [url]:
            if one not in seen:
                seen.add(one)
                out.append(one)
    return out


def store_message(conn: sqlite3.Connection, msg: dict) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO message"
        "(chat_id, msg_id, sent_at, author, text, reply_to, preview_json, private)"
        " VALUES(?,?,?,?,?,?,?,?)",
        (
            msg["chat_id"],
            msg["msg_id"],
            msg["sent_at"],
            msg.get("author"),
            msg.get("text"),
            msg.get("reply_to"),
            json.dumps(msg.get("preview"), ensure_ascii=False) if msg.get("preview") else None,
            1 if msg.get("private") else 0,
        ),
    )


def store_link(conn: sqlite3.Connection, msg: dict, raw_url: str) -> int | None:
    """Insert a link and attach it to a cluster.

    Returns the cluster that now needs a note written, or None when nothing
    changed. A link that is already known is not ignored: someone bringing the
    same thing up again usually says something new about it, and that belongs
    on the existing note rather than in a second one.
    """
    norm = canon.key(raw_url)
    if not norm:
        log.warning("not an address, left out: %r", raw_url)
        return None
    row = conn.execute(
        "SELECT cluster_id FROM link WHERE norm_key = ? AND cluster_id IS NOT NULL LIMIT 1",
        (norm,),
    ).fetchone()

    cur = conn.execute(
        "INSERT OR IGNORE INTO link"
        "(raw_url, norm_key, chat_id, msg_id, first_seen_at, cluster_id, private)"
        " VALUES(?,?,?,?,?,?,?)",
        (raw_url, norm, msg["chat_id"], msg["msg_id"], msg["sent_at"],
         row["cluster_id"] if row else None, 1 if msg.get("private") else 0),
    )
    if cur.rowcount == 0:
        return None   # this exact url in this exact message, seen before
    link_id = cur.lastrowid

    if row:
        # a second sighting of a known thing: the note is rewritten so the new
        # remarks join the old ones instead of starting a duplicate. a refusal
        # by the gate normally stands, but the gate only ever guarded what
        # nobody else had seen — once the group posts the same link there is
        # nothing left to guard, so a public sighting reopens it
        if msg.get("private"):
            conn.execute(
                "UPDATE entry SET status = 'new' WHERE cluster_id = ? AND status <> 'skipped'",
                (row["cluster_id"],),
            )
        else:
            conn.execute(
                "UPDATE entry SET status = 'new' WHERE cluster_id = ?", (row["cluster_id"],)
            )
        return row["cluster_id"]

    # first sighting: this link becomes its own cluster and gets a note. sqlite
    # hands out the id of a deleted link again, so an entry that is here already
    # is a leftover of that one and gives way, unless it is about the same page:
    # then its note is the one to be rewritten
    conn.execute("UPDATE link SET cluster_id = ? WHERE id = ?", (link_id, link_id))
    left = conn.execute(
        "SELECT url, note_path FROM entry WHERE cluster_id = ? AND note_path <> ''", (link_id,)
    ).fetchone()
    if left and canon.key(left["url"]) == norm:
        conn.execute("UPDATE entry SET status = 'new' WHERE cluster_id = ?", (link_id,))
        return link_id
    if left:
        log.warning("a note is left without its entry: %s", left["note_path"])
    conn.execute(
        "INSERT OR REPLACE INTO entry(cluster_id, url, domain, status, updated_at)"
        " VALUES(?,?,?,?,?)",
        (link_id, canon.normalise(raw_url), canon.domain(raw_url), "new",
         datetime.now().isoformat(timespec="seconds")),
    )
    return link_id


def _neighbours(
    conn: sqlite3.Connection, anchor: sqlite3.Row, sent: datetime, back: bool
) -> list[sqlite3.Row]:
    """The messages beside the anchor on one side, nearest first.

    Walking outward from the anchor rather than taking the whole window in one
    query, because the window is capped and the cap has to fall on the far end
    of the conversation, not on the anchor itself.
    """
    edge = (sent - CONTEXT_WINDOW if back else sent + CONTEXT_WINDOW).isoformat()
    # two messages can share a second, so the id breaks the tie
    if back:
        sql = (
            "SELECT * FROM message WHERE chat_id = ? AND sent_at >= ?"
            " AND (sent_at < ? OR (sent_at = ? AND msg_id < ?))"
            " ORDER BY sent_at DESC, msg_id DESC LIMIT ?"
        )
    else:
        sql = (
            "SELECT * FROM message WHERE chat_id = ? AND sent_at <= ?"
            " AND (sent_at > ? OR (sent_at = ? AND msg_id > ?))"
            " ORDER BY sent_at, msg_id LIMIT ?"
        )
    return list(conn.execute(sql, (
        anchor["chat_id"], edge, anchor["sent_at"], anchor["sent_at"],
        anchor["msg_id"], NEIGHBOURS,
    )))


def _carry_links(conn: sqlite3.Connection, chat_id: int, msg_ids: list[int]) -> set[int]:
    """Which of these messages are on record as having posted a link."""
    if not msg_ids:
        return set()
    marks = ",".join("?" * len(msg_ids))
    rows = conn.execute(
        f"SELECT DISTINCT msg_id FROM link WHERE chat_id = ? AND msg_id IN ({marks})",
        (chat_id, *msg_ids),
    )
    return {r["msg_id"] for r in rows}


def context_for(conn: sqlite3.Connection, chat_id: int, msg_id: int) -> list[dict]:
    """The message itself, its reply chain, and neighbours within five minutes."""
    anchor = conn.execute(
        "SELECT * FROM message WHERE chat_id = ? AND msg_id = ?", (chat_id, msg_id)
    ).fetchone()
    if not anchor:
        return []

    picked: dict[int, sqlite3.Row] = {anchor["msg_id"]: anchor}

    parent_id = anchor["reply_to"]
    for _ in range(5):
        if not parent_id:
            break
        parent = conn.execute(
            "SELECT * FROM message WHERE chat_id = ? AND msg_id = ?", (chat_id, parent_id)
        ).fetchone()
        if not parent:
            break
        picked[parent["msg_id"]] = parent
        parent_id = parent["reply_to"]

    try:
        sent = datetime.fromisoformat(anchor["sent_at"])
    except ValueError:
        sent = None
    if sent:
        sides = [
            _neighbours(conn, anchor, sent, back=True),
            _neighbours(conn, anchor, sent, back=False),
        ]
        carriers = _carry_links(
            conn, chat_id, [row["msg_id"] for side in sides for row in side]
        )
        # another link nearby starts its own conversation: everything past it
        # belongs to that link, not to this one. taking the whole window made
        # comments about the neighbour read as comments about this url.
        # what counts as a link is what the link table remembers, because
        # telegram hides urls behind display text and a message reading "this
        # jacket" is no less of a link than one spelling the address out
        for side in sides:
            for row in side:
                if row["msg_id"] in carriers or HAS_URL.search(row["text"] or ""):
                    break
                picked.setdefault(row["msg_id"], row)

    return [dict(r) for r in sorted(picked.values(), key=lambda r: r["sent_at"])]


def context_for_cluster(conn: sqlite3.Connection, cluster_id: int) -> list[dict]:
    """Everything said around every mention of this link, oldest first.

    One thing can be posted in the group and later saved again privately, or
    brought up twice months apart. All of it is the same note, so all of it is
    the context that note is written from.
    """
    picked: dict[tuple[int, int], dict] = {}
    rows = conn.execute(
        "SELECT chat_id, msg_id FROM link WHERE cluster_id = ? ORDER BY first_seen_at",
        (cluster_id,),
    ).fetchall()
    for row in rows:
        for msg in context_for(conn, row["chat_id"], row["msg_id"]):
            picked[(msg["chat_id"], msg["msg_id"])] = msg
    return sorted(picked.values(), key=lambda m: m["sent_at"])


def private_only(conn: sqlite3.Connection, cluster_id: int) -> bool:
    """True when nobody but the owner has ever seen this link."""
    row = conn.execute(
        "SELECT MIN(private) AS all_private FROM link WHERE cluster_id = ?", (cluster_id,)
    ).fetchone()
    return bool(row and row["all_private"])


def is_gift(conn: sqlite3.Connection, cluster_id: int) -> bool:
    """True when somebody's wishlist holds this link and no chat has posted it."""
    row = conn.execute(
        "SELECT MAX(chat_id = :site) AS site, MAX(chat_id <> :site AND private = 0) AS chat"
        " FROM link WHERE cluster_id = :cluster", {"site": SITE_CHAT, "cluster": cluster_id},
    ).fetchone()
    return bool(row["site"] and not row["chat"])


def note_of(conn: sqlite3.Connection, url: str) -> sqlite3.Row | None:
    """The entry whose note is about this link already, if there is one."""
    key = canon.key(url)
    return conn.execute(
        "SELECT e.* FROM link l JOIN entry e ON e.cluster_id = l.cluster_id"
        " WHERE (l.norm_key = ? OR l.resolved_key = ?) AND e.note_path <> '' LIMIT 1",
        (key, key),
    ).fetchone()


def retract(conn: sqlite3.Connection, chat_id: int, msg_id: int, vault_root: Path) -> str:
    """Forget that this message posted its link, and drop the note if nobody else did.

    Returns the name of the note that went away. Nothing in here waits, so the
    rows and the file change together as far as the rest of the process can see.
    """
    link = conn.execute(
        "SELECT id, cluster_id FROM link WHERE chat_id = ? AND msg_id = ?", (chat_id, msg_id)
    ).fetchone()
    if link is None:
        return ""
    cluster_id = link["cluster_id"]
    conn.execute("DELETE FROM link WHERE id = ?", (link["id"],))
    left = conn.execute(
        "SELECT private FROM link WHERE cluster_id = ?", (cluster_id,)
    ).fetchall()
    gone = ""
    if all(row["private"] for row in left):
        entry = conn.execute(
            "SELECT url, note_path FROM entry WHERE cluster_id = ?", (cluster_id,)
        ).fetchone()
        if entry and entry["note_path"]:
            if vault.retire(vault_root, entry["note_path"], entry["url"]):
                gone = Path(entry["note_path"]).stem
            else:
                log.info("note is not provably ours, left alone: %s", entry["note_path"])
        if left:
            # the owner saved it privately as well, and that half never got past
            # the gate on its own: the next pull asks the gate
            conn.execute("UPDATE entry SET status = 'new', note_path = NULL"
                         " WHERE cluster_id = ?", (cluster_id,))
        else:
            conn.execute("DELETE FROM entry WHERE cluster_id = ?", (cluster_id,))
    conn.commit()
    return gone


def anchor(conn: sqlite3.Connection, cluster_id: int):
    """The entry, its oldest link, and the message that link arrived in.

    A gift has no message behind it, so a public one goes before it: once the
    chat posts the same link the note is about who posted it and when. A private
    link speaks only when there is no other, or the note would publish who saved
    it for himself and on which day.
    """
    entry = conn.execute(
        "SELECT * FROM entry WHERE cluster_id = ?", (cluster_id,)
    ).fetchone()
    link = conn.execute(
        "SELECT * FROM link WHERE cluster_id = ?"
        " ORDER BY private, chat_id = ?, first_seen_at LIMIT 1",
        (cluster_id, SITE_CHAT),
    ).fetchone()
    msg = None
    if link:
        msg = conn.execute(
            "SELECT * FROM message WHERE chat_id = ? AND msg_id = ?",
            (link["chat_id"], link["msg_id"]),
        ).fetchone()
    return entry, link, msg


def fold_resolved(
    conn: sqlite3.Connection, cluster_id: int, resolved: str, vault_root: Path
) -> int:
    """Put every cluster that turned out to point at the same page into one.

    A shortener and the shop url behind it look like two different links until
    somebody follows them, and two clusters with the same title will happily
    write the same filename — the second one wins and the first entry is left
    pointing at a note about something else. The oldest cluster keeps the id,
    because that is the one the vault and the index already know about.

    When only a younger cluster has a note, its whole entry moves over. What
    writes the next note can still fail, and until then this one has to stay.
    """
    rkey = canon.key(resolved)
    conn.execute(
        "UPDATE link SET resolved_url = ?, resolved_key = ? WHERE cluster_id = ?",
        (resolved, rkey, cluster_id),
    )
    others = [
        r["cluster_id"]
        for r in conn.execute(
            "SELECT DISTINCT cluster_id FROM link"
            " WHERE resolved_key = ? AND cluster_id IS NOT NULL AND cluster_id <> ?",
            (rkey, cluster_id),
        )
    ]
    if not others:
        return cluster_id

    def noted(cluster: int) -> bool:
        row = conn.execute(
            "SELECT url, note_path FROM entry WHERE cluster_id = ?", (cluster,)
        ).fetchone()
        return bool(row and row["note_path"]
                    and vault.url_of(vault_root / row["note_path"]) == row["url"])

    keep = min([cluster_id, *others])
    for gone in sorted(c for c in [cluster_id, *others] if c != keep):
        row = conn.execute(
            "SELECT url, note_path FROM entry WHERE cluster_id = ?", (gone,)
        ).fetchone()
        conn.execute("UPDATE link SET cluster_id = ? WHERE cluster_id = ?", (keep, gone))
        if noted(gone) and not noted(keep):
            conn.execute("DELETE FROM entry WHERE cluster_id = ?", (keep,))
            conn.execute("UPDATE entry SET cluster_id = ? WHERE cluster_id = ?", (keep, gone))
            continue
        conn.execute("DELETE FROM entry WHERE cluster_id = ?", (gone,))
        if row and row["note_path"] and not vault.retire(vault_root, row["note_path"], row["url"]):
            log.info("merged cluster %s, left its note alone: %s", gone, row["note_path"])
    conn.commit()
    log.info("clusters %s resolve to %s, folded into %s", [cluster_id, *others], resolved, keep)
    return keep


def skipped(conn: sqlite3.Connection, cluster_id: int, url: str, why: str) -> None:
    conn.execute(
        "UPDATE entry SET status = 'skipped', updated_at = ? WHERE cluster_id = ?",
        (datetime.now().isoformat(timespec="seconds"), cluster_id),
    )
    conn.commit()
    log.info("kept out of the vault: %s (%s)", url, why)


def is_dead(meta: enrich.Meta) -> bool:
    return not meta.ok() and (meta.http_status >= 400 or meta.http_status == 0)


def refused(meta: enrich.Meta) -> bool:
    """The site did not let us in or did not answer, which can be different tomorrow."""
    return meta.blocked() or (
        not meta.ok() and (meta.http_status in (0, 403, 429) or meta.http_status >= 500))


def after_refusal(entry: sqlite3.Row, meta: enrich.Meta) -> enrich.Meta:
    """What a card is made of when the site refused: the reading before this one, or nothing.

    Nothing of the refusal itself is about the link, neither a challenge's title
    nor the address it was served from. The status of an entry belongs to the
    reading its card was made of. That is what tells a card that was read from
    one that only has the name a model made up for it, and it is what
    `saved.unfinished` goes by, so a challenge that came with a 200 is put down
    as the refusal it is.
    """
    status = entry["http_status"]
    if status is None or 200 <= status < 400:
        known = {key: entry[key] or "" for key in ("title", "description", "site_name", "price")}
        before = enrich.Meta(entry["url"], **known, http_status=status or 200,
                             image=canon.absolute(entry["image"], entry["url"]))
        if before.ok():
            return before
    return enrich.Meta(entry["url"],
                       http_status=meta.http_status if meta.http_status >= 400 else 403)


async def fill_gaps(meta: enrich.Meta, resolved: str, gift: bool = False) -> str:
    """The text of the page when its head said too little, and a picture on
    `meta` when the head named none that can be fetched. A gift gets its price too."""
    # the document is the one the redirects ended at, also inside one shop: its
    # relative addresses and its own product are told by that address
    base = meta.landed or resolved
    meta.image = canon.absolute(meta.image, base)
    dead = is_dead(meta)
    # a title and no description says nothing about what the link is. going
    # after the page text costs one extra fetch and turns a generic app-store
    # placeholder into an actual description
    page = (meta.fields or {}).get("page_text", "")
    want_text = not page and len(meta.description) < 60
    # a card with no picture is the one thing on the site that looks broken,
    # and a shop that forgot og:image still shows the product further down the
    # document. the head stopped short of it; the body has it
    want_image = not meta.image
    # only a wishlist shows the price. a known endpoint has said all it knows of it
    want_price = gift and meta.tier not in ("site", "oembed") and (
        not meta.price or prices.names_variant(meta.url, base))
    if not dead and (want_text or want_image or want_price):
        try:
            # alone the price must not use up the time of the gift
            async with asyncio.timeout(None if want_text or want_image else PRICE_PATIENCE):
                raw = await enrich.full_page(resolved)
        except TimeoutError:
            raw = ""
        if raw and want_text:
            page = pagetext.extract(raw)
        if raw and want_image:
            meta.image = pictures.pick(raw, base)
        if want_price:
            meta.price = prices.pick(raw, base, meta.url)
    if not meta.image and not dead:
        # a profile page gives up nothing, but the account name is the brand and
        # the brand has a site of its own that does
        meta.image = await pictures.from_brand(resolved)
    if not meta.image and not dead:
        meta.image = await pictures.from_search(resolved, meta.title)
    return page


def facts(meta: enrich.Meta, resolved: str, page: str) -> dict:
    """What the model is told about a page."""
    return {
        "domain": canon.domain(resolved),
        "title": meta.title,
        "description": meta.description,
        "site_name": meta.site_name,
        "page_text": page,
    }


async def process_entry(conn: sqlite3.Connection, cluster_id: int, vault_root: Path) -> Path | None:
    entry, link, msg = anchor(conn, cluster_id)
    if not entry or not link:
        return None

    # the cheap half of the gate is a string check, and it settles the matter
    # for a bank login or an adult host. asking it first means the one kind of
    # link that must never be published is not even fetched
    if private_only(conn, cluster_id) and triage.obviously_private(entry["url"]):
        return skipped(conn, cluster_id, entry["url"], "private by host")

    preview = json.loads(msg["preview_json"]) if msg and msg["preview_json"] else None

    meta = await enrich.enrich(entry["url"], preview)
    gift = is_gift(conn, cluster_id)
    landed, turned_away = meta.landed, refused(meta)
    if turned_away:
        meta = after_refusal(entry, meta)
        if gift and not meta.ok():
            raise Refused(cluster_id)
    resolved = enrich.final_url(entry["url"], meta)

    # a gift never meets the model's half of the gate, so a short link that ends
    # at a bank has to be caught here, where it is first known to end there
    if gift and any(map(triage.obviously_private, (resolved, landed))):
        return skipped(conn, cluster_id, resolved, "private by host")

    before = entry["note_path"]
    cluster_id = fold_resolved(conn, cluster_id, resolved, vault_root)
    # read again even when the id is the same: a merge can bring a note along
    entry, link, msg = anchor(conn, cluster_id)
    if not entry or not link:
        return None
    if turned_away and (card := after_refusal(entry, meta)).ok():
        # the merge can bring a card that was read well under another address
        meta, resolved = card, entry["url"]
    if entry["note_path"] and entry["note_path"] != before:
        if gift:
            # the page is in the vault under another address, and a gift has
            # nothing to add to what was written there
            return vault_root / entry["note_path"]
        # if this run ends without a note, the next one has to know there is
        # something to add to the one that is there
        conn.execute("UPDATE entry SET status = 'new' WHERE cluster_id = ?"
                     " AND status <> 'skipped'", (cluster_id,))
        conn.commit()
    # the shortener's own host is not what the note is about, and it is what
    # the index would otherwise show as the domain of the link
    domain = canon.domain(resolved)

    # a site that has just refused is not asked for more
    page = "" if turned_away else await fill_gaps(meta, resolved, gift)

    context = context_for_cluster(conn, cluster_id)
    saved = private_only(conn, cluster_id)
    if not saved:
        # the group has seen the link, but not what the owner wrote beside it
        # in his own saved messages. that half of the context never faced the
        # gate, so it is not published and it is not shown to a model either
        context = [m for m in context if not m["private"]]
    if saved:
        note = " ".join((m.get("text") or "") for m in context)
        allowed, why = await triage.keep(resolved, {
            "domain": domain, "title": meta.title,
            "description": meta.description, "page_text": page,
        }, note, llm.chain(TRIAGE_CHAIN))
        if allowed is None:
            # nobody could decide. the entry stays `new`: it is not published,
            # it counts as pending, and the next run asks again. a run walks a
            # list it read once, so this is one attempt per entry per run
            log.info("triage undecided, left for the next run: cluster %s", cluster_id)
            return None
        if not allowed:
            return skipped(conn, cluster_id, resolved, why)

    if not entry["note_path"]:
        # the model can take longer than whoever asked is ready to wait
        conn.execute(
            "UPDATE entry SET title = ?, description = ?, image = ?, price = ?, http_status = ?"
            " WHERE cluster_id = ?",
            (meta.title, meta.description, meta.image, meta.price, meta.http_status, cluster_id))
        conn.commit()
    result = await categorize.classify(resolved, facts(meta, resolved, page), context)
    if turned_away and meta.ok() and entry["note_path"]:
        result.update(title=meta.title, description=meta.description or result["description"])

    # a gift names nobody, and the owner's private copy of it does not either
    gift = is_gift(conn, cluster_id)
    record = {
        "url": resolved,
        "domain": domain,
        "title": result["title"],
        "description": result["description"],
        "category": result["category"],
        "tags": result["tags"],
        "keywords": result["keywords"],
        "confidence": result["confidence"],
        "image": meta.image,
        "price": meta.price,
        "shared_by": msg["author"] if msg and not gift else "",
        "shared_at": link["first_seen_at"],
        "status": "dead" if is_dead(meta) else "ok",
        "source": "saved" if saved else "site" if gift else "chat",
        "tg_link": vault.tg_link(link["chat_id"], link["msg_id"]),
    }
    path = vault.write(vault_root, record, context)
    here = str(path.relative_to(vault_root))

    conn.execute(
        "UPDATE entry SET url=?, domain=?, title=?, description=?, image=?, site_name=?, price=?,"
        " category=?, tags=?, confidence=?, status=?, enrich_tier=?, http_status=?,"
        " note_path=?, updated_at=? WHERE cluster_id=?",
        (
            resolved, domain, result["title"], result["description"], meta.image, meta.site_name,
            meta.price, result["category"], json.dumps(result["tags"], ensure_ascii=False),
            result["confidence"], record["status"], meta.tier, meta.http_status,
            here, datetime.now().isoformat(timespec="seconds"),
            cluster_id,
        ),
    )
    if meta.tier:
        conn.execute(
            "INSERT INTO domain_tier(domain, tier, ok) VALUES(?,?,1)"
            " ON CONFLICT(domain) DO UPDATE SET tier=excluded.tier, ok=domain_tier.ok+1",
            (domain, meta.tier),
        )
    conn.commit()

    # the note is named after the title, so a better title moves the file. the
    # replacement is on disk by now, and what is left at the old name is a
    # note nobody links to that search still answers with
    if entry["note_path"] and entry["note_path"] != here:
        if not vault.retire(vault_root, entry["note_path"], entry["url"], keeping=path):
            log.info("old note is not provably ours, left alone: %s", entry["note_path"])
    return path
