"""The wishlist page: what a guest is sent, what only the owner is, and the escaping."""

import json
import re
import shutil
import subprocess
from itertools import pairwise
from pathlib import Path

import pytest

from tglinks import boards, boardstyle, boardweb, wishes, wishweb

STATIC = Path(wishweb.__file__).parent / "static" / "wish"
SHARE = "https://links.test/w/tok-1"
EVIL = '</script><img src=x onerror="alert(1)">'
# anything that would let a guest see that the page has an owner's side
OWNER_ONLY = ("wish-dock", "wish-tools", "wish-pencil", "wish-dialog", "/wishlists/", "<dialog",
              "data-cover",
              "Rename", "Delete list", "wish-backdrop")


def wish(**over):
    return wishweb.BLANK | {
        "id": 7, "url": "https://shop.test/a?b=1&c=2", "domain": "shop.test", "title": "Lamp",
        "price": "$20", "image": "https://shop.test/lamp.jpg", "tags": ["home"],
    } | over


def page(*items, public=1, mine=False, name="Birthday", backdrop=wishes.BACKDROP, **rest):
    row = {"id": 3, "owner": 1, "name": name, "public": public, "token": "tok-1",
           "backdrop": json.dumps(backdrop)}
    return wishweb.list_page(row, "Darina", list(items), mine, SHARE, **rest)


def island(text):
    return json.loads(text.split('id="wish-data">')[1].split("</script>")[0])


def card(text):
    return text.split('id="wish-7"')[1].split("</article>")[0]


def test_nothing_on_the_page_is_taken_as_markup():
    hostile = wish(title=EVIL, description=EVIL, price=EVIL, domain=EVIL, tags=[EVIL])
    for mine in (False, True):
        text = page(hostile, name=EVIL, mine=mine)
        assert "<img src=x" not in text
        assert island(text)["items"][0]["title"] == EVIL


@pytest.mark.parametrize("url", [
    "javascript:alert(1)", "data:text/html,x", "//evil.test/x", "/w/../me", "/w/t/img/1?v=x\" y"])
def test_only_a_web_url_or_a_stored_picture_becomes_an_address(url):
    drawn = card(page(wish(url=url, image=url)))
    assert "href=" not in drawn and "<img" not in drawn


def test_a_stored_picture_is_shown():
    assert 'src="/w/tok-1/img/7?v=ab12"' in page(wish(image="/w/tok-1/img/7?v=ab12"))


def test_a_guest_is_sent_no_edit_controls():
    text = page(wish())
    assert not [part for part in OWNER_ONLY if part in text]
    assert "/u/Darina" not in text and island(text)["id"] is None
    own = page(wish(), mine=True)
    assert all(part in own for part in OWNER_ONLY)


def test_a_member_gets_the_way_back_and_still_no_controls():
    text = page(wish(), member=True)
    assert 'href="/u/Darina"' in text
    assert not [part for part in OWNER_ONLY if part in text]


@pytest.mark.parametrize(("state", "action", "label", "off"), [
    ({}, "reserve", "Reserve", False),
    ({"reserved": True}, "reserve", "Reserved", True),
    ({"reserved": True, "mine": True}, "release", "Undo", False),
])
def test_reserving_is_a_real_form(state, action, label, off):
    drawn = card(page(wish(**state)))
    assert f'method="post" action="/w/tok-1/{action}/7"' in drawn
    button = drawn.split("<button")[1].split("</button>")[0]
    assert button.endswith(f">{label}") and (" disabled" in button) is off


def test_the_dock_says_what_the_list_is():
    public, private = page(mine=True), page(mine=True, public=0)
    # each press names the state it wants, so a second one cannot turn it back
    assert 'name="on" value="0" title="Make private" aria-label="Public. Make private"' in public
    assert 'name="on" value="1" title="Make public" aria-label="Private. Make public"' in private
    assert f'data-copy="{SHARE}"' in public and f'data-copy="{SHARE}"' in private


