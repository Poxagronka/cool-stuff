"""The free translation step. The network is never touched here."""

import asyncio
from datetime import date

import httpx
import pytest

from tglinks import translate


@pytest.fixture
def serve(monkeypatch):
    """Point httpx at a canned answer instead of the internet."""
    def install(handler):
        original = httpx.AsyncClient

        class Client(original):
            def __init__(self, **kw):
                kw.pop("timeout", None)
                super().__init__(transport=httpx.MockTransport(handler), **kw)

        monkeypatch.setattr(httpx, "AsyncClient", Client)
    return install


def answer(text: str, status: int = 200, quota: bool = False):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={
            "responseData": {"translatedText": text},
            "responseStatus": status,
            "quotaFinished": quota,
        })
    return handler


def english_of(text: str, when: date | None = None, **kw) -> str:
    return asyncio.run(translate.Translator(**kw).to_english(text, when))


@pytest.mark.parametrize("text", ["", "  "])
def test_nothing_costs_nothing(text):
    t = translate.Translator()
    assert asyncio.run(t.to_english(text)) == ""
    assert t.spent == 0


@pytest.mark.parametrize("text", ["women\u2019s jacket", "\u2019", "a \u2013 b \u20ac5", "\U0001f600"])
def test_punctuation_and_emoji_are_not_another_language(text):
    """Only a letter past latin is worth a round trip."""
    assert translate.foreign(text) is False


@pytest.mark.parametrize("text", ["обувь", "鞋", "παπούτσια"])
def test_another_alphabet_is_foreign(text):
    assert translate.foreign(text) is True


def test_a_russian_question_comes_back_in_english(serve):
    serve(answer("something warm for the winter"))
    assert english_of("что-нибудь тёплое на зиму") == "something warm for the winter"


def test_the_budget_runs_out_and_returns_the_next_day(serve):
    serve(answer("shoes"))
    t = translate.Translator(daily_chars=12)
    day = date(2026, 8, 2)
    assert asyncio.run(t.to_english("обувь", day)) == "shoes"
    assert asyncio.run(t.to_english("обувь", day)) == "shoes"
    # a third would go over twelve characters, and that says nothing about
    # the word, so it is not an answer
    assert asyncio.run(t.to_english("обувь", day)) is None
    assert asyncio.run(t.to_english("обувь", date(2026, 8, 3))) == "shoes"


def test_a_reply_still_in_another_alphabet_recognised_nothing(serve):
    """A real answer, and a miss: it hands the question on to the model."""
    serve(answer("обувь"))
    assert english_of("обувь") == ""


@pytest.mark.parametrize("reply", [
    answer("shoes", quota=True),      # the day's free translations are gone
    answer("", status=403),           # the service said no
])
def test_a_refusal_is_no_answer_at_all(serve, reply):
    serve(reply)
    assert english_of("обувь") is None


@pytest.mark.parametrize("trouble", [httpx.ConnectError("no route"), httpx.ReadTimeout("slow")])
def test_a_dead_service_is_not_an_error(serve, trouble):
    def blow_up(request: httpx.Request) -> httpx.Response:
        raise trouble
    serve(blow_up)
    assert english_of("обувь") is None
