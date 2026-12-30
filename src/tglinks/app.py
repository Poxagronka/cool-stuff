"""Telegram webhook service. Runs on fly.io, sleeps between messages."""

import asyncio
import contextlib
import hmac
import logging
import os
from pathlib import Path

import httpx
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from . import (
    accounts, ask, authweb, boards, boardweb, brand, coverroutes, covers, db,
    gitvault, hidden, pipeline, portal, saved, translate, urls, vault, web,
    wishes, wishpics, wishroutes, wishweb,
)
from .config import (
    DB_PATH, GITHUB_TOKEN, SSH_KEY, TG_BOT_TOKEN, TG_CHAT, VAULT_PATH, VAULT_REPO,
)
from .httpin import address, fields, json_body, scheme, site_root

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
# httpx logs every request url at info, and a translation's url is the query
# someone typed into the box
for _chatty in ("httpx", "httpcore"):
    logging.getLogger(_chatty).setLevel(logging.WARNING)
log = logging.getLogger("tglinks")

# telegram signs webhook calls with this header when setWebhook set a secret
SECRET = os.getenv("WEBHOOK_SECRET", "")

app = FastAPI(title="cool-stuff")
_lock = asyncio.Lock()
# a wish writes notes too, and it has to stand in the same line
app.state.writes = _lock
_asker = ask.Asker()
_limiter = ask.Limiter()
# a password is worth guessing at, a question is not, so the door is stricter
_tries = ask.Limiter(per_minute=8)
_translator = translate.Translator()

# telegram's reaction api takes a literal emoji string, so these are escaped
# codepoints rather than characters: eyes = seen, writing hand = note created
REACT_SEEN = "\U0001f440"
REACT_SAVED = "\u270d"


@app.on_event("startup")
async def startup() -> None:
    if not SECRET:
        # without it there is nothing to tell telegram apart from anyone else
        # who found the url, and /webhook writes notes. refuse to run at all
        raise RuntimeError("WEBHOOK_SECRET is not set")
    if not TG_CHAT:
        # every update would then come from an unknown chat and be dropped
        raise RuntimeError("TG_CHAT is not set")
    app.state.conn = db.connect(DB_PATH)
    accounts.setup(app.state.conn)
    hidden.setup(app.state.conn)
    boards.setup(app.state.conn)
    wishes.setup(app.state.conn)
    root = Path(VAULT_PATH)
    ssh_cmd = gitvault.install_ssh_key(SSH_KEY)
    if ssh_cmd:
        os.environ["GIT_SSH_COMMAND"] = ssh_cmd
    if VAULT_REPO:
        ok = await gitvault.ensure_clone(root, VAULT_REPO, GITHUB_TOKEN)
        log.info("vault clone: %s", "ok" if ok else "failed")
    vault.scaffold(root)
    app.state.vault = root
    # the hidden set is read with the vault and lives on the index, which filters at parse
    # time: the results, the counts and the tag web are all built from what the
    # index kept, so none of them can forget to leave a hidden card out
    app.state.index = portal.Index(root, hidden.all_urls(app.state.conn))
    log.info("portal index: %s notes", app.state.index.load())
    # the machine has just woken up, which is the only moment a pull can
    # happen at all. off the critical path: booting must not wait on telegram,
    # and the reference is kept because a bare task can be collected mid-run
    app.state.pull = asyncio.create_task(sweep())


# telegram posts here and nobody is logged in for it, and /b/<token> is one
# public board for whoever holds its link. /w/<token> is a wishlist: a guest
# reads and reserves on a public one, and its handlers turn everyone but the
# owner away from a private one themselves. /static is the script and the style
# of that page and holds nothing of anybody's. the rest of the door is shut,
# including every api route the page itself calls
OPEN_PATHS = ("/webhook", "/health", "/join", "/signin", "/favicon.svg", "/b", "/w", "/static")


class Fresh(StaticFiles):
    """Static files the browser asks about every time: the names carry no version."""

    def file_response(self, *args, **kwargs) -> Response:
        response = super().file_response(*args, **kwargs)
        response.headers["cache-control"] = "no-cache"
        return response


def coast_files(folder: Path) -> Fresh:
    """A coast is its own land. The rest of the scene, and the worker, is asked for
    beside it and comes from the engine that all the coasts share."""
    files = Fresh(directory=folder)
    files.all_directories.append(folder.parent / "engine")
    return files


