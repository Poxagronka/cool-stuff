"""The wishlist page: what a guest is sent, what only the owner is, and the escaping."""

import json
import re
import shutil
import subprocess
from itertools import pairwise
from pathlib import Path

import pytest
from test_boards import swapped

from tglinks import assets, boards, boardstyle, boardweb, wishes, wishweb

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


def test_the_pictures_of_the_first_screen_are_not_lazy():
    text = page(*(wish(id=n) for n in range(6)))
    lazy = ['loading="lazy"' in tag for tag in re.findall("<img[^>]*>", text)]
    # the four of the cover, and four gifts
    assert lazy == [False] * 8 + [True] * 2


def test_a_stored_picture_is_shown():
    assert 'src="/w/tok-1/img/7?v=ab12"' in page(wish(image="/w/tok-1/img/7?v=ab12"))


def test_the_cards_and_the_cover_ask_for_a_small_picture():
    text = page(wish(image="https://shop.test/cdn/shop/a.jpg?v=1"))
    assert text.count('src="https://shop.test/cdn/shop/a.jpg?v=1&amp;width=800"') == 2
    # the script draws the same address, or the picture loads twice
    script = (Path(wishweb.__file__).parent / "static/wish/page.js").read_text()
    assert "picture(item.shot)" in script and "?.shot)" in script


def test_the_page_has_one_main_landmark():
    text = page(wish(), mine=True)
    assert text.count("<main") == text.count("</main>") == 1
    assert text.index("</main>") < text.index('id="wish-scene"')


