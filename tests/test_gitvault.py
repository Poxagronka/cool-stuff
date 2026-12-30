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