STATIC = Path(__file__).parent / "static"
for land in (STATIC / "wish" / "scenes").glob("*/scene-coast.js"):
    app.mount(f"/static/wish/scenes/{land.parent.name}", coast_files(land.parent))
app.mount("/static", Fresh(directory=STATIC))
app.include_router(wishroutes.router)
app.include_router(coverroutes.router)


@app.middleware("http")
async def gate(request: Request, call_next):
    path = request.url.path
    if any(path == p or path.startswith(p + "/") for p in OPEN_PATHS):
        return await call_next(request)
    who = accounts.whoami(app.state.conn, request.cookies.get(accounts.COOKIE, ""))
    if not who:
        if path.startswith("/api/"):
            return JSONResponse({"detail": "invite only"}, status_code=401)
        return HTMLResponse(authweb.locked(), status_code=403)
    request.state.account = who
    return await call_next(request)


def remember(request: Request, response: Response, token: str) -> Response:
    # secure only where it can be honoured: on plain http (a local run) the
    # browser would drop the cookie and nobody could ever log in
    https = scheme(request) == "https"
    response.set_cookie(
        accounts.COOKIE, token, max_age=accounts.SESSION_DAYS * 86400,
        httponly=True, samesite="lax", secure=https, path="/",
    )
    return response


@app.get("/join/{code}", response_class=HTMLResponse)
async def join_page(code: str) -> HTMLResponse:
    if not accounts.open_invite(app.state.conn, code):
        return HTMLResponse(authweb.dead_invite(), status_code=410)
    return HTMLResponse(authweb.join_form(code))


@app.post("/join/{code}")
async def join_submit(code: str, request: Request) -> Response:
    form = await fields(request)
    name = form.get("name", [""])[0]
    made = accounts.join(app.state.conn, code, name, form.get("password", [""])[0])
    if isinstance(made, str):
        if made == "dead":
            return HTMLResponse(authweb.dead_invite(), status_code=410)
        return HTMLResponse(authweb.join_form(code, made, name), status_code=400)
    _, token = made
    return remember(request, RedirectResponse("/", status_code=303), token)


@app.post("/signin")
async def signin(request: Request) -> Response:
    """Name and password, the ordinary way back in."""
    who = address(request)
    if not await _tries.allow(who, asyncio.get_running_loop().time()):
        return HTMLResponse(
            authweb.locked("Too many attempts. Wait a minute."), status_code=429
        )
    form = await fields(request)
    token = accounts.sign_in(
        app.state.conn, form.get("name", [""])[0], form.get("password", [""])[0]
    )
    if not token:
        # which of the two was wrong is not said on purpose
        return HTMLResponse(authweb.locked("Wrong name or password."), status_code=403)
    return remember(request, RedirectResponse("/", status_code=303), token)


@app.get("/signin", response_class=HTMLResponse)
async def signin_page() -> HTMLResponse:
    return HTMLResponse(authweb.locked())


def admin_or_403(request: Request):
    """The account behind this request, if it is allowed to hide anything.

    The flag is read off the row the session loaded, so the answer comes from
    the database and not from anything the browser sent. Every route that can
    change what other people see goes through here — a page that does not draw
    the button is not a check.
    """
    account = getattr(request.state, "account", None)
    if not accounts.is_admin(account):
        raise HTTPException(status_code=403, detail="not yours to hide")
    return account


def buried_cards() -> list[tuple[str, str]]:
    """Every hidden url with the title of its note, newest hide first.

    The database knows the urls and the vault knows what they are called, so
    the two are joined here. A url whose note has since been deleted keeps its
    row and simply has no title.
    """
    named = {item.url: item.title for item in app.state.index.buried}
    return [(row["url"], named.get(row["url"], "")) for row in hidden.rows(app.state.conn)]


def reread_hidden() -> None:
    """The hidden set changed, so the index is built again through the new one."""
    app.state.index.set_hidden(hidden.all_urls(app.state.conn))


@app.get("/me", response_class=HTMLResponse)
async def me(request: Request) -> HTMLResponse:
    account = request.state.account
    return HTMLResponse(authweb.profile(
        account, accounts.invites_of(app.state.conn, account["id"]), site_root(request),
        hidden=buried_cards() if accounts.is_admin(account) else None,
    ))


