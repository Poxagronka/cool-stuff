"""The search box and the question route: when they translate, and what they keep."""

import asyncio
from types import SimpleNamespace

import pytest

from tglinks import app as app_module
from tglinks import portal, vault


@pytest.fixture
def index(tmp_path, monkeypatch):
    for n, (title, tag) in enumerate([("Hoka Running Shoe", "gear"),
                                      ("Shell Jacket", "rain")]):
        vault.write(tmp_path, {
            "url": f"https://example.com/{n}", "domain": "example.com", "title": title,
            "description": "", "category": "clothing", "tags": [tag],
            "shared_at": f"2024-01-0{n + 1}T10:00:00",
        }, [])
    built = portal.Index(tmp_path)
    built.load()
    app_module.app.state.index = built
    monkeypatch.setattr(app_module, "_english", {})
    return built


@pytest.fixture
def translator(monkeypatch):
    """The free translator, answering from a list and counting what it was asked."""
    asked: list[str] = []
    replies: list[str | None] = []

    async def to_english(text: str) -> str | None:
        asked.append(text)
        return replies.pop(0) if replies else ""

    monkeypatch.setattr(app_module._translator, "to_english", to_english)
    return SimpleNamespace(asked=asked, replies=replies)


def box(index: portal.Index, q: str) -> tuple[list[str], str]:
    hits, english = asyncio.run(app_module.both_alphabets(index, q, "", []))
    return [i.title for i in hits], english


def test_a_latin_word_the_vault_does_not_know_is_translated(index, translator):
    """"laufschuhe" is german, and latin letters said nothing about that."""
    translator.replies.append("running shoes")
    assert box(index, "Laufschuhe") == (["Hoka Running Shoe"], "running shoes")
    assert translator.asked == ["Laufschuhe"]


def test_a_word_the_vault_knows_costs_no_translation(index, translator):
    assert box(index, "running")[0] == ["Hoka Running Shoe"]
    assert translator.asked == []


def test_a_translated_phrase_needs_only_some_of_its_words(index, translator):
    translator.replies.append("fast shoes for running")
    assert box(index, "schnelle Laufschuhe")[0] == ["Hoka Running Shoe"]


def test_a_timeout_is_not_remembered(index, translator):
    translator.replies.extend([None, "running shoes"])
    assert box(index, "Laufschuhe") == ([], "")
    # the next keystroke asks again, and this time it is answered
    assert box(index, "Laufschuhe") == (["Hoka Running Shoe"], "running shoes")
    # and the answer is the one remembered
    assert box(index, "Laufschuhe")[1] == "running shoes"
    assert translator.asked == ["Laufschuhe", "Laufschuhe"]


def test_a_card_hidden_during_the_translation_does_not_come_back(index, monkeypatch):
    async def to_english(text: str) -> str:
        index.set_hidden({"https://example.com/0"})
        return "running shoes"

    monkeypatch.setattr(app_module._translator, "to_english", to_english)
    assert box(index, "хока") == ([], "running shoes")


class Question:
    headers: dict = {}
    client = None

    def __init__(self, text: str) -> None:
        self.text = text

    async def json(self) -> dict:
        return {"q": self.text}


def test_the_model_s_category_and_tag_are_not_applied(index, monkeypatch):
    """A guessed tag that matched one note used to hide every other answer."""
    async def plan(question, tags):
        return {"query": "jacket shoe", "category": "clothing", "tag": "gear",
                "reply": "Looking for"}

    monkeypatch.setattr(app_module._asker, "plan", plan)
    found = asyncio.run(app_module.ask_endpoint(Question("a jacket or a shoe")))
    assert sorted(i["title"] for i in found["items"]) == ["Hoka Running Shoe", "Shell Jacket"]


def test_a_word_still_being_typed_costs_no_translation(index, translator):
    """"ja" is the start of "jacket" on its way, not a foreign word."""
    box(index, "shell ja")
    box(index, "shell jac")
    assert translator.asked == []
