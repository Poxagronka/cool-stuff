"""What a typed word is allowed to mean, and what it is worth once it means it."""

from tglinks.textsearch import (
    MAX_CACHE,
    MAX_TEXT,
    MAX_TOKENS,
    Terms,
    query_tokens,
    tokens,
)


def test_words_are_folded_to_latin():
    # the same brand, typed two ways, has to become one term
    assert tokens("Хока Бонди") == ["hoka", "bondi"]
    assert tokens("Hoka Bondi") == ["hoka", "bondi"]


def test_url_scaffolding_is_not_a_word():
    assert tokens("https://www.arcteryx.com/beta.html") == ["arcteryx", "beta"]


def build(*docs: str) -> Terms:
    terms = Terms()
    for doc in docs:
        terms.add(set(tokens(doc)))
    terms.finish()
    return terms


def test_a_rare_word_counts_for_more_than_a_common_one():
    terms = build(*["jacket"] * 9, "jacket arcteryx")
    assert terms.rarity("arcteryx") > terms.rarity("jacket")


def test_two_letters_are_not_the_start_of_a_word():
    """"ai" is not the start of "airplane"."""
    assert build("ai tools", "airplane pillow").expand("ai") == [("ai", 1.0)]


def test_a_plural_also_reads_as_its_singular():
    found = dict(build("backpack", "backpacks").expand("backpacks"))
    assert found == {"backpacks": 1.0, "backpack": 1.0}
    # and only where a word is left: "glass" is not a plural
    assert dict(build("glass", "glas").expand("glass")) == {"glass": 1.0}


def test_a_typo_is_guessed_even_when_a_longer_word_starts_with_it():
    """"parfume" is perfume, not only the parfumerie it is the start of."""
    found = dict(build("perfume", "parfumerie").expand("parfume"))
    assert found["parfumerie"] == 0.85
    assert found["perfume"] == 0.65


def test_a_folded_word_is_still_not_guessed_at():
    assert build("perfume").expand("parfume", no_guessing=True) == []


def test_the_rarity_is_the_typed_word_not_its_readings():
    """A rare look-alike must not make the reading it brings worth more."""
    terms = build(*["backpack"] * 8, "backpacks")
    assert terms.rarity("backpack") == terms.rarity("backpacks")


def test_a_decomposed_accent_is_the_same_word():
    """A mac pastes "á" as "a" and a mark, and the mark split the word in two."""
    nfd = "Pa\u0301ramo"
    assert tokens(nfd) == tokens("P\u00e1ramo") == ["p\u00e1ramo"]


def test_an_exact_word_beats_the_longer_word_it_starts():
    terms = build("shoe", "shoes", "shoelace")
    found = dict(terms.expand("shoe"))
    assert found["shoe"] == 1.0
    # "shoes" is still offered, just for less: someone typing shoe may want it
    assert 0 < found["shoes"] < 1.0


def test_a_misspelling_still_lands():
    terms = build("arcteryx jacket")
    assert [t for t, _ in terms.expand("arcteryks")] == ["arcteryx"]


def test_guessing_only_happens_when_nothing_matched_outright():
    """A word that exists must not drag its near-spellings in behind it."""
    terms = build("hoka", "hoja")
    assert [t for t, _ in terms.expand("hoka")] == ["hoka"]


def test_a_word_the_vault_has_never_seen_finds_nothing():
    assert build("jacket").expand("quantum") == []


def test_a_wall_of_text_is_read_only_so_far():
    # a novel pasted into the box costs the same as a sentence
    assert len(tokens("word " * 50_000)) == MAX_TOKENS
    assert len(tokens("x" * (MAX_TEXT * 10))) == 1


def test_an_absurd_query_does_not_grow_the_cache_without_end():
    terms = build("jacket arcteryx hoka")
    for n in range(MAX_CACHE + 500):
        terms.expand(f"nonsense{n}")
    assert len(terms.cache) <= MAX_CACHE
    # evicting must not have cost anything a real search relies on
    assert dict(terms.expand("arcteryks")) == {"arcteryx": 0.65}


def test_a_russian_word_does_not_get_guessed_into_an_english_one():
    """"бег" folds to "beg", and the vault's nearest word is "be"."""
    terms = build("things to be continued", "a bag")
    assert terms.expand("beg") == [("be", 0.65)]
    # the same word, marked as folded out of cyrillic, is left unanswered so
    # the search falls through to translating it
    assert terms.expand("beg", no_guessing=True) == []


def test_a_name_folded_out_of_cyrillic_still_matches_itself():
    terms = build("hoka bondi")
    assert terms.expand("hoka", no_guessing=True) == [("hoka", 1.0)]


def test_the_cyrillic_flag_travels_with_the_token():
    assert query_tokens("бег") == [("beg", True)]
    assert query_tokens("running") == [("running", False)]
    assert query_tokens("Хока Bondi") == [("hoka", True), ("bondi", False)]