@app.post("/api/hide")
async def hide_card(request: Request) -> dict:
    """Take one card off the site, for everybody including whoever asked."""
    account = admin_or_403(request)
    payload = await request.json()
    if not hidden.hide(app.state.conn, str(payload.get("url") or ""), account["id"]):
        raise HTTPException(status_code=400, detail="that is not a url")
    reread_hidden()
    return {"ok": True}


@app.post("/me/unhide")
async def unhide_card(request: Request) -> Response:
    admin_or_403(request)
    form = await fields(request)
    hidden.unhide(app.state.conn, form.get("url", [""])[0])
    reread_hidden()
    return RedirectResponse("/me", status_code=303)


@app.post("/me/invite")
async def new_invite(request: Request) -> Response:
    account = request.state.account
    if accounts.mint(app.state.conn, account["id"]) is None:
        return HTMLResponse(authweb.profile(
            account, accounts.invites_of(app.state.conn, account["id"]), site_root(request),
            f"You already have {accounts.UNUSED_LIMIT} invites waiting to be used.",
            hidden=buried_cards() if accounts.is_admin(account) else None,
        ), status_code=429)
    return RedirectResponse("/me", status_code=303)


@app.post("/me/password")
async def change_password(request: Request) -> Response:
    account = request.state.account
    token = request.cookies.get(accounts.COOKIE, "")
    form = await fields(request)
    trouble = accounts.set_password(
        app.state.conn, account["id"], form.get("password", [""])[0], keep=token
    )
    return HTMLResponse(authweb.profile(
        account, accounts.invites_of(app.state.conn, account["id"]), site_root(request),
        error=trouble, said="" if trouble else "Changed. Other devices are signed out.",
        hidden=buried_cards() if accounts.is_admin(account) else None,
    ), status_code=400 if trouble else 200)


def visible_url(raw) -> str:
    """The url if a card on the site still carries it, else empty.

    Boards resolve through the visible index only, so a hidden card or a url
    nobody ever posted cannot be put on one.
    """
    url = hidden.clean_url(raw)
    return url if url in app.state.index.by_url else ""


def board_json(row, has: set[int]) -> dict:
    return {"id": row["id"], "name": row["name"], "public": bool(row["public"]),
            "count": row["count"], "has": row["id"] in has}


@app.get("/api/boards")
async def my_boards(request: Request, url: str = "") -> list[dict]:
    """The viewer's boards for the save menu, each saying whether it holds the url."""
    me = request.state.account["id"]
    has = boards.holding(app.state.conn, me, url) if url else set()
    return [board_json(row, has)
            for row in boards.boards_of(app.state.conn, me, only_public=False)]


@app.post("/api/boards")
async def new_board_api(request: Request) -> dict:
    """A new private board, with the card already on it when one is given."""
    me = request.state.account["id"]
    payload = await json_body(request)
    row = boards.create(app.state.conn, me, str(payload.get("name") or ""))
    if row is None:
        raise HTTPException(status_code=400, detail="The name is taken or empty, "
                            "or there are too many boards.")
    url = visible_url(payload.get("url"))
    if url:
        boards.toggle_pin(app.state.conn, me, row["id"], url)
    return {"id": row["id"], "name": row["name"], "public": False,
            "count": 1 if url else 0, "has": bool(url)}


@app.post("/api/pin")
async def pin_card(request: Request) -> dict:
    """Put a card on one of your boards, or take it off."""
    payload = await json_body(request)
    url = visible_url(payload.get("url"))
    try:
        board_id = int(payload.get("board"))
    except (TypeError, ValueError, OverflowError):
        board_id = 0
    # sqlite holds 64 bits, and a bigger id is no board at all
    if not 0 < board_id < 2**63:
        board_id = 0
    has = boards.toggle_pin(
        app.state.conn, request.state.account["id"], board_id, url) if url else None
    if has is None:
        raise HTTPException(status_code=404, detail="no such board or card")
    return {"has": has}


def not_found() -> HTMLResponse:
    return HTMLResponse(boardweb.missing(), status_code=404)


