"""What happens to a wish in the background: its page is read, its note is written.

A new link goes through the same pipeline as a link from the chat, so there is
one fetch and one note, and the wish is filled from the result. A link the vault
has already, or one the member keeps out of it, is only read.

There is no queue and no startup code. The database says what is still to be
done, and whoever looks at the list next starts it again if this process is not
already on it, so a restart or a suspend in the middle heals itself. A page that
turned us away is asked again the same way, once its `retry_at` has passed.
"""

import asyncio
import json
import logging
import sqlite3
from datetime import datetime, timezone
from urllib.parse import urljoin

from . import canon, categorize, enrich, gitvault, pipeline, prices, wishes

log = logging.getLogger("tglinks")

# the page asks only rarely after ninety seconds, so the answer has to be in by then
PATIENCE = 75

# the loop holds a bare task only weakly, so the reference is kept here
_running: dict[int, asyncio.Task] = {}
# the one task that takes away the notes of removed wishes
_leaving: set[asyncio.Task] = set()
# each one is several fetches and a model call, on a machine with little memory
_slots = asyncio.Semaphore(2)


def unread(wish: sqlite3.Row) -> bool:
    return wish["status"] == "loading" or "" < wish["retry_at"] <= wishes._now()


def moving(wish: sqlite3.Row) -> bool:
    if wish["kept_out"] == 2:
        return wish["retry_at"] <= wishes._now()
    return bool(wish["kept_out"] and wish["linked"])


def due(wish: sqlite3.Row) -> bool:
    """Is there a page to read, a note to put back, or a note to take away?"""
    return unread(wish) or moving(wish)


def ensure(state, wish: sqlite3.Row) -> None:
    """Start the work on this wish unless it is going on already."""
    wish_id = wish["id"]
    if wish_id in _running and not _running[wish_id].done():
        return
    task = asyncio.create_task(_work(state, wish_id))
    _running[wish_id] = task

    def forget(done: asyncio.Task) -> None:
        if _running.get(wish_id) is done:
            del _running[wish_id]
    task.add_done_callback(forget)


def let_go(state) -> None:
    """Take away the notes that removed wishes had hidden. Any other note stays."""
    if not _leaving and wishes.leaving(state.conn):
        task = asyncio.create_task(_leave(state))
        _leaving.add(task)
        task.add_done_callback(_leaving.discard)


async def _leave(state) -> None:
    try:
        # asked again after each one: more can be removed during the wait
        while left := wishes.leaving(state.conn):
            await _take_out(state, left[0])
            wishes.left(state.conn, left[0])
    except Exception:
        log.exception("the note of a removed wish may still be there")


def from_card(state, url: str) -> dict | None:
    """The fields of the card the site already shows for this link."""
    note = pipeline.note_of(state.conn, url)
    card = state.index.by_url.get(url) or (note and state.index.by_url.get(note["url"]))
    if card is None:
        return None
    return {"title": card.title or card.domain, "description": card.description,
            # notes from before 2026-12-30 can name the picture relative to the page
            "image": card.image and urljoin(card.url, card.image), "tags": card.tags,
            # the index does not carry the price
            "price": _sure_price(note, url)}


def _sure_price(note: sqlite3.Row | None, url: str) -> str:
    """The price of a card, or nothing when the page has to be asked. A card from
    the chat has the price of the head, which is not the price of the variant."""
    return note["price"] or "" if note and not prices.names_variant(url, note["url"]) else ""


async def _work(state, wish_id: int) -> None:
    conn = state.conn
    try:
        async with _slots:
            # it may have been removed while it stood in line
            now = wishes.wish_by_id(conn, wish_id)
            # one on its way back is read below, together with its note
            if now and unread(now) and now["kept_out"] != 2:
                await _fill(state, now)
            # the member can flip the switch at any moment, this one included
            while (now := wishes.wish_by_id(conn, wish_id)) and moving(now):
                if now["kept_out"] == 1:
                    await _take_out(state, wish_id)
                else:
                    done, _ = await _put_in(state, now)
                    if done is not None:
                        wishes.brought_back(conn, wish_id, done)
    except Exception:
        # the id only: the list may be private, and so is what is on it
        log.exception("wish %s: left for the next look at the list", wish_id)


async def _fill(state, wish: sqlite3.Row) -> None:
    """The fields of a new wish, by way of the vault when it belongs there."""
    clock = asyncio.get_running_loop().time
    deadline = clock() + PATIENCE
    if not wish["kept_out"]:
        _, deadline = await _put_in(state, wish)
        wish = wishes.wish_by_id(state.conn, wish["id"])
        if wish is None or not unread(wish):
            return
    # another gift with the same link may have become a card in the meantime
    found = from_card(state, wish["url"]) or {}
    if found:
        found["price"] = found["price"] or (await _look(wish, deadline, True)).get("price", "")
        if wish["status"] == "loading" and wish["retry_at"]:
            # the rest is on the gift since it was added, and the owner may have cleared it
            found = {"price": found["price"]}
    # out of time means out of time: a second reading would be as slow again
    elif clock() < deadline:
        found = await _look(wish, deadline)
    wishes.finish(state.conn, wish["id"], found, again=not found)


async def _look(wish: sqlite3.Row, deadline: float, price_only: bool = False) -> dict:
    """What the page says, as far as it got before the deadline."""
    found = {}
    try:
        async with asyncio.timeout_at(deadline):
            await _read(wish["url"], found, price_only)
    except pipeline.Refused:
        log.info("wish %s: refused for now", wish["id"])
    except Exception:
        log.exception("wish %s: the page could not be read", wish["id"])
    return found


