"""Turning what someone typed into terms the index actually holds.

Plain substring matching was the whole of the search, and it is not enough:
"jackets" missed "jacket", "хока" missed "hoka", and a brand in the title
counted for no more than the same word in a passing chat remark. Three things
fix that, none of which need a model or a service:

- every word, in the notes and in the query alike, is folded to latin, so a
  name typed in Cyrillic and the same name written in English meet on one term
- an unknown word is resolved by prefix, then by near-spelling, then by
  substring, each step worth a little less than the one before, so a typo still
  lands and precision still comes first
- rare terms count for more than common ones, so "arcteryx" decides the order
  while "jacket", which half the vault carries, barely moves it
"""

import difflib
import math
import re
import unicodedata

WORD = re.compile(r"[^\W_]+", re.U)

# the parts of a url that say nothing about the thing behind it
NOISE = {"http", "https", "www", "com", "org", "net", "html", "php", "index"}

# this is a search box, not an api. nobody types anywhere near this much, and
# the wordiest note in the vault indexes a couple of hundred words, so neither
# a person nor a note ever meets these. they are here so that a pasted wall of
# text cannot turn one request into thousands of walks over the vocabulary.
MAX_TEXT = 8000
MAX_TOKENS = 500

# a resolved word is remembered so the next query asking the same thing is
# free. misses are worth remembering too, and misses are the unlimited kind:
# left alone the cache grows with every new bit of nonsense typed until the
# index reloads. past the limit the oldest entry makes room.
MAX_CACHE = 2048

# the words of a question that say nothing about what is wanted. they only
# matter where any one word is enough to match: "where to find routes in the
# carpathians" matched 553 of 887 notes on "to", "in" and "the" alone
GLUE = frozenset("""a an and are as at be but by can do does for from has have
how i in is it its me my of on or so some something than that the their there
these this to was were what when where which while who why will with you your
any find looking need want best good show""".split())

# ru and uk, folded the way a person would type the name in latin rather than
# the way a standard would: "х" is the h of hoka, not a kh nobody writes
TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "ґ": "g", "д": "d", "е": "e",
    "ё": "e", "є": "e", "ж": "zh", "з": "z", "и": "i", "і": "i", "ї": "i",
    "й": "i", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p",
    "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "ts",
    "ч": "ch", "ш": "sh", "щ": "sh", "ъ": "", "ы": "y", "ь": "", "э": "e",
    "ю": "yu", "я": "ya",
}


def latin(word: str) -> str:
    return "".join(TRANSLIT.get(ch, ch) for ch in word)


def folded(raw: str) -> bool:
    """Whether folding this word to latin changed anything about it."""
    return any(ch in TRANSLIT for ch in raw)


def query_tokens(text: str) -> list[tuple[str, bool]]:
    """The words of a query, each flagged when it was folded out of cyrillic.

    The flag matters because the folding is a bet. It pays off on a name the
    vault holds in latin — "хока" is hoka — and it produces a meaningless latin
    string out of an ordinary russian word: "бег" becomes "beg", which the vault
    has never heard of. Guessing at a misspelling from there answers with
    whatever happens to be closest, and "be" always is.
    """
    out = []
    # one spelling of "á" for both sides: a mac pastes it as "a" plus a mark,
    # and the mark alone is not a letter, so "páramo" came apart into two words
    text = unicodedata.normalize("NFC", (text or "")[:MAX_TEXT]).lower()
    for raw in WORD.findall(text):
        word = latin(raw)
        if word and word not in NOISE:
            out.append((word, folded(raw)))
            if len(out) >= MAX_TOKENS:
                break
    return out


def singular(word: str) -> str:
    """"backpacks" and "backpack" are one shelf: the trailing s comes off."""
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def tokens(text: str) -> list[str]:
    """The searchable words of a piece of text, folded to latin."""
    return [word for word, _ in query_tokens(text)]


class Terms:
    """Which words the vault holds, how rare each one is, and what a typo meant."""

    def __init__(self) -> None:
        # which notes carry each word, by the order they were added
        self.notes: dict[str, list[int]] = {}
        self.df: dict[str, int] = {}
        self.total = 0
        self.vocab: list[str] = []
        self.cache: dict[tuple[str, bool], tuple[list[tuple[str, float]], float]] = {}

    def add(self, words: set[str]) -> None:
        for word in words:
            self.notes.setdefault(word, []).append(self.total)
        self.total += 1

    def finish(self) -> None:
        self.df = {word: len(held) for word, held in self.notes.items()}
        self.vocab = sorted(self.df)
        self.cache = {}

    def expand(self, word: str, no_guessing: bool = False) -> list[tuple[str, float]]:
        """Terms this word could mean, best first, each with what it is worth."""
        return self.reading(word, no_guessing)[0]

    def rarity(self, word: str, no_guessing: bool = False) -> float:
        """How much this typed word says, over every note any reading of it reaches."""
        return self.reading(word, no_guessing)[1]

    def reading(self, word: str, no_guessing: bool = False) -> tuple[list[tuple[str, float]], float]:
        """What the word could mean, and how rare the typed word is.

        Exact is worth all of it, and so is the singular of a plural. A longer
        word starting the same way is nearly as good ("shoe" wanting "shoes"),
        but only from three letters on: "ai" is not the start of "airplane".
        A word the vault does not hold is guessed at as a misspelling even when
        some longer word starts with it ("parfume" is perfume, not only
        parfumerie), and only when nothing else answers is it looked for buried
        inside another word.

        The rarity belongs to the typed word, not to each reading: a word in
        two notes and a word in two hundred are both what "backpack" may mean,
        but the exact one must not lose to a rare look-alike. So it is counted
        over the notes holding any reading, and the reading's own quality
        decides between them.

        `no_guessing` is for a word folded out of another alphabet. Exact and
        prefix still hold there — "хока" is hoka, and "куртк" is the kurtka a
        russian caption left in the vault — but a misspelling is not something
        the typist can be said to have made about a string they never wrote.
        Guessing anyway answers "бег" with "be"; answering nothing instead is
        what lets the search fall back to translating the word.
        """
        found = self.cache.get((word, no_guessing))
        if found is not None:
            return found
        out: dict[str, float] = {}
        base = singular(word)
        for exact in (word, base):
            if exact in self.df:
                out[exact] = 1.0
        if len(base) >= 3:
            for term in self.vocab:
                if len(term) > len(base) and term.startswith(base):
                    out.setdefault(term, 0.85)
        if not no_guessing and word not in self.df and base not in self.df:
            for term in difflib.get_close_matches(word, self.vocab, n=6, cutoff=0.8):
                out.setdefault(term, 0.65)
            if not out:
                for term in self.vocab:
                    if word in term:
                        out.setdefault(term, 0.5)
        ranked = sorted(out.items(), key=lambda kv: (-kv[1], kv[0]))[:24]
        held = set().union(*(self.notes[term] for term, _ in ranked))
        found = ranked, math.log(1 + self.total / max(1, len(held)))
        if len(self.cache) >= MAX_CACHE:
            del self.cache[next(iter(self.cache))]
        self.cache[(word, no_guessing)] = found
        return found