@app.get("/u/{name}", response_class=HTMLResponse)
async def user_page(name: str, request: Request) -> HTMLResponse:
    owner = accounts.by_name(app.state.conn, name)
    if owner is None:
        return not_found()
    mine = owner["id"] == request.state.account["id"]
    lists = wishpics.shelf(app.state.conn, owner["id"], only_public=not mine)
    return HTMLResponse(boardweb.user_page(
        app.state.conn, app.state.index.by_url, owner, mine,
        lists=wishweb.section(lists, mine)))


@app.get("/u/{name}/{board_id}", response_class=HTMLResponse)
async def board_page(name: str, board_id: int, request: Request,
                     taken: int = 0) -> HTMLResponse:
    owner = accounts.by_name(app.state.conn, name)
    row = boards.board_by_id(app.state.conn, board_id)
    if owner is None or row is None or row["owner"] != owner["id"]:
        return not_found()
    mine = owner["id"] == request.state.account["id"]
    # a private board is the same 404 as a missing one: its existence is private too
    if not (mine or row["public"]):
        return not_found()
    items = boardweb.visible(boards.pins(app.state.conn, row["id"]), app.state.index.by_url)
    share = f"{site_root(request)}/b/{row['token']}"
    return HTMLResponse(boardweb.board_page(
        row, owner["name"], items, mine, share, bool(taken),
        cover=covers.path(app.state.conn, "board", row)))


@app.get("/b/{token}", response_class=HTMLResponse)
async def shared_board(token: str) -> HTMLResponse:
    """The one read path past the door: a public board for whoever has the link."""
    row = boards.board_by_token(app.state.conn, token)
    if row is None or not row["public"]:
        return not_found()
    owner = accounts.by_id(app.state.conn, row["owner"])
    items = boardweb.visible(boards.pins(app.state.conn, row["id"]), app.state.index.by_url)
    return HTMLResponse(boardweb.shared_page(
        row, owner["name"] if owner else "", items,
        cover=covers.path(app.state.conn, "board", row)))


def own_board(request: Request, board_id: int):
    """The board if the viewer owns it, else a 404 — the browser's id is not proof."""
    row = boards.board_by_id(app.state.conn, board_id)
    if row is None or row["owner"] != request.state.account["id"]:
        raise HTTPException(status_code=404, detail="no such board")
    return row


def board_href(request: Request, board_id: int) -> str:
    return f"{authweb.user_href(request.state.account['name'])}/{board_id}"


@app.post("/boards/new")
async def new_board_form(request: Request) -> Response:
    form = await fields(request)
    # a bad or taken name lands back on the page that lists the boards it clashed with
    boards.create(app.state.conn, request.state.account["id"], form.get("name", [""])[0])
    return RedirectResponse(authweb.user_href(request.state.account["name"]), status_code=303)


@app.post("/boards/{board_id}/public")
async def publish_board(board_id: int, request: Request) -> Response:
    """The form says which state it wants, the same as for a wishlist."""
    row = own_board(request, board_id)
    on = (await fields(request)).get("on", [""])[0]
    if on not in ("0", "1"):
        raise HTTPException(status_code=400, detail="Say whether to open or close the board.")
    boards.set_public(app.state.conn, row["owner"], board_id, on == "1")
    return RedirectResponse(board_href(request, board_id), status_code=303)


@app.post("/boards/{board_id}/rename")
async def rename_board(board_id: int, request: Request) -> Response:
    row = own_board(request, board_id)
    form = await fields(request)
    done = boards.rename(app.state.conn, row["owner"], board_id, form.get("name", [""])[0])
    # the board is theirs, so a refusal means an empty name or one already in use
    where = board_href(request, board_id) + ("" if done else "?taken=1")
    return RedirectResponse(where, status_code=303)


@app.post("/boards/{board_id}/delete")
async def delete_board(board_id: int, request: Request) -> Response:
    row = own_board(request, board_id)
    boards.delete(app.state.conn, row["owner"], board_id)
    return RedirectResponse(authweb.user_href(request.state.account["name"]), status_code=303)


@app.post("/boards/{board_id}/unpin")
async def unpin_card(board_id: int, request: Request) -> Response:
    row = own_board(request, board_id)
    form = await fields(request)
    boards.unpin(app.state.conn, row["owner"], board_id, form.get("url", [""])[0])
    return RedirectResponse(board_href(request, board_id), status_code=303)