async def _put_in(state, wish: sqlite3.Row) -> tuple[bool | None, float]:
    """Send the link through the ordinary pipeline. False when no note came of it,
    None when the site refused and the next reading may still bring one.

    A link the vault has already counts as done: there is nothing to add. With
    the answer comes the moment this wish runs out of time, which starts to
    count when its turn comes and not while it waits for the lock.
    """
    conn, wish_id, url = state.conn, wish["id"], wish["url"]
    async with state.writes:
        deadline = asyncio.get_running_loop().time() + PATIENCE
        # asked again under the lock, because the wait for it can be long
        now = wishes.wish_by_id(conn, wish_id)
        if now is None or now["kept_out"] == 1:
            return False, deadline
        if (pipeline.note_of(conn, url) or url in state.index.by_url
                or not state.index.hidden.isdisjoint((url, canon.normalise(url)))):
            return True, deadline
        # by the note and not by the cluster: a merge can move a note into the
        # gift's cluster, and the id of a cluster without links is used again
        noted = {(row["note_path"], row["url"]) for row in conn.execute(
            "SELECT note_path, url FROM entry e WHERE note_path <> ''"
            " AND EXISTS (SELECT 1 FROM link l WHERE l.cluster_id = e.cluster_id)")}
        pipeline.store_link(conn, {
            "chat_id": pipeline.SITE_CHAT, "msg_id": wish_id,
            "sent_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }, url)
        conn.commit()
        path, refused = None, False
        try:
            async with asyncio.timeout_at(deadline):
                # read back rather than taken from store_link: after a restart
                # the row is there already and storing it again says nothing
                path = await pipeline.process_entry(conn, _entry(conn, wish_id)["cluster_id"],
                                                    state.vault)
        except pipeline.Refused:
            refused = True
            log.info("wish %s: refused for now", wish_id)
        except Exception:
            log.exception("wish %s: no note came of it", wish_id)
        entry = _entry(conn, wish_id)
        if (entry["note_path"], entry["url"]) in noted:
            # another address of a page the vault had before this gift. the note
            # is not the gift's, so its row goes and can never take the note along
            conn.execute("DELETE FROM link WHERE chat_id = ? AND msg_id = ?",
                         (pipeline.SITE_CHAT, wish_id))
            # now, and not in `finish`: the look for the price waits for the network
            conn.commit()
            price = _sure_price(entry, url) or (await _look(wish, deadline, True)).get("price", "")
            wishes.finish(conn, wish_id, {**_fields(entry), "price": price})
            return True, deadline
        if path is None:
            if refused:
                # a second reading right away would only be refused again
                wishes.finish(conn, wish_id, {}, again=True)
            elif entry["title"]:
                # the page was read, and only the model did not answer in time
                wishes.finish(conn, wish_id, _fields(entry))
            pipeline.retract(conn, pipeline.SITE_CHAT, wish_id, state.vault)
            return None if refused else False, deadline
        # before the push, which is slow and may fail. it fills a wish that is
        # still loading and leaves one that is only coming back as it is
        wishes.finish(conn, wish_id, _fields(entry))
        await gitvault.publish(state, "link", [path.stem])
        return True, deadline


async def _take_out(state, wish_id: int) -> None:
    async with state.writes:
        now = wishes.wish_by_id(state.conn, wish_id)
        if now and now["kept_out"] != 1:
            return
        gone = pipeline.retract(state.conn, pipeline.SITE_CHAT, wish_id, state.vault)
        if gone:
            await gitvault.publish(state, "remove", [gone])


def _entry(conn: sqlite3.Connection, wish_id: int) -> sqlite3.Row:
    """The entry the wish's link belongs to now, wherever a merge has put it."""
    return conn.execute(
        "SELECT e.* FROM link l JOIN entry e ON e.cluster_id = l.cluster_id"
        " WHERE l.chat_id = ? AND l.msg_id = ?", (pipeline.SITE_CHAT, wish_id)).fetchone()


def _fields(entry: sqlite3.Row) -> dict:
    found = {key: entry[key] or "" for key in ("title", "description", "price")}
    if enrich.Meta(entry["url"], found["title"], found["description"]).blocked():
        # "just a moment" is the title of the challenge, not of the thing
        found["title"] = found["description"] = ""
    elif entry["image"]:
        # entries from before 2026-12-30 can name it relative to the page
        found["image"] = canon.absolute(entry["image"], entry["url"])
    return {**found, "tags": json.loads(entry["tags"] or "[]")}


async def _read(url: str, found: dict, price_only: bool = False) -> None:
    """Fill `found` step by step, so running out of time keeps what is in already."""
    meta = await enrich.enrich(url)
    if pipeline.refused(meta):
        raise pipeline.Refused(url)
    resolved = enrich.final_url(url, meta)
    found.update(title=meta.title, description=meta.description,
                 price="" if prices.names_variant(url, meta.landed) else meta.price)
    page = await pipeline.fill_gaps(meta, resolved, gift=True)
    found["price"] = meta.price
    if price_only:
        return
    if meta.image:
        found["image"] = meta.image
    result = await categorize.classify(resolved, pipeline.facts(meta, resolved, page), [])
    found.update(title=result["title"], tags=result["tags"],
                 description=result["description"] or meta.description)
