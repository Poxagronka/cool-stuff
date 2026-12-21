# Model providers — what was measured

Measured 2026-08-02 against the real vault (374 notes) and the real `links.db`,
with `scripts/bench_llm.py`.

## Search: a question turned into search words

Fourteen questions in Russian, Ukrainian and English; the target note has to
land in the top five. `--pause 13` between requests, so the numbers are the
models and not the rate limits.

| model | found | failed | s/question |
|---|---|---|---|
| anthropic/claude-haiku-4-5 | 13/14 | 0 | 1.53 |
| groq/openai/gpt-oss-120b | 12/14 | 0 | 0.71 |
| groq/llama-3.3-70b-versatile | 12/14 | 0 | 0.30 |
| gemini/gemini-3.6-flash | 5/14 | 9 | 6.40 |

The one question every model misses — «обзор кофемашины» — is a gap in the
index, not in the models: that note has no keywords.

## Sort: a link turned into a note

Eight real links, six checks each (category not `misc`, title ≤ 60 chars,
description ≥ 40 chars, no Cyrillic in the English fields, ≥ 6 keywords,
kebab-case tags).

| model | points | failed | s/link |
|---|---|---|---|
| groq/llama-3.3-70b-versatile | 46/48 | 0 | 0.52 |
| gemini/gemini-3.5-flash-lite | 46/48 | 0 | 0.81 |
| groq/openai/gpt-oss-120b | 45/48 | 0 | 0.92 |
| anthropic/claude-sonnet-5 | 45/48 | 0 | 3.56 |
| anthropic/claude-haiku-4-5 | 45/48 | 0 | 2.40 |
| gemini/gemini-3.6-flash | 40/48 | 1 | 24.10 |

Sonnet first scored 37/48 with zero keywords on seven of eight links. That was
our bug, not the model's — see models R5.

## What each provider actually does

- **Groq** is the one to build on. Free tier, no card, and it returns its own
  limits in the response headers. Fastest of everything tested, including the
  paid models. The August figure of 1000 req/day for `openai/gpt-oss-120b` is
  stale: see the December section below, it is 100.
- **Groq's real ceiling is tokens per day, not requests** (2026-08-05). The
  headers advertise 1000 req/day and 12000 tok/min; what actually stops the work
  is `on_demand` **100000 tokens per day** on `llama-3.3-70b-versatile`. The
  retag of 895 notes at roughly 1.6k tokens each spent it inside the first
  sixty-odd notes, and every one after that was served by Gemini — with no sign
  of it anywhere until `llm.call` started logging who answered (R9). A
  vault-wide job is a Gemini job whether or not the chain says so.
- **`llama-3.1-8b-instant` cannot be used despite its 14400/day.** Asked for an
  English query it returns «теплое зимнее». It does not translate.
- **`qwen/qwen3.6-27b` on Groq could not be used** in August: HTTP 400
  `tool_use_failed`, because it emitted a `<tool_call>` text block instead of a
  function call. Its successor `qwen/qwen3.8-27b` can: see December below.
- **Gemini's free tier is only 3.x now.** On a fresh key `gemini-2.5-flash-lite`
  is 404 "no longer available to new users" and `gemini-2.0-flash-lite` is 429
  with "limit: 0". `gemini-3.5-flash-lite` works and sorts as well as anything.
  `gemini-3.6-flash` 429s after roughly six requests and read-times-out at 24s,
  which rules it out for the search box.
- **Cerebras is not free on this account.** All three models answer HTTP 402
  `payment_required`. Kept in the provider registry, kept out of the chains.

## The chains this produced (August, superseded below)

- `SEARCH_CHAIN`: groq gpt-oss-120b → anthropic haiku
- `SORT_CHAIN`: groq gpt-oss-120b → gemini 3.5-flash-lite → anthropic sonnet
- `TRIAGE_CHAIN`: groq gpt-oss-120b → gemini 3.5-flash-lite → anthropic haiku

Groq retired `llama-3.3-70b-versatile` (2026-09-14): it answers HTTP 404 "does
not exist or you do not have access to it", and it is gone from Groq's
`/openai/v1/models` list, where `openai/gpt-oss-120b` is still active. Every
chain had it first, so every call paid a 404 before falling through. It was
replaced by `gpt-oss-120b`, which scored 45/48 against llama's 46/48 above.

At roughly 400 links and a few hundred questions a month the whole thing runs
inside the free allowances, and Anthropic is only reached on a bad day.

## December 2026 (verified 2026-12-21, search audit)

- **`openai/gpt-oss-120b` on Groq is 100 requests a day**, not 1000. Seen in
  the response headers and on console.groq.com/docs/rate-limits. All three
  chains used to start with it, so one bucket served the box, sorting and
  triage together.
- **`qwen/qwen3.8-27b` on Groq works**: 14/14 forced tool calls, with its own
  100 requests a day. `openai/gpt-oss-20b` failed 8 of 14 and is not used.
- **`gemini-3.5-flash-lite`** is live and free, with no announced shutdown date.
- **Cerebras** still answers 402 `payment_required`.
- **Anthropic** answered 401 on 2026-12-21. The user chose not to replace the
  key and removed Anthropic from every default chain. The adapter stays in
  `llm.py` for an env override.
- **MyMemory**: 53 of 56 live translations were usable, about 0.5 s each.
- `gpt-oss-120b` sometimes spends more than 400 output tokens on reasoning
  before the call: `ハイキング用のバックパック` gave HTTP 400 at 400. The search
  asks for 1024.

The chains now, free providers only, three separate buckets each:

- `SEARCH_CHAIN`: groq gpt-oss-120b → groq qwen3.8-27b → gemini 3.5-flash-lite.
  With all three out the question is searched as it was typed.
- `SORT_CHAIN`: gemini 3.5-flash-lite → groq gpt-oss-120b → groq qwen3.8-27b.
  Gemini goes first so Groq's 100 a day stay for the search box. With all three
  out the note is written with the fallback fields (`categorize.FALLBACK`).
- `TRIAGE_CHAIN`: same order as sort. With all three out the link gets no
  verdict and is marked `skipped` (models R6): it is not published, and it is
  not retried either.