@app.post("/logout")
async def logout(request: Request) -> Response:
    accounts.end_session(app.state.conn, request.cookies.get(accounts.COOKIE, ""))
    out = RedirectResponse("/", status_code=303)
    out.delete_cookie(accounts.COOKIE, path="/")
    return out


@app.get("/", response_class=HTMLResponse)
async def home(request: Request) -> str:
    # the same page for everyone bar one button, and the button is only the
    # half of it that shows: /api/hide asks again on its own
    account = request.state.account
    return web.page(accounts.is_admin(account), account["name"])


@app.get("/favicon.svg")
async def favicon() -> Response:
    # open to everyone: the locked page wears the same mark
    return Response(
        brand.FAVICON, media_type="image/svg+xml",
        headers={"cache-control": "public, max-age=86400"},
    )


def live_index() -> portal.Index:
    """The index, re-read first if the vault moved under the process."""
    index = app.state.index
    if index.stale():
        reread_hidden()
        log.info("the vault moved on disk: %s notes", len(index.items))
    return index


# a query translated once is remembered. the box fires on every keystroke and
# the free endpoint is metered by the character, so "бег" typed letter by letter
# must not cost three translations, and typing it again tomorrow none at all
_english: dict[str, str] = {}
_ENGLISH_MAX = 512


async def english_of(query: str) -> str:
    """The english of a query, or "" when it could not be had.

    Only an answer is remembered, "nothing recognised" included. A timeout or a
    spent budget is not one: remembering it kept the query untranslated until
    512 newer ones pushed it out.
    """
    if query in _english:
        return _english[query]
    out = await _translator.to_english(query)
    if out is None:
        return ""
    if len(_english) >= _ENGLISH_MAX:
        del _english[next(iter(_english))]
    _english[query] = out
    return out


def needs_english(index: portal.Index, q: str) -> bool:
    """Another alphabet, or a word the vault does not know: "laufschuhe" is latin too."""
    return translate.foreign(q) or index.unknown(q)


async def both_alphabets(
    index: portal.Index, q: str, category: str, picked: list[str],
) -> tuple[list[portal.Item], str]:
    """What the query finds as typed and as translated, in one list.

    The vault is written in english and keeps the chat's russian captions as
    they were said, so a russian word has matches on both sides. Translating
    only when the first half comes back empty hid the english half whenever the
    russian half found anything at all.

    The translation is had first and both searches run after it with nothing
    awaited between them: a card hidden while the translator was out would
    otherwise come back in the half searched before the wait.
    """
    english = await english_of(q) if needs_english(index, q) else ""
    hits = index.find(q, category, picked)
    if not english:
        return hits, ""
    # a translated phrase is the translator's words, not the person's, so when
    # all of them together find nothing any one of them is enough
    found = index.find(english, category, picked) or index.find(
        english, category, picked, mode="any")
    return portal.merge_hits(hits, found), english


@app.get("/api/search")
async def search(
    q: str = "", category: str = "", tag: list[str] = Query(default=[]),
    offset: int = 0, limit: int = 60,
) -> dict:
    """The results and the total, which is all the grid needs."""
    index = live_index()
    picked = [t for t in tag if t][:8]
    hits, english = await both_alphabets(index, q, category, picked)
    start = max(0, offset)
    page = hits[start:start + min(120, max(1, limit))]
    return {"items": [i.public() for i in page], "total": len(hits),
            "translated": english}


@app.get("/api/graph")
async def graph(
    q: str = "", category: str = "", tag: list[str] = Query(default=[]),
) -> dict:
    """The tags of the current results as a web: the dots and the lines."""
    index = live_index()
    picked = [t for t in tag if t][:8]
    hits, _ = await both_alphabets(index, q, category, picked)
    return index.graph(hits, picked)


