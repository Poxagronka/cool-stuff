"""The webhook door: the right secret, and the one chat we harvest."""

import asyncio
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks, HTTPException

from tglinks import app as app_module
from tglinks import boards, db, gitvault, hidden, portal

SECRET = "a-long-random-string"
GROUP = "-1001234567890"


class Update:
    """Enough of a Request for the handler: it only ever reads the body."""

    def __init__(self, payload: dict):
        self.payload = payload

    async def json(self) -> dict:
        return self.payload


def message(chat_id: str = GROUP, **chat) -> dict:
    return {"message": {"message_id": 1, "chat": {"id": int(chat_id), **chat}}}


def post(payload: dict, secret: str = SECRET) -> BackgroundTasks:
    """Call the endpoint and hand back whatever it scheduled."""
    background = BackgroundTasks()
    asyncio.run(app_module.webhook(Update(payload), background, secret))
    return background


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setattr(app_module, "SECRET", SECRET)
    monkeypatch.setattr(app_module, "TG_CHAT", GROUP)


def test_the_group_is_processed():
    """The note first, and then a look at whether the saved pull is due."""
    assert [t.func for t in post(message()).tasks] == [app_module.handle, app_module.sweep]


def test_a_dm_is_not():
    """Telegram signs a stranger's dm exactly like the group's own messages."""
    assert post(message("777000")).tasks == []


def test_another_group_is_not():
    assert post(message("-1009999999999")).tasks == []


def test_a_username_chat_matches_by_name(monkeypatch):
    monkeypatch.setattr(app_module, "TG_CHAT", "@coolstuff")
    assert post(message("-1", username="CoolStuff")).tasks
    assert post(message("-1", username="somewhere_else")).tasks == []


def test_a_wrong_secret_is_refused():
    with pytest.raises(HTTPException) as refused:
        post(message(), "not-the-secret")
    assert refused.value.status_code == 403


def test_a_missing_secret_header_is_refused():
    with pytest.raises(HTTPException) as refused:
        post(message(), "")
    assert refused.value.status_code == 403


def test_startup_refuses_to_run_unconfigured(monkeypatch):
    """A machine that cannot tell telegram apart from anyone else stays down."""
    monkeypatch.setattr(app_module, "SECRET", "")
    with pytest.raises(RuntimeError):
        asyncio.run(app_module.startup())
    monkeypatch.setattr(app_module, "SECRET", SECRET)
    monkeypatch.setattr(app_module, "TG_CHAT", "")
    with pytest.raises(RuntimeError):
        asyncio.run(app_module.startup())


# the wakes: what an earlier run left undone ---------------------------------

LINK = {"message_id": 5, "date": 1767261600, "chat": {"id": int(GROUP)},
        "text": "https://shop.example/a",
        "entities": [{"type": "url", "offset": 0, "length": 22}]}


@pytest.fixture
def machine(tmp_path, monkeypatch):
    """The app awake, with a pipeline that can be told to fail and a push that is counted."""
    state = app_module.app.state
    conn = db.connect(tmp_path / "t.db")
    hidden.setup(conn)
    boards.setup(conn)
    monkeypatch.setattr(state, "conn", conn, raising=False)
    monkeypatch.setattr(state, "vault", tmp_path / "vault", raising=False)
    monkeypatch.setattr(state, "index", portal.Index(tmp_path / "vault"), raising=False)
    monkeypatch.setattr(app_module, "TG_BOT_TOKEN", "")
    monkeypatch.setattr(app_module, "VAULT_REPO", "somewhere")
    monkeypatch.setattr(gitvault, "VAULT_REPO", "somewhere")
    seen = SimpleNamespace(conn=conn, broken=True, tried=[], pushed=[])

    async def process_entry(conn, cluster_id, vault_root):
        seen.tried.append(cluster_id)
        if seen.broken:
            raise RuntimeError("the network is away")
        conn.execute("UPDATE entry SET status = 'ok' WHERE cluster_id = ?", (cluster_id,))
        conn.commit()
        return vault_root / f"{cluster_id}.md"

    async def commit_push(root, message):
        seen.pushed.append((message, app_module._lock.locked()))
        return True

    monkeypatch.setattr(app_module.pipeline, "process_entry", process_entry)
    monkeypatch.setattr(gitvault, "commit_push", commit_push)
    return seen


def test_a_chat_link_that_failed_is_tried_again_when_a_pull_is_due(machine, monkeypatch):
    asyncio.run(app_module.handle(LINK))
    assert len(machine.tried) == 1
    machine.broken = False
    # no telegram session on this machine, and the chat does not wait for one
    asyncio.run(app_module.sweep())
    assert len(machine.tried) == 2
    assert machine.conn.execute("SELECT status FROM entry").fetchone()["status"] == "ok"
    assert (f"link: {machine.tried[0]}", True) in machine.pushed
    # and the next wake is paced like the pull is
    machine.conn.execute("UPDATE entry SET status = 'new'")
    asyncio.run(app_module.sweep())
    assert len(machine.tried) == 2


def test_every_wake_publishes_what_is_still_here(machine, monkeypatch):
    monkeypatch.setattr(app_module.saved, "due", lambda conn: False)
    asyncio.run(app_module.sweep())
    assert [held for _, held in machine.pushed] == [True]


def test_the_saved_pull_publishes_in_line_with_everybody_else(machine, monkeypatch):
    async def pull(conn, vault_root, *, writes):
        return {"ran": True, "why": "", "seen": 1, "notes": [vault_root / "a.md"]}

    monkeypatch.setattr(app_module.saved, "pull", pull)
    asyncio.run(app_module.run_saved("a test"))
    assert machine.pushed == [("saved: a", True)]


def test_wakes_in_a_row_ask_a_failing_site_once(machine, monkeypatch):
    fails = app_module.pipeline.process_entry

    async def slow(*args):
        await asyncio.sleep(0)
        return await fails(*args)

    monkeypatch.setattr(app_module.pipeline, "process_entry", slow)

    async def go():
        await app_module.handle(LINK)
        await asyncio.gather(*(app_module.sweep() for _ in range(5)))

    asyncio.run(go())
    # once when it was posted, and once for all five wakes together
    assert len(machine.tried) == 2
