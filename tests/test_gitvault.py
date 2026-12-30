"""Publishing the vault, against a real repository with a local remote."""

import asyncio
import subprocess

import pytest

from tglinks import gitvault


def git(where, *args) -> str:
    return subprocess.run(
        ["git", "-C", str(where), "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
        check=True, capture_output=True, text=True,
    ).stdout.strip()


@pytest.fixture
def remote(tmp_path):
    bare = tmp_path / "remote.git"
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(bare)], check=True)
    elsewhere(tmp_path, bare, "seed.md", "seed")
    return bare


def elsewhere(tmp_path, bare, name, text) -> None:
    """The same repository changed from another clone, the laptop's."""
    laptop = tmp_path / "laptop"
    if not laptop.exists():
        subprocess.run(["git", "clone", "-q", str(bare), str(laptop)],
                       check=True, capture_output=True)
        git(laptop, "checkout", "-q", "-B", "main")
    else:
        git(laptop, "pull", "-q", "--rebase", "origin", "main")
    (laptop / name).write_text(text)
    git(laptop, "add", "-A")
    git(laptop, "commit", "-q", "-m", name)
    git(laptop, "push", "-q", "origin", "HEAD:main")


@pytest.fixture
def vault(tmp_path, remote):
    root = tmp_path / "vault"
    assert asyncio.run(gitvault.ensure_clone(root, str(remote), ""))
    return root


def published(remote) -> set[str]:
    return set(git(remote, "ls-tree", "-r", "--name-only", "main").splitlines())


def push(root) -> bool:
    return asyncio.run(gitvault.commit_push(root, "link: x"))


def test_a_commit_whose_push_failed_goes_out_with_the_next_attempt(vault, remote):
    (vault / "a.md").write_text("a")
    away = remote.rename(remote.with_name("away.git"))
    assert not push(vault)
    away.rename(remote)
    # nothing is left to commit by now, and that is not the same as published
    assert git(vault, "status", "--porcelain") == ""
    assert push(vault)
    assert "a.md" in published(remote)


def test_nothing_to_publish_does_not_reach_for_the_network(vault, remote):
    remote.rename(remote.with_name("away.git"))
    assert push(vault)


def test_a_remote_that_moved_on_is_rebased_over(vault, remote, tmp_path):
    elsewhere(tmp_path, remote, "b.md", "from the laptop")
    (vault / "a.md").write_text("a")
    assert push(vault)
    assert {"a.md", "b.md"} <= published(remote)


def test_a_conflict_is_never_committed_as_a_note(vault, remote, tmp_path):
    """Every wake tries again, so a rebase left half done would be added whole."""
    elsewhere(tmp_path, remote, "a.md", "from the laptop")
    (vault / "a.md").write_text("from the server")
    assert not push(vault)
    assert not push(vault)
    assert (vault / "a.md").read_text() == "from the server"
    assert git(vault, "branch", "--show-current") == "main"
    assert git(remote, "show", "main:a.md") == "from the laptop"


def left_open(vault, remote, tmp_path, *more):
    """The process died between a conflicting rebase and its abort."""
    elsewhere(tmp_path, remote, "a.md", "from the laptop")
    elsewhere(tmp_path, remote, "laptop.md", "new there")
    for name in ("a.md", *more):
        (vault / name).write_text("from the server")
        if name in more:
            # a better title: the note moved, and the old name went with it
            (vault / "old.md").unlink()
        git(vault, "add", "-A")
        git(vault, "commit", "-q", "-m", name)
    code, _ = asyncio.run(gitvault._git(vault, "pull", "--rebase", "origin", "HEAD"))
    assert code and "<<<<<<<" in (vault / "a.md").read_text()


@pytest.mark.parametrize("old_code", [False, True])
def test_a_rebase_left_open_loses_no_note(vault, remote, tmp_path, old_code):
    elsewhere(tmp_path, remote, "old.md", "an older title")
    git(vault, "pull", "-q")
    left_open(vault, remote, tmp_path, "later.md")
    (vault / "new [1].md").write_text("written since")
    (vault / "seed.md").write_text("rewritten since")
    if old_code:
        # what the version before this one did: it committed on the detached head
        git(vault, "add", "-A")
        git(vault, "commit", "-q", "-m", "link: new")
    # the conflict is still there, so nothing goes out, however often it is tried
    for _ in range(2):
        assert not push(vault)
        assert git(vault, "branch", "--show-current") == "main"
        assert git(vault, "status", "--porcelain") == ""
        assert {p.name: p.read_text() for p in vault.glob("*.md")} == {
            "a.md": "from the server", "later.md": "from the server",
            "new [1].md": "written since", "seed.md": "rewritten since",
        }

    # once somebody settles it, everything is published
    elsewhere(tmp_path, remote, "a.md", "from the server")
    assert push(vault)
    assert {"later.md", "new [1].md", "seed.md", "laptop.md"} <= published(remote)
    assert git(remote, "show", "main:seed.md") == "rewritten since"
    assert "old.md" not in published(remote)
