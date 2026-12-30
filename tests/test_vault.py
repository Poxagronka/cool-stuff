"""Note names, on a disk that tells cases apart and on one that does not."""

import os
from pathlib import Path

import pytest

from tglinks import vault


def entry(title: str, url: str) -> dict:
    return {"url": url, "domain": "shop.example", "title": title,
            "shared_at": "2026-05-11T10:00:00"}


def notes(root: Path) -> dict[str, str]:
    return {p.name: vault.url_of(p) for p in (root / "links").rglob("*.md")}


@pytest.fixture(params=["as it is", "case-sensitive"])
def disk(request, monkeypatch):
    """The disk of this machine, and the answers of the server's one.

    A mac says yes when it is asked for `SHOES.md` and holds `Shoes.md`. That
    yes hides what linux does with the same two titles.
    """
    if request.param == "case-sensitive":
        monkeypatch.setattr(Path, "exists", lambda self: (
            self.parent.is_dir() and self.name in os.listdir(self.parent)))


def test_a_title_in_another_case_never_takes_a_stranger_s_note(disk, tmp_path):
    first = vault.write(tmp_path, entry("Shoes", "https://shop.example/a"), [])
    second = vault.write(tmp_path, entry("SHOES", "https://shop.example/b"), [])
    assert vault.url_of(first) == "https://shop.example/a"
    assert vault.url_of(second) == "https://shop.example/b"
    # two names for one file on a mac would lose one of them in the next clone
    assert len({name.lower() for name in notes(tmp_path)}) == 2
    # and both keep their names when they are written again
    assert vault.write(tmp_path, entry("Shoes", "https://shop.example/a"), []) == first
    assert vault.write(tmp_path, entry("SHOES", "https://shop.example/b"), []) == second


def test_the_same_link_in_another_case_is_still_one_note(disk, tmp_path):
    vault.write(tmp_path, entry("Gnuhr", "https://gnuhr.com/"), [])
    vault.write(tmp_path, entry("GNUHR", "https://gnuhr.com/"), [])
    assert notes(tmp_path) == {"GNUHR.md": "https://gnuhr.com/"}
