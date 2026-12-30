"""The scripts that write notes by hand: a list unpacked, a queue worked through."""

import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import backfill  # noqa: E402
import unpack  # noqa: E402

from tglinks import (  # noqa: E402
    categorize, containers, db, enrich, pictures, pipeline, vault,
)

LIST = "https://mywishlist.online/w/abc/alice"
SHOES, BAG = "https://shop.example/shoes", "https://shop.example/bag"
CHAT = {"chat_id": -1001, "msg_id": 7, "sent_at": "2026-01-01T10:00:00", "author": "Dima",
        "text": "a list", "reply_to": None}


@pytest.fixture
def conn(tmp_path, monkeypatch):
    """A database, and a web where every page is called after its address."""
    async def page(url, preview=None):
        await asyncio.sleep(0)
        return enrich.Meta(url=url, title=url, description="A thing.", image="https://i.example/a",
                           http_status=200)

    async def classify(url, facts, context, chain=""):
        await asyncio.sleep(0)
        return {**categorize.FALLBACK, "title": facts["title"].rsplit("/", 1)[-1]}

    async def nothing(*args, **kwargs):
        return ""

    monkeypatch.setattr(enrich, "enrich", page)
    monkeypatch.setattr(enrich, "full_page", nothing)
    monkeypatch.setattr(pictures, "from_brand", nothing)
    monkeypatch.setattr(categorize, "classify", classify)
    return db.connect(tmp_path / "t.db")


def holds(monkeypatch, *inside):
    async def expand(url):
        return list(inside) if url == LIST else []
    monkeypatch.setattr(containers, "expand", expand)


def stored(conn, url, msg=CHAT) -> int:
    pipeline.store_message(conn, msg)
    cluster = pipeline.store_link(conn, msg, url)
    conn.commit()
    return cluster


def names(root) -> set[str]:
    return {p.name for p in (root / "links").rglob("*.md")}


def run_script(monkeypatch, conn, root, *argv) -> None:
    monkeypatch.setattr(unpack.db, "connect", lambda path: conn)
    monkeypatch.setattr(unpack, "VAULT_PATH", str(root))
    monkeypatch.setattr(sys, "argv", ["unpack.py", *map(str, argv)])
    assert asyncio.run(unpack.main()) == 0


def carded(conn, root) -> int:
    """The list as it was collected once: a card of its own."""
    cluster = stored(conn, LIST)
    asyncio.run(pipeline.process_entry(conn, cluster, root))
    assert names(root) == {"alice.md"}
    return cluster


def test_the_card_of_an_unpacked_list_goes_away(conn, tmp_path, monkeypatch):
    holds(monkeypatch, SHOES, BAG)
    cluster = carded(conn, tmp_path)
    run_script(monkeypatch, conn, tmp_path, cluster)
    assert names(tmp_path) == {"shoes.md", "bag.md"}
    row = conn.execute("SELECT * FROM entry WHERE cluster_id = ?", (cluster,)).fetchone()
    assert (row["status"], row["note_path"]) == ("skipped", None)


def test_a_list_that_opened_in_part_keeps_its_card(conn, tmp_path, monkeypatch):
    holds(monkeypatch, SHOES, LIST)
    cluster = carded(conn, tmp_path)
    run_script(monkeypatch, conn, tmp_path, cluster)
    assert names(tmp_path) == {"alice.md", "shoes.md"}
    row = conn.execute("SELECT * FROM entry WHERE cluster_id = ?", (cluster,)).fetchone()
    assert (row["status"], bool(row["note_path"])) == ("ok", True)


def test_a_list_known_from_a_gift_is_not_filed_under_the_gift(conn, tmp_path, monkeypatch):
    """Everything under a gift's address goes away together with the gift."""
    holds(monkeypatch, SHOES)
    gift = {**CHAT, "chat_id": pipeline.SITE_CHAT, "msg_id": 3}
    cluster = pipeline.store_link(conn, gift, LIST)
    run_script(monkeypatch, conn, tmp_path, cluster, "--by", "Alice")
    row = conn.execute("SELECT * FROM link WHERE raw_url = ?", (SHOES,)).fetchone()
    assert row["chat_id"] == pipeline.BY_HAND
    # a real message, wherever it stands in line, is still the better address
    stored(conn, LIST)
    assert unpack.source_message(conn, cluster)["chat_id"] == CHAT["chat_id"]


def test_the_tag_follows_a_link_folded_into_another(conn, tmp_path, monkeypatch):
    holds(monkeypatch, "https://short.example/x")
    known = stored(conn, SHOES)
    asyncio.run(pipeline.process_entry(conn, known, tmp_path))
    cluster = stored(conn, LIST, {**CHAT, "msg_id": 8})
    monkeypatch.setattr(enrich, "final_url", lambda url, meta: SHOES)
    run_script(monkeypatch, conn, tmp_path, cluster, "--tag", "alice")
    row = conn.execute("SELECT tags FROM entry WHERE cluster_id = ?", (known,)).fetchone()
    assert "alice" in row["tags"]


@pytest.mark.parametrize("script", ["backfill", "unpack"])
def test_two_links_to_one_page_leave_one_note(conn, tmp_path, monkeypatch, script):
    """The model names the page twice, and only one of the names is on record."""
    short, longer = "https://short.example/first", "https://short.example/second"
    monkeypatch.setattr(enrich, "final_url", lambda url, meta: SHOES)
    said = iter(["one", "two"])

    async def classify(url, facts, context, chain=""):
        title = next(said)
        for _ in range(20):
            await asyncio.sleep(0)
        return {**categorize.FALLBACK, "title": title}
    monkeypatch.setattr(categorize, "classify", classify)

    if script == "backfill":
        stored(conn, short)
        stored(conn, longer)
        asyncio.run(backfill.process(conn, tmp_path, None))
    else:
        holds(monkeypatch, short, longer)
        run_script(monkeypatch, conn, tmp_path, stored(conn, LIST))
    row, = conn.execute("SELECT * FROM entry WHERE note_path <> ''").fetchall()
    assert names(tmp_path) == {Path(row["note_path"]).name}
    assert vault.url_of(tmp_path / row["note_path"]) == SHOES