def test_the_hero_keeps_its_height_without_webgl():
    css = (Path(wishweb.__file__).parent / "static/wish/page.css").read_text()
    assert css.count("--hero:") == 1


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
    look = {"coast": "headland", "auto": False, "light": "moon", "weather": "snow", "fog": 0,
            "hand": "fog"}
    text = page(mine=True, backdrop=look)
    panel = text.split('id="wish-backdrop"')[1].split("</form>")[0]
    for name, (_, options) in wishes.SCENE.items():
        assert re.findall(rf'name="{name}" value="(\w+)"', panel) == list(options)
    assert re.findall(r'value="(\w+)"[^>]* checked', panel) == [
        "headland", "false", "moon", "snow", "fog"]
    # the pointer comes last, after the slider of the fog
    assert panel.index('name="weather"') < panel.index('type="range"') < panel.index('name="hand"')
    assert re.search(r'type="range" name="fog"[^>]* value="0" aria-valuetext="Off"', panel)
    default = page(mine=True)
    assert '>40%<' in default and re.search(r'name="auto" value="true"[^>]* checked', default)
    assert re.search(r'name="hand" value="all"[^>]* checked', default)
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
  later: (f, ms) => (due.set(++ids, [now + ms / 1000, f]), ids), now: () => now * 1000,
});
const start = cycle.air(), sets = [], places = [];
const set = look => sets.push([now, look]);
function pass(until) {
  for (;;) {
    const [id, [at, f]] = [...due].sort((a, b) => a[1][0] - b[1][0])[0] ?? [0, [Infinity]];
    if (at > until) break;
    due.delete(id); now = at; f();
  }
  now = until;
}
const watch = until => { while (now < until) { pass(now + 1); places.push(cycle.air().light); } };
cycle.run(true, set); cycle.run(true, set); watch(1500);
cycle.run(false); const waiting = due.size; watch(2100);
cycle.run(true, set); watch(3600);
console.log(JSON.stringify({ start, sets, places, waiting, end: cycle.air() }));
"""
FOG = {"calm": (20, 85), "windy": (10, 40), "rain": (30, 65), "storm": (30, 50), "snow": (25, 60)}
WIND = {"calm": (0, .4), "windy": (.5, 1), "rain": (.15, .9), "storm": (1, 1), "snow": (0, .7)}


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_the_day_goes_round_without_a_stop_and_the_weather_is_random(tmp_path):
    shutil.copy(STATIC / "cycle.js", tmp_path / "cycle.mjs")
    starts = set()
    assert set(FOG) == set(wishes.SCENE["weather"][1])
    for seed in range(10**8, 2 * 10**9, 25 * 10**7):
        (tmp_path / "run.mjs").write_text(CYCLE.replace("SEED", str(seed)))
        done = subprocess.run(["node", str(tmp_path / "run.mjs")], capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
        out = json.loads(done.stdout)
        start, sets = out["start"], out["sets"]
        starts.add(round(start["light"], 2))
        assert start["weather"] == "storm" and start["day"] == 240 and out["waiting"] == 0
        assert not [at for at, _ in sets if 1500 < at < 2107]

        # every second is the same step round the circle, and a stop only holds the place
        places = [start["light"], *out["places"]]
        assert len(places) == 3601 and all(0 <= place < 1 for place in places)
        for second, (a, b) in enumerate(pairwise(places)):
            step = 0 if 1500 <= second < 2100 else 1 / 240
            assert abs((b - a + .5) % 1 - .5 - step) < 1e-9

        # the scene moves the light itself, so nothing is sent for it
        skies = [(at, look) for at, look in sets if "weather" in look]
        gusts = [(at, look) for at, look in sets if "weather" not in look]
        assert all(set(look) == {"weather", "fog", "wind", "seconds"} for _, look in skies)
        assert all(set(look) == {"wind", "seconds"} for _, look in gusts)
        assert all(look["seconds"] == 14 for _, look in skies)
        assert all(look["seconds"] == 7 for _, look in gusts)
        weathers = [start, *(look for _, look in skies)]
        names = [look["weather"] for look in weathers]
        assert set(names) == set(FOG) and all(a != b for a, b in pairwise(names))
        for look in weathers:
            low, high = FOG[look["weather"]]
            assert low <= look["fog"] <= high and isinstance(look["fog"], int)
        early = [at for at, _ in skies if at <= 1500]
        assert all(29.9 < b - a < 50.1 for a, b in pairwise([0, *early]))

        # the wind stays in the range of its weather and moves by a quarter of it or more
        now, last, pauses = start, 0, []
        for at, look in sets:
            fresh = {**now, **look}
            low, high = WIND[fresh["weather"]]
            assert low - 1e-9 <= fresh["wind"] <= high + 1e-9
            if "weather" not in look:
                assert now["weather"] != "storm"
                assert abs(fresh["wind"] - now["wind"]) >= (high - low) / 4 - 1e-9
                pauses += [at - last] if at <= 1500 else []
            now, last = fresh, at
        assert len(gusts) > 100 and all(6.9 < pause < 14.1 for pause in pauses)
        assert start["wind"] == 1
        assert out["end"] == {"light": places[-1], "day": 240, "weather": names[-1],
                              "fog": weathers[-1]["fog"], "wind": now["wind"]}
    assert len(starts) > 2


# the stage with scenes that only write down what happens to them. each step takes a
# few turns, and `at` presses a button in the middle of one of them
STAGE = """
import { createStage } from "./stage.mjs";
const turns = async n => { while (n--) await null; };
const look = (coast, more) =>
  ({ coast, auto: false, light: "day", weather: "calm", fog: 20, hand: "all", ...more });