def test_the_backdrop_panel_offers_every_choice_and_marks_the_chosen_ones():
    look = {"coast": "headland", "auto": False, "light": "moon", "weather": "snow", "fog": 0}
    text = page(mine=True, backdrop=look)
    panel = text.split('id="wish-backdrop"')[1].split("</form>")[0]
    for name, (_, options) in wishes.SCENE.items():
        assert re.findall(rf'name="{name}" value="(\w+)"', panel) == list(options)
    assert re.findall(r'value="(\w+)"[^>]* checked', panel) == ["headland", "false", "moon", "snow"]
    assert re.search(r'type="range" name="fog"[^>]* value="0" aria-valuetext="Off"', panel)
    default = page(mine=True)
    assert '>40%<' in default and re.search(r'name="auto" value="true"[^>]* checked', default)
    for mine in (True, False):
        assert island(page(mine=mine, backdrop=look))["backdrop"] == look


# an hour of the dynamic backdrop on a clock and a random of our own. it stops for ten
# minutes in the middle, as it does in a hidden tab
CYCLE = """
import { createCycle } from "./cycle.mjs";
let seed = SEED, now = 0, ids = 0, due = new Map();
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const cycle = createCycle({
  random, cancel: id => due.delete(id),
  later: (f, ms) => (due.set(++ids, [now + ms / 1000, f]), ids),
});
const start = cycle.air(), sets = [];
const set = look => sets.push([now, look]);
function pass(until) {
  for (;;) {
    const [id, [at, f]] = [...due].sort((a, b) => a[1][0] - b[1][0])[0] ?? [0, [Infinity]];
    if (at > until) break;
    due.delete(id); now = at; f();
  }
  now = until;
}
cycle.run(true, set); cycle.run(true, set); pass(1500);
cycle.run(false); const waiting = due.size; pass(2100);
cycle.run(true, set); pass(3600);
console.log(JSON.stringify({ start, sets, waiting, end: cycle.air() }));
"""
FOG = {"calm": (20, 85), "windy": (10, 40), "rain": (30, 65), "storm": (30, 50), "snow": (25, 60)}


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_the_day_goes_round_in_order_and_the_weather_is_random(tmp_path):
    shutil.copy(STATIC / "cycle.js", tmp_path / "cycle.mjs")
    day, starts = ["dawn", "day", "overcast", "sunset", "moon", "night"], set()
    assert set(day) == set(wishes.SCENE["light"][1]) and set(FOG) == set(wishes.SCENE["weather"][1])
    for seed in range(10**8, 2 * 10**9, 25 * 10**7):
        (tmp_path / "run.mjs").write_text(CYCLE.replace("SEED", str(seed)))
        done = subprocess.run(["node", str(tmp_path / "run.mjs")], capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
        out = json.loads(done.stdout)
        start, sets = out["start"], out["sets"]
        starts.add(start["light"])
        assert start["weather"] == "storm" and out["waiting"] == 0
        assert not [at for at, _ in sets if 1500 < at < 2118]

        # each line sets its own and nothing else, and says how long the change takes
        lights = [(at, look) for at, look in sets if "light" in look]
        skies = [(at, look) for at, look in sets if "light" not in look]
        assert all(set(look) == {"light", "seconds"} for _, look in lights)
        assert all(set(look) == {"weather", "fog", "seconds"} for _, look in skies)
        assert all(look["seconds"] == 8 for _, look in sets)

        seen = [start["light"], *(look["light"] for _, look in lights)]
        first = day.index(start["light"])
        assert seen == [day[(first + n) % 6] for n in range(len(seen))] and len(seen) > 100
        weathers = [start, *(look for _, look in skies)]
        names = [look["weather"] for look in weathers]
        assert set(names) == set(FOG) and all(a != b for a, b in pairwise(names))
        for look in weathers:
            low, high = FOG[look["weather"]]
            assert low <= look["fog"] <= high and isinstance(look["fog"], int)
        early = [at for at, _ in skies if at <= 1500]
        assert all(17.9 < b - a < 32.1 for a, b in pairwise([0, *early]))
        assert out["end"] == {"light": seen[-1], "weather": names[-1], "fog": weathers[-1]["fog"]}
    assert len(starts) > 2


# the stage with scenes that only write down what happens to them. each step takes a
# few turns, and `at` presses a button in the middle of one of them
STAGE = """
import { createStage } from "./stage.mjs";
const turns = async n => { while (n--) await null; };
const look = (coast, more) =>
  ({ coast, auto: false, light: "day", weather: "calm", fog: 20, ...more });
async function play(first, at, {
  release = () => turns(5), broken = "", awake = true, fails = false,
} = {}) {
  const log = [];
  let alive = 0, most = 0, running = false;
  const clocks = [];
  const say = what => {
    log.push(what);
    clocks.push([what, running]);
    for (const next of at[what] ?? []) stage.set(next);
  };
  const stage = createStage({
    load() {}, awake: () => awake, patience: 20,
    cycle: {
      air: () => ({ light: "moon", weather: "storm", fog: 40 }), run(on) { running = on; },
    },
    async build(coast, air) {
      say(`build ${coast} ${air.light}`);
      await turns(5);
      if (coast === broken) return null;
      most = Math.max(most, ++alive);
      return {
        set: air => log.push(`set ${coast} ${air.light} ${air.weather}`),
        destroy() {
          alive--; log.push(`destroy ${coast}`);
          if (fails) throw new Error("no");
        },
        ...(release && { release() { say(`release ${coast}`); return release(); } }),
      };
    },
  });
  await stage.set(first);
  say("ready");
  await new Promise(go => setTimeout(go, 60));
  return { log, clocks, alive, most, running, scene: !!stage.scene };
}
const cove = look("cove"), head = look("headland"), auto = look("headland", { auto: true });
const night = look("headland", { light: "night" }), wild = look("cove", { auto: true });
const snow = look("cove", { light: "night", weather: "snow" });
console.log(JSON.stringify({
  one: await play(cove, { ready: [head] }),
  plain: await play(cove, { ready: [head] }, { release: null }),
  stuck: await play(cove, { ready: [head] }, { release: () => new Promise(() => {}) }),
  refused: await play(cove, { ready: [head] }, { release: () => Promise.reject(1) }),
  quick: await play(cove, { ready: [head, cove, head, cove] }),
  leaving: await play(cove, { ready: [head], "release cove": [cove] }),
  building: await play(cove, { ready: [head], "build headland day": [cove] }),
  late: await play(cove, { ready: [head], "build headland day": [night] }),
  broken: await play(cove, { ready: [auto] }, { broken: "headland" }),
  dynamic: await play(cove, { ready: [auto] }),
  air: await play(cove, { ready: [snow] }),
  custom: await play(wild, { ready: [snow] }),
  asleep: await play(wild, {}, { awake: false }),
  moving: await play(wild, { ready: [auto] }),
  fails: await play(cove, { ready: [head], "build headland day": [cove] }, { fails: true }),
}));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_one_scene_lives_at_a_time_and_the_last_coast_wins(tmp_path):
    shutil.copy(STATIC / "stage.js", tmp_path / "stage.mjs")
    (tmp_path / "run.mjs").write_text(STAGE)
    done = subprocess.run(["node", str(tmp_path / "run.mjs")], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout)
    after = {name: [step for step in case["log"][case["log"].index("ready") + 1:]
                    if not step.startswith("set cove")] for name, case in out.items()}
    assert all(case["most"] == 1 for case in out.values())
    # a release that never ends or fails costs a moment and not the change
    assert after["one"] == after["stuck"] == after["refused"] == [
        "release cove", "destroy cove", "build headland day"]
    assert after["plain"] == ["destroy cove", "build headland day"]
    # pressed back before the old one is gone, and while the new one is built
    back = ["release cove", "destroy cove", "build cove day"]
    assert after["quick"] == after["leaving"] == back
    assert after["building"] == [*back[:2], "build headland day", "destroy headland", back[2]]
    assert after["late"][-1] == "set headland night calm"
    assert all(out[name]["alive"] == 1 and out[name]["scene"] for name in out if name != "broken")
    assert out["broken"]["alive"] == 0 and not out["broken"]["scene"]
    # the clock of the dynamic backdrop needs a living scene
    assert out["dynamic"]["running"] and not out["broken"]["running"]
    # on the same coast the living scene is told, and custom stops the clock
    assert out["air"]["log"][-2:] == out["custom"]["log"][-2:] == ["ready", "set cove night snow"]
    assert ["ready", True] in out["custom"]["clocks"] and not out["custom"]["running"]
    assert not out["asleep"]["running"]
    # a leaving scene has no clock, and a change of coast does not hurry the weather
    assert ["release cove", False] in out["moving"]["clocks"] and out["moving"]["running"]
    assert not [step for step in out["moving"]["log"] if step.startswith("set")]
    assert after["fails"] == after["building"]


def test_only_a_public_list_has_a_link_preview():
    items = [wish(image="/w/tok-1/img/7?v=ab"), wish(id=8, image="https://shop.test/b.jpg")]
    text = page(*items)
    assert '<meta property="og:title" content="Birthday">' in text
    assert 'content="A wishlist by Darina, 2 gifts"' in text
    assert '<meta property="og:image" content="https://links.test/w/tok-1/img/7?v=ab">' in text
    text = page(wish(image="javascript:alert(1)"), items[1])
    assert '<meta property="og:image" content="https://shop.test/b.jpg">' in text
    assert "og:" not in page(*items, public=0, mine=True)


def test_a_custom_cover_wins_and_is_previewed_from_outside():
    path = "/w/tok-1/cover?v=ab12"
    text = page(*[wish(id=n) for n in range(1, 6)], cover=path)
    assert '<meta property="og:image" content="https://links.test/w/tok-1/cover?v=ab12">' in text
    head = text.split('class="board-cover')[1].split("</header>")[0]
    assert head.count("<img") == 1 and f'src="{path}"' in head
    assert island(text)["cover"] == path


def test_a_cover_is_removed_by_a_plain_form_and_only_when_there_is_one():
    form = 'action="/wishlists/3/cover/remove"'
    assert form in page(mine=True, cover="/w/tok-1/cover?v=ab")
    assert form not in page(mine=True)
    assert "cover/remove" not in page(cover="/w/tok-1/cover?v=ab")


def test_without_script_only_the_forms_that_work_are_shown():
    text = page(mine=True)
    quiet = "".join(re.findall(r"<noscript>.*?</noscript>", text))
    assert ".wish-tools { display: grid; }" in quiet
    assert ".wish-tools .wish-add { display: none; }" in quiet


def test_the_form_takes_as_much_as_the_server_keeps():
    text = page(mine=True)
    for name, cap in wishes.LIMITS.items():
        assert re.search(rf'name="{name}"[^>]*maxlength="{cap}"', text)


def test_a_refused_name_is_explained():
    assert 'id="wish-taken"' in page(mine=True, taken=True)
    assert 'id="wish-taken"' not in page(mine=True)


def test_the_members_page_lists_the_wishlists():
    row = {"id": 3, "name": "<b>Home</b>", "token": "tok-1", "public": 0, "count": 7,
           "reserved": 3, "covers": ["javascript:alert(1)"]}
    own, other = wishweb.section([row], True), wishweb.section([row | {"public": 1}], False)
    assert 'href="/w/tok-1"' in own and "7 gifts / 3 reserved" in own and "Private" in own
    assert "&lt;b&gt;Home" in own and "javascript:" not in own
    assert 'action="/wishlists/new"' in own and ">+ New wishlist<" in own
    assert "<form" not in other and "board-badge" not in other
    assert wishweb.section([], False) == "" and "No wishlists yet." in wishweb.section([], True)


def test_the_wishlists_come_before_the_boards(tmp_path):
    from tglinks import db
    conn = db.connect(tmp_path / "t.db")
    boards.setup(conn)
    text = boardweb.user_page(conn, {}, {"id": 1, "name": "Darina"}, True,
                              wishweb.section([], True))
    assert text.index(">Wishlists<") < text.index(">Boards<")
    assert text.count('class="board-editor"') == 2


def test_no_placeholder_is_left_unfilled():
    text = re.sub(r"<style>.*?</style>", "", page(wish(), mine=True), flags=re.S)
    assert not re.findall(r"%\(\w+\)s|\{[a-z_]+\}", text)


def test_the_page_asks_only_for_static_files_that_exist():
    # a scene that is not drawn yet has no small picture, and its tile stays plain
    for name in re.findall(r"/static/wish/(?!scenes/)([\w.-]+)", page(mine=True)):
        assert (STATIC / name).is_file()


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_the_scripts_parse(tmp_path):
    inline = tmp_path / "boards.js"
    inline.write_text(re.search(r"<script>(.*)</script>", boardstyle.SCRIPT, re.S)[1])
    for path in (STATIC / "page.js", STATIC / "edit.js", STATIC / "backdrop.js",
                 STATIC / "cycle.js", STATIC / "stage.js",
                 STATIC.parent / "upload.js", inline):
        done = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