@app.post("/api/ask")
async def ask_endpoint(request: Request) -> dict:
    """A question in plain words, answered with search results only."""
    payload = await request.json()
    question = str(payload.get("q") or "")[:ask.MAX_QUESTION]
    who = address(request)
    if not await _limiter.allow(who, asyncio.get_running_loop().time()):
        raise HTTPException(status_code=429, detail="too many questions, wait a minute")

    index = live_index()
    # the cheap path first: a plain translation costs nothing and answers most
    # of what people type. the model is only worth it when that finds nothing.
    # a latin question goes to the model as it is: the model translates, and
    # a free translator handed english tends to hand it back reworded
    if translate.foreign(question):
        english = await english_of(question)
        if english:
            hits = index.find(english, mode="any")
            if hits:
                plan = {"query": english, "category": "", "tag": "", "reply": "Looking for"}
                return {
                    "plan": plan,
                    "items": [i.public() for i in hits[:60]],
                    "total": len(hits),
                }

    plan = await _asker.plan(question, index.top_tags(60))
    if not plan["query"]:
        # the model refused the question. an empty query would list the whole
        # vault, and that reads as if the refusal had been ignored
        return {"plan": plan, "items": [], "total": 0}
    # the category and the tag are the model's guess, not the person's, and
    # they are shown, never applied: over 46 real plans the filter kept 0.61 of
    # the right notes in the top ten and the words alone 0.84
    hits = index.find(plan["query"], mode="any")
    return {"plan": plan, "items": [i.public() for i in hits[:60]], "total": len(hits)}


@app.get("/health")
async def health() -> dict:
    conn = app.state.conn
    total = conn.execute("SELECT COUNT(*) AS n FROM entry").fetchone()["n"]
    pending = conn.execute(
        "SELECT COUNT(*) AS n FROM entry WHERE status = 'new'"
    ).fetchone()["n"]
    return {"ok": True, "entries": total, "pending": pending}


async def run_saved(why: str) -> dict:
    """Pull Saved Messages, then do what the webhook does after a note."""
    log.info("saved messages: pulling (%s)", why)
    out = await saved.pull(app.state.conn, app.state.vault, writes=_lock)
    if not out["ran"]:
        return out
    notes = out["notes"]
    if notes:
        async with _lock:
            await gitvault.publish(app.state, "saved", [p.stem for p in notes])
    log.info("saved messages: %s read, %s notes", out["seen"], len(notes))
    return out


async def catch_up() -> None:
    """The chat links an earlier run left without a note."""
    left = saved.unfinished(app.state.conn)
    notes = await saved.write_notes(app.state.conn, app.state.vault, left, _lock)
    if notes:
        async with _lock:
            await gitvault.publish(app.state, "link", [p.stem for p in notes])


_sweeping = asyncio.Lock()


async def sweep() -> None:
    """What an earlier run left undone, and a saved-messages pull if one is due.

    There is no timer anywhere in this process on purpose. The machine suspends
    when nothing is talking to it and carries no health checks precisely so it
    can (deployment R5), and a suspended process has no clock: a `sleep(3h)`
    would either never fire or have to keep the machine awake to fire, and
    keeping it awake is the thing R5 exists to prevent. So the schedule is
    hung off the wakes that happen anyway — boot, and every update from the
    chat — and the interval is enforced by a timestamp in the database rather
    than by a loop. Something has to do the waking on a quiet day; that is a
    cron on the fly side pinging /health, see SETUP.md.

    Notes that were written and never reached the repo go out on every wake,
    which costs one look at the clone. A failed chat link waits until the pull
    is due, or a link that always fails would be fetched on every message. And
    the pull stays due until the first wake is through with those links, so a
    wake that comes meanwhile leaves the whole of it to the first.
    """
    try:
        if VAULT_REPO:
            async with _lock:
                await gitvault.commit_push(app.state.vault, "link: left over from an earlier run")
        if _sweeping.locked() or not saved.due(app.state.conn):
            return
        async with _sweeping:
            await catch_up()
            await run_saved("the machine is awake anyway")
    except saved.SessionTrouble as trouble:
        # loudly: the pull reads nothing at all in this state, and reading
        # nothing is exactly what a healthy run looks like from the outside
        log.error("saved messages: %s", trouble)
    except Exception:
        log.exception("saved messages: the pull failed")


@app.post("/api/saved/pull")
async def pull_saved() -> dict:
    """Pull Saved Messages now, regardless of when the last run was.

    Behind the door like everything else: this route is not on OPEN_PATHS, so
    the middleware wants a session for it (accounts R7).
    """
    try:
        out = await run_saved("asked for from the site")
    except saved.SessionTrouble as trouble:
        raise HTTPException(status_code=503, detail=str(trouble)) from trouble
    return {
        "ran": out["ran"], "why": out["why"], "seen": out["seen"],
        "notes": [p.name for p in out["notes"]],
    }