async function play(first, at, {
  release = () => turns(5), broken = "", lost = "", awake = true, fails = false, taken = false,
} = {}) {
  const log = [], settled = [], winds = [], held = [];
  let alive = 0, most = 0, running = false, place = .7, crew = null;
  const clocks = [], take = [];
  const say = what => {
    log.push(what);
    clocks.push([what, running]);
    const presses = at[what] ?? [];
    delete at[what];
    for (const next of presses) stage.set(next);
  };
  const stage = createStage({
    async load(coast) {
      say(`load ${coast}`);
      crew = coast; // its workers begin with the code, and the scene takes them
      await turns(5);
      return coast === lost ? null : coast;
    },
    done() { crew = null; },
    awake: () => awake, patience: 20,
    cycle: {
      air: () => ({ light: place, day: 240, weather: "storm", fog: 40, wind: 1 }), run(on) { running = on; },
      turn(at) { place = at; },
    },
    settle: (coast, scene) => settled.push([coast, !!scene]),
    // like the engine: the promise can be released and destroyed too, and then gives null
    build(coast, { from, light, wind, hand, failed }) {
      crew = null;
      winds.push(wind);
      held.push(hand);
      let gone = false;
      most = Math.max(most, ++alive);
      const ends = {
        async release() {
          say(`release ${coast}`);
          await release();
          ends.destroy();
          return Object.assign(new String(`dust of ${coast}`), { place: .3 });
        },
        destroy() {
          if (gone) return;
          gone = true;
          alive--;
          log.push(`destroy ${coast}`);
          if (fails) throw new Error("no");
        },
      };
      if (taken) take.push(() => { ends.destroy(); failed(); });
      const made = turns(5).then(() => {
        if (coast === broken) ends.destroy();
        return gone ? null :
          { ...ends, set: air => log.push(
            "light" in air ? `set ${coast} ${air.light} ${air.weather}${air.wind === null ? "" : " wind"}`
            + (air.day ? ` day ${air.day}` : "") + (air.seconds ? ` in ${air.seconds}` : "") + (air.hand === "all" ? "" : ` ${air.hand}`)
              : `set ${coast} ${JSON.stringify(air)}`) };
      });
      say(`build ${coast} ${light}${from ? ` from ${from}` : ""}`);
      // pressed when the promise is already in the hands of the stage
      queueMicrotask(() => say(`building ${coast}`));
      return Object.assign(made, ends);
    },
  });
  await stage.set(first);
  say("ready");
  take.forEach(away => away());
  await new Promise(go => setTimeout(go, 60));
  return { log, settled, winds, held, clocks, alive, most, running, crew, scene: !!stage.scene };
}
const cove = look("cove"), head = look("headland"), auto = look("headland", { auto: true });
const night = look("headland", { light: "night" }), wild = look("cove", { auto: true });
const snow = look("cove", { light: "night", weather: "snow" });
console.log(JSON.stringify({
  one: await play(cove, { ready: [head] }),
  missing: await play(cove, { ready: [head] }, { lost: "headland" }),
  stuck: await play(cove, { ready: [head] }, { release: () => new Promise(() => {}) }),
  refused: await play(cove, { ready: [head] }, { release: () => Promise.reject(1) }),
  quick: await play(cove, { ready: [head, cove, head, cove] }),
  loading: await play(cove, { ready: [head], "load headland": [cove] }),
  leaving: await play(cove, { ready: [head], "release cove": [cove] }),
  building: await play(cove, { ready: [head], "building headland": [cove] }),
  hasty: await play(cove, { ready: [head], "building headland": [cove, head] }),
  late: await play(cove, { ready: [head], "building headland": [night] }),
  broken: await play(cove, { ready: [auto] }, { broken: "headland" }),
  dynamic: await play(cove, { ready: [auto] }),
  air: await play(cove, { ready: [snow] }),
  custom: await play(wild, { ready: [snow] }),
  back: await play(cove, { ready: [wild] }),
  asleep: await play(wild, {}, { awake: false }),
  moving: await play(wild, { ready: [auto] }),
  hand: await play(wild, { ready: [look("cove", { auto: true, hand: "fog" })] }),
  still: await play(cove, { ready: [look("cove", { hand: "fog" })] }),
  turning: await play(wild, { ready: [cove, look("cove", { hand: "fog" })] }),
  carried: await play(look("cove", { auto: true, hand: "fog" }), { ready: [look("headland", { hand: "fog" })] }),
  meanwhile: await play(wild, { "building cove": [look("cove", { auto: true, hand: "fog" })] }),
  fails: await play(cove, { ready: [head], "building headland": [cove] }, { fails: true }),
  taken: await play(wild, {}, { taken: true }),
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
                    if not step.startswith(("set cove", "building"))]
             for name, case in out.items()}
    assert all(case["most"] == 1 for case in out.values())
    # the code is loaded while the old scene lives, and its dust goes into the next one
    away = ["load headland", "release cove", "destroy cove"]
    assert after["one"] == [*away, "build headland day from dust of cove"]
    # a release that never ends or fails costs a moment and not the change
    assert after["stuck"] == after["refused"] == [*away, "build headland day"]
    # pressed back before the old one has begun to leave: it stays
    assert after["quick"] == after["loading"] == ["load headland"]
    # and no workers go on for a coast that nobody waits for
    assert not any(case["crew"] for case in out.values())
    # while it leaves, and while the new one is built
    assert after["leaving"] == [*away, "load cove", "build cove day from dust of cove"]
    assert after["building"] == [
        *after["one"], "release headland", "destroy headland",
        "load cove", "build cove day from dust of headland"]
    assert after["hasty"] == [
        *after["one"], "release headland", "destroy headland",
        "load headland", "build headland day from dust of headland"]
    # only what stays is told to the page
    assert out["building"]["settled"] == [["cove", True]] * 2
    assert after["late"][-1] == "set headland night calm"
    bare = ("broken", "missing", "taken")
    assert all(out[name]["alive"] == 1 and out[name]["scene"] for name in out if name not in bare)
    for name in bare:
        assert out[name]["alive"] == 0 and not out[name]["scene"]
        assert out[name]["settled"][-1] == ["cove" if name == "taken" else "headland", False]
    # custom leaves the wind to the weather, and dynamic brings its own
    assert out["one"]["winds"] == [None, None] and out["dynamic"]["winds"] == [None, 1]
    # the clock of the dynamic backdrop needs a living scene
    assert out["dynamic"]["running"] and not out["broken"]["running"]
    # and so it stops when the browser takes the canvas away for good
    assert out["taken"]["settled"] == [["cove", True], ["cove", False]]
    assert not out["taken"]["running"]
    # the next scene goes on from the place where the last one really stood
    assert after["moving"][-1] == "build headland 0.3 from dust of cove"
    # on the same coast the living scene is told, and custom stops the clock
    assert out["air"]["log"][-2:] == ["ready", "set cove night snow"]
    # between the standing light and the running day the scene gets its time
    assert out["custom"]["log"][-2:] == ["ready", "set cove night snow in 4"]
    assert out["back"]["log"][-2:] == ["ready", "set cove 0.7 storm wind day 240 in 4"]
    assert ["ready", True] in out["custom"]["clocks"] and not out["custom"]["running"]
    assert not out["asleep"]["running"]
    # a leaving scene has no clock, and a change of coast does not hurry the weather
    assert ["release cove", False] in out["moving"]["clocks"] and out["moving"]["running"]
    assert not [step for step in out["moving"]["log"] if step.startswith("set")]
    assert after["fails"][-1] == "build cove day"
    # the choice of the hand reaches a living scene at once, and a dynamic one hears nothing else
    assert out["hand"]["log"][-2:] == ["ready", 'set cove {"hand":"fog"}']
    assert out["still"]["log"][-2:] == ["ready", 'set cove {"hand":"fog"}']
    # and it does not cut short the way from the running day to the light of custom
    assert out["turning"]["log"][-3:] == [
        "ready", "set cove day calm in 4", 'set cove {"hand":"fog"}']
    assert out["carried"]["held"] == ["fog", "fog"]
    assert out["meanwhile"]["log"][-2].endswith(" fog")


POLL = """
import { createPoll } from "./poll.mjs";
async function play(readAt, { add = 0 } = {}) {
  let clock = 0, step = null, timers = 0, left = 1;
  const asked = [];
  const watch = createPoll({
    loading: () => left, now: () => clock,
    later(f, ms) { timers++; step = [f, clock + ms]; return 1; },
    cancel() { if (step) timers--; step = null; },
    async refresh() { asked.push(clock); if (clock >= readAt) left = 0; },
  });
  watch();
  while (step && clock < 1e8) {
    if (add && step[1] > add) { clock = add; add = 0; left++; watch(); continue; }
    const [f, at] = step;
    step = null; timers--; clock = at;
    await f();
    if (timers > 1) throw new Error("two questions at once");
  }
  return asked;
}
console.log(JSON.stringify({
  soon: await play(4000), queued: await play(200000), never: await play(Infinity),
  added: await play(Infinity, { add: 600100 }),
}));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_a_gift_that_waited_in_a_queue_still_reaches_the_open_page(tmp_path):
    shutil.copy(STATIC / "poll.js", tmp_path / "poll.mjs")
    (tmp_path / "run.mjs").write_text(POLL)
    done = subprocess.run(["node", str(tmp_path / "run.mjs")], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout)
    assert out["soon"] == [1500, 3000, 4500]
    # the page used to give up after ninety seconds
    assert 200_000 <= out["queued"][-1] <= 230_000
    # rarely after that, and not for ever: a question keeps the machine awake
    assert 870_000 < out["never"][-1] < 930_000 and len(out["never"]) < 100
    assert max(b - a for a, b in pairwise(out["never"])) == 30_000
    # a new gift does not wait for the rare question
    assert 601_600 in out["added"]


def test_a_gift_to_be_asked_for_again_later_is_not_polled():
    text = (STATIC / "page.js").read_text()
    assert 'item.status === "loading"' in text and "retry" not in text


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_every_coast_fits_the_engine(tmp_path):
    lands = list((STATIC / "scenes").glob("*/scene-coast.js"))
    assert lands
    for land in lands:
        both = tmp_path / land.parent.name
        shutil.copytree(STATIC / "scenes" / "engine", both)
        shutil.copytree(land.parent, both, dirs_exist_ok=True)
        (both / "package.json").write_text('{"type": "module"}')
        run = "import('./scene.js').then(m => { if (!m.createScene) process.exit(1); })"
        done = subprocess.run(["node", "-e", run], cwd=both, capture_output=True, text=True)
        assert done.returncode == 0, done.stderr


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
    assert "already has it" in page(mine=True, taken=True)
    # the empty one stays, so that a refusal has a place to land without a reload
    assert re.search(r'id="wish-taken"[^>]*></p>', page(mine=True))


@pytest.mark.parametrize("cover", ["", "/w/tok-1/cover?v=ab"])
@pytest.mark.parametrize("taken", [False, True])
def test_a_wishlist_changes_in_place(cover, taken):
    assert swapped(page(wish(), mine=True, cover=cover, taken=taken)) == {
        ".board-heading", "#wish-rename", "#wish-taken", ".board-cover", ".cover-remove"}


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
    asked = re.findall(rf"{assets.ROOT}/([\w./-]+)", page(mine=True))
    assert {"wish/page.css", "wish/page.js", "wish/edit.js", "upload.js"} <= set(asked)
    for name in asked:
        file = assets.FOLDER / name
        # a scene that is not drawn yet has no small picture, and its tile stays plain
        assert file.is_file() or (assets.ENGINE / file.name).is_file() or file.suffix == ".jpg"


def test_the_scripts_of_the_chosen_coast_come_in_one_round():
    text = page(backdrop=wishes.BACKDROP | {"coast": "headland"})
    early = re.findall(r'modulepreload" href="([^"]+)"', text)
    scene = {name.rsplit("/", 1)[1] for name in early if "/scenes/headland/" in name}
    # the first script and the last ones that a browser would hear of
    assert {"scene.js", "scene-worker.js", "scene-warm.js", "scene-random.js",
            "scene-shallows-glsl.js"} <= scene
    assert len(early) == len(set(early)) and "/scenes/cove/scene" not in text
    assert "edit.js" not in text


def test_the_haze_stands_still_for_a_reader_who_asked_for_it():
    # the shell stops the animations of every element, but `*` does not reach a ::before
    css = (STATIC / "page.css").read_text()
    calm = re.sub(r"@media \(prefers-reduced-motion: no-preference\) \{(?:[^{}]|\{[^{}]*\})*\}", "", css)
    assert calm != css and "wish-mist" in calm
    assert not re.search(r"\.wish-mist[^{}]*\{[^}]*animation", calm)


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_the_scripts_parse(tmp_path):
    inline = tmp_path / "boards.js"
    inline.write_text(re.search(r"<script>(.*)</script>", boardstyle.SCRIPT, re.S)[1])
    for path in (STATIC / "page.js", STATIC / "edit.js", STATIC / "backdrop.js",
                 STATIC / "cycle.js", STATIC / "stage.js", STATIC / "poll.js",
                 *(STATIC / "scenes").glob("*/*.js"),
                 STATIC.parent / "upload.js", STATIC.parent / "inplace.js", inline):
        done = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
