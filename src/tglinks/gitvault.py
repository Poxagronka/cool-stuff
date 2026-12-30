"""Keeps the vault repo in sync from the server side.

The fly machine clones the vault, appends notes and pushes. Obsidian on the
laptop pulls via the Obsidian Git plugin. No inbound access needed.
"""

import asyncio
import logging
import os
import stat
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from . import hidden
from .config import VAULT_REPO

log = logging.getLogger(__name__)

AUTHOR = ("tg-links-bot", "bot@users.noreply.github.com")

KEY_PATH = Path(os.getenv("SSH_KEY_PATH", "/data/.ssh/id_ed25519"))


def install_ssh_key(private_key: str) -> str:
    """Write the deploy key to disk and return a GIT_SSH_COMMAND using it.

    A deploy key is scoped to a single repository, unlike a personal token.
    """
    if not private_key:
        return ""
    KEY_PATH.parent.mkdir(parents=True, exist_ok=True)
    body = private_key.replace("\\n", "\n").strip() + "\n"
    KEY_PATH.write_text(body)
    KEY_PATH.chmod(stat.S_IRUSR | stat.S_IWUSR)
    return (
        f"ssh -i {KEY_PATH} -o IdentitiesOnly=yes"
        " -o StrictHostKeyChecking=accept-new"
        f" -o UserKnownHostsFile={KEY_PATH.parent / 'known_hosts'}"
    )


def authed_remote(repo_url: str, token: str) -> str:
    """Inject the token into an https remote so pushes need no interaction."""
    if not token or not repo_url.startswith("https://"):
        return repo_url
    parts = urlsplit(repo_url)
    return urlunsplit((parts.scheme, f"x-access-token:{token}@{parts.netloc}",
                       parts.path, parts.query, parts.fragment))


def _env() -> dict:
    env = dict(os.environ)
    ssh_cmd = env.get("GIT_SSH_COMMAND", "")
    if ssh_cmd:
        env["GIT_SSH_COMMAND"] = ssh_cmd
    env.setdefault("GIT_TERMINAL_PROMPT", "0")
    return env


async def _git(root: Path, *args: str) -> tuple[int, str]:
    proc = await asyncio.create_subprocess_exec(
        "git", "-C", str(root), *args,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        env=_env(),
    )
    out, _ = await proc.communicate()
    return proc.returncode, out.decode(errors="replace").strip()


async def ensure_clone(root: Path, repo_url: str, token: str) -> bool:
    remote = authed_remote(repo_url, token)
    if (root / ".git").exists():
        code, out = await _git(root, "remote", "set-url", "origin", remote)
        if code:
            log.warning("git remote set-url failed: %s", out)
        # notes edited elsewhere (a regeneration run on a laptop) only reach the
        # machine through a pull. failing here is not fatal: the clone on disk
        # is still a working vault
        code, out = await _git(root, "pull", "--ff-only")
        if code:
            log.warning("git pull failed: %s", out)
        return True

    root.parent.mkdir(parents=True, exist_ok=True)
    proc = await asyncio.create_subprocess_exec(
        "git", "clone", "--depth", "1", remote, str(root),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        env=_env(),
    )
    out, _ = await proc.communicate()
    if proc.returncode:
        log.error("git clone failed: %s", out.decode(errors="replace")[:400])
        return False
    return True


async def _close_rebase(root: Path) -> bool:
    """Get out of a rebase that a killed process left open, with every note kept.

    An abort would put the old tip of the branch over the disk, and the notes
    written since, committed on the detached head or not, would be gone. So the
    branch is taken up again under the files as they are. Only two kinds go back
    to what the branch has: a file that is just what the remote had, because our
    own change of it was still waiting to be replayed, and a file with conflict
    marks in it. Killed halfway, it can be done again from the start.
    """
    state = next((path for name in ("rebase-merge", "rebase-apply")
                  if (path := root / ".git" / name).is_dir()), None)
    if state is None:
        return True
    log.warning("a rebase was left open, going back to the branch")

    async def names(*args: str) -> set[str]:
        code, out = await _git(root, *args)
        # grep says 1 when it found nothing
        if code > (args[0] == "grep"):
            raise OSError(out[:300])
        return set(out.split("\0")) - {""}

    try:
        branch = (state / "head-name").read_text().strip()
        onto = (state / "onto").read_text().strip()
        await names("add", "-A")
        diff = ("diff", "--cached", "--name-only", "--no-renames", "-z")
        changed = await names(*diff, branch)
        marked = await names("grep", "--cached", "-l", "-z", "-e", "^<<<<<<< ")
        back = changed - await names(*diff, onto) | changed & marked
        await names("symbolic-ref", "HEAD", branch)
        if back:
            await names("--literal-pathspecs", "restore", "--source=HEAD", "--staged",
                        "--worktree", "--", *sorted(back))
        await names("rebase", "--quit")
    except OSError as err:
        log.error("the open rebase stays: %s", err)
        return False
    return True


async def commit_push(root: Path, message: str) -> bool:
    """Commit whatever changed and push, rebasing once on rejection.

    A clean tree is not a published one: an earlier commit whose push failed
    is still here, and it goes out now.
    """
    await _git(root, "config", "user.name", AUTHOR[0])
    await _git(root, "config", "user.email", AUTHOR[1])

    if not await _close_rebase(root):
        return False
    code, _ = await _git(root, "add", "-A")
    if code:
        return False

    code, out = await _git(root, "status", "--porcelain")
    if out:
        code, out = await _git(root, "commit", "-m", message)
        if code:
            log.warning("git commit failed: %s", out[:300])
            return False
    else:
        code, ahead = await _git(root, "rev-list", "--count", "@{upstream}..HEAD")
        if code == 0 and ahead == "0":
            return True

    code, out = await _git(root, "push", "origin", "HEAD")
    if code == 0:
        return True

    log.info("push rejected, rebasing: %s", out[:200])
    code, out = await _git(root, "pull", "--rebase", "--autostash", "origin", "HEAD")
    if code:
        log.error("rebase failed: %s", out[:300])
        # left half done, the next `add -A` would take the conflict markers
        # for the text of a note
        await _git(root, "rebase", "--abort")
        return False
    code, out = await _git(root, "push", "origin", "HEAD")
    if code:
        log.error("push failed after rebase: %s", out[:300])
    return code == 0


async def publish(state, kind: str, names: list[str]) -> None:
    """The notes on disk changed: show it on the site and send it to the repo."""
    state.index.set_hidden(hidden.all_urls(state.conn))
    if VAULT_REPO:
        await commit_push(state.vault, f"{kind}: {', '.join(names[:3])}")