async def react(chat_id: int, msg_id: int, emoji: str) -> None:
    """Acknowledge in-chat without posting a message."""
    if not TG_BOT_TOKEN:
        return
    url = f"https://api.telegram.org/bot{TG_BOT_TOKEN}/setMessageReaction"
    payload = {
        "chat_id": chat_id,
        "message_id": msg_id,
        "reaction": [{"type": "emoji", "emoji": emoji}],
    }
    with contextlib.suppress(httpx.HTTPError):
        async with httpx.AsyncClient(timeout=10) as client:
            await client.post(url, json=payload)


def to_record(msg: dict) -> dict:
    from datetime import datetime, timezone

    sender = msg.get("from") or {}
    author = (sender.get("first_name") or sender.get("username") or "").strip()
    sent = datetime.fromtimestamp(msg["date"], tz=timezone.utc)
    preview = msg.get("link_preview_options") or {}
    return {
        "chat_id": msg["chat"]["id"],
        "msg_id": msg["message_id"],
        "sent_at": sent.isoformat(timespec="seconds"),
        "author": author,
        "text": msg.get("text") or msg.get("caption") or "",
        "reply_to": (msg.get("reply_to_message") or {}).get("message_id"),
        "preview": preview or None,
    }


async def handle(msg: dict) -> None:
    """Store, enrich, categorise, write the note, push. One message at a time."""
    found = urls.from_message(msg)
    conn = app.state.conn
    record = to_record(msg)

    async with _lock:
        # plain talk is kept as well. it carries no link of its own, but five
        # minutes later somebody posts one and this is the sentence that says
        # what it is; a message never stored can never be read back as context
        if not found and not record["text"]:
            return
        pipeline.store_message(conn, record)
        if not found:
            conn.commit()
            return
        found = await pipeline.widen(found)
        fresh = [cid for url in found if (cid := pipeline.store_link(conn, record, url))]
        conn.commit()

        if not fresh:
            await react(record["chat_id"], record["msg_id"], REACT_SEEN)
            return

        written = []
        for cluster_id in fresh:
            try:
                path = await pipeline.process_entry(conn, cluster_id, app.state.vault)
            except Exception:
                log.exception("failed on cluster %s", cluster_id)
                continue
            if path:
                written.append(path)

        if written:
            await gitvault.publish(app.state, "link", [p.stem for p in written])

        await react(record["chat_id"], record["msg_id"], REACT_SAVED if written else REACT_SEEN)


def ours(msg: dict) -> bool:
    """Did this come from the one chat we harvest?

    A valid signature only says telegram sent the update, not where it started:
    a stranger's dm to the bot, or any group it was added to, is signed exactly
    the same way. TG_CHAT is a string out of the environment and the update
    carries an int, so the numeric form is compared as text; it may also be an
    @username, which lives on the chat rather than its id.
    """
    chat = msg.get("chat") or {}
    if TG_CHAT.startswith("@"):
        return (chat.get("username") or "").casefold() == TG_CHAT[1:].casefold()
    return str(chat.get("id")) == TG_CHAT


@app.post("/webhook")
async def webhook(
    request: Request,
    background: BackgroundTasks,
    x_telegram_bot_api_secret_token: str = Header(default=""),
) -> dict:
    # bytes rather than str: compare_digest rejects a header with non-ascii in it
    if not hmac.compare_digest(x_telegram_bot_api_secret_token.encode(), SECRET.encode()):
        raise HTTPException(status_code=403, detail="bad secret")

    update = await request.json()
    msg = update.get("message") or update.get("channel_post")
    if msg:
        if not ours(msg):
            # the id only, never the text: whatever was sent is not ours to keep
            log.warning("update from chat %s dropped", (msg.get("chat") or {}).get("id"))
            return {"ok": True}
        # answer immediately: telegram retries on timeout and that means dupes
        background.add_task(handle, msg)
        # and while the machine is up anyway, see whether the saved messages
        # are due. background tasks run in order, so the link that arrived
        # gets its note first
        background.add_task(sweep)
    return {"ok": True}
