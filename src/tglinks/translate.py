"""The cheap half of multilingual search.

Everything in the collection is written in english, so a question in Russian or
Ukrainian has to become english before it can match anything. Haiku does that
well but costs a call; MyMemory does the easy cases for nothing. So the free
one goes first, under a daily budget, and the model is the fallback rather than
the default.

Quality is not traded away for the saving: a free translation is literal and
carries no synonyms, so it is only accepted when it actually finds something.
An empty result means the question goes on to Haiku, which knows to widen it.

MyMemory is free and keyless: about 5000 characters a day per address, ten
times that if an email address is sent along. Lingva, the obvious open-source
alternative, was tried first — every public instance either returned 500 or sat
behind a challenge page.
"""

import asyncio
import logging
import os
import unicodedata
from datetime import date

import httpx

log = logging.getLogger("tglinks")

API_URL = "https://api.mymemory.translated.net/get"
# their ceiling is 5000 characters a day anonymously and 50000 with an email on
# the request; we stay under whichever applies rather than find out by being
# cut off in the middle of someone's search
EMAIL = os.getenv("TRANSLATE_EMAIL", "")
DAILY_CHARS = int(os.getenv("TRANSLATE_DAILY_CHARS", "40000" if EMAIL else "4000"))
# the box waits on this, so a slow day at mymemory must not hold a keystroke
TIMEOUT = float(os.getenv("TRANSLATE_TIMEOUT", "2"))


def foreign(text: str) -> bool:
    """Whether a letter past latin extended-b is in it: cyrillic, greek, cjk.

    Only letters count. A curly apostrophe, a dash, a euro sign or an emoji is
    not another language, and "women’s jacket" is not worth a round trip.
    """
    return any(
        ord(ch) > 0x24F and unicodedata.category(ch).startswith("L")
        for ch in text or ""
    )


class Translator:
    """Free translations until the day's characters run out."""

    def __init__(self, daily_chars: int = DAILY_CHARS, email: str = EMAIL) -> None:
        self.daily_chars = daily_chars
        self.email = email
        self.day = date.min
        self.spent = 0
        self.lock = asyncio.Lock()

    async def take(self, cost: int, today: date) -> bool:
        """Characters out of today's budget, or nothing when it is spent."""
        async with self.lock:
            if today != self.day:
                self.day, self.spent = today, 0
            if self.spent + cost > self.daily_chars:
                return False
            self.spent += cost
            return True

    async def to_english(self, text: str, today: date | None = None) -> str | None:
        """The english of it, "" when it recognised nothing, None when it could not answer.

        The two misses differ for whoever remembers the answer: "nothing
        recognised" holds tomorrow as well, a timeout or a spent budget does not.
        """
        text = (text or "").strip()[:200]
        if not text:
            return ""
        if not await self.take(len(text), today or date.today()):
            return None
        params = {"q": text, "langpair": "Autodetect|en"}
        if self.email:
            params["de"] = self.email
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT) as client:
                resp = await client.get(API_URL, params=params)
                resp.raise_for_status()
                data = resp.json()
            status = int(data.get("responseStatus", 0))
            if data.get("quotaFinished") or status != 200:
                log.info("free translation refused: status %s", status)
                return None
            out = str(data["responseData"]["translatedText"] or "").strip()
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as err:
            # the class only: an http error carries the url, and the url the query
            log.info("free translation unavailable: %s", type(err).__name__)
            return None
        # unchanged text means it recognised nothing, and text still in another
        # alphabet means it did not reach english. both are a miss
        if out.lower() == text.lower() or foreign(out):
            return ""
        return out[:200]
