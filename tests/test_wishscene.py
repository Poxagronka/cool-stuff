"""The scene behind a wishlist, played in node on a webgl that only takes notes."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from tglinks import wishweb

SCENES = Path(wishweb.__file__).parent / "static" / "wish" / "scenes"
COASTS = sorted(land.parent for land in SCENES.glob("*/scene-coast.js"))


@pytest.fixture(scope="module", params=COASTS, ids=lambda coast: coast.name)
def scene(request, tmp_path_factory):
    """a coast with the engine beside it, as the site serves them"""
    if not shutil.which("node"):
        pytest.skip("no node here")
    folder = tmp_path_factory.mktemp("scene")
    shutil.copytree(SCENES / "engine", folder, dirs_exist_ok=True)
    shutil.copytree(request.param, folder, dirs_exist_ok=True)
    for script in ("scene_opening.mjs", "scene_impact.mjs", "scene_light.mjs", "scene_stones.mjs"):
        shutil.copy(Path(__file__).parent / "fixtures" / script, folder)
    (folder / "package.json").write_text('{"type": "module"}')
    return folder


@pytest.fixture(scope="module")
def opening(scene):
    done = subprocess.run(["node", "scene_opening.mjs"], cwd=scene, capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def test_strikes_overlap_and_fade_on_their_own_clocks(scene):
    subprocess.run(["node", "scene_impact.mjs"], cwd=scene, check=True, timeout=30)


@pytest.fixture(scope="module")
def light(scene):
    done = subprocess.run(["node", "scene_light.mjs"], cwd=scene, capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def test_a_loose_stone_casts_a_shadow_and_changes_nothing_else(scene):
    done = subprocess.run(["node", "scene_stones.mjs"], cwd=scene, capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    for mesh in json.loads(done.stdout):
        assert mesh["stones"] > 20 and mesh["cells"] > 100
        assert mesh["low"] == mesh["far"] == mesh["other"] == 0, mesh


def test_the_light_comes_from_the_disc_on_the_page(light):
    # the stars have no disc. a phone keeps the disc on the page, and the light comes from there
    assert {step["page"] for step in light} == {"1440+0", "1440+200", "390+0", "390+200"}
    assert max(step["off"] for step in light if step["source"] != "stars") < 0.5


def test_the_light_does_not_turn_at_once(light):
    # a whole round has 1440 steps, and one source gives way to the next when both are out
    assert max(step["turn"] for step in light) < 1
    assert max(abs(step["strength"] - step["due"]) for step in light) < 1e-9


@pytest.mark.parametrize("source", ["sun", "moon"])
def test_the_light_climbs_and_falls_with_its_disc(light, source):
    for page in ("1440+0", "390+0"):
        arc = [step for step in light if step["source"] == source and step["page"] == page]
        # the circle starts after the sunrise, so the arc is put in order first
        arc.sort(key=lambda step: step["hour"])
        top = max(range(len(arc)), key=lambda i: arc[i]["up"])
        assert abs(arc[top]["hour"]) < 0.15 and arc[top]["high"] > max(step["high"] for step in arc) - 12
        rising, falling = arc[:top + 1], arc[top:][::-1]
        for way in (rising, falling):
            assert all(a["up"] <= b["up"] for a, b in zip(way, way[1:]))
            assert way[0]["high"] < way[-1]["high"] - 50


def test_no_pipeline_is_built_after_the_whirl(opening):
    # a pass that draws in a new way needs its look in scene-rehearsal.js, and a dead look goes
    played = opening["played"]
    assert {name: case["late"] for name, case in played.items()} == dict.fromkeys(played, [])
    assert not played["storm"]["idle"]


def test_a_browser_without_a_gpu_gets_no_scene_and_keeps_no_workers(opening):
    assert opening["slow"] == [[None, 1]] * 3


# without motion the whole land comes in one frame, and the page would stand still for a second
@pytest.mark.parametrize("kind", ["works", "reduced", "guest"])
def test_a_worker_builds_every_pipeline_before_the_first_grain(opening, kind):
    works = opening["helped"][kind]
    assert not works["missed"] and not works["late"]
    assert works["drawn"] == 1 and works["ended"]


def test_a_guest_waits_for_nothing_that_only_the_owner_can_ask_for(opening):
    assert not opening["helped"]["guest"]["idle"]


@pytest.mark.parametrize("kind", ["breaks", "silent"])
def test_a_worker_that_is_of_no_help_does_not_keep_the_scene(opening, kind):
    helped = opening["helped"][kind]
    assert helped["drawn"] == 1 and helped["ended"] and helped["longest"] <= 8000


# the whirl comes alone and in a hurry, the others in a row
@pytest.mark.parametrize("name", ["whirl", "light"])
def test_a_program_that_is_refused_once_is_built_again(opening, name):
    once = opening["refused"][name]
    assert once["alive"]
    assert {what: times for what, times in once["links"].items() if times > 1} == {name: 2}
    assert len(once["said"]) == 1 and f"{name}: metal says no" in once["said"][0]


def test_a_program_that_is_refused_twice_leaves_the_page_its_still_picture(opening):
    # no scene is a picture to the page, see "broken" in test_wishweb.py
    twice = opening["refused"]["twice"]
    assert not twice["alive"] and twice["links"]["light"] == 2
    assert len(twice["said"]) == 2 and all("light: metal says no" in line for line in twice["said"])


def test_nothing_is_built_again_on_a_context_that_is_lost(opening):
    assert opening["refused"]["lost"] == {"alive": False, "links": {"whirl": 1}, "said": []}


def test_a_canvas_that_was_taken_from_a_hidden_page_may_come_back(opening):
    assert opening["taken"]["given"] == 0 and opening["taken"]["drawn"]


def test_a_worker_builds_the_pipelines_again_for_a_canvas_that_came_back(opening):
    assert opening["taken"]["asked"] == 2


def test_the_hand_moves_the_land_and_the_fog_or_the_fog_only(opening):
    land, fog = opening["hand"]["all"], opening["hand"]["fog"]
    assert land["flew"] and land["stirred"]
    # with everything at home the pieces cost no pass
    assert not fog["flew"] and fog["stirred"]


def test_the_pieces_land_when_the_choice_changes_in_their_flight(opening):
    flew = opening["hand"]["turned"]["flew"]
    before, after = [n for n in flew if n < 1200], [n for n in flew if n >= 1200]
    # they need seconds to come home under a hand that never stops, and then nothing flies
    assert before[0] < 230 and 300 < before[-1] < 1100
    assert after


def test_the_first_flight_does_not_touch_the_map_of_the_air(opening):
    # a new texture is bound where it is made, and the clouds of that frame would read it
    assert opening["hand"]["all"]["flew"] and opening["hand"]["all"]["airs"] == 1


def test_a_new_finger_knows_nothing_of_the_last_one(opening):
    # with the old distance a finger that rests would be carried over the land by the new one
    assert opening["resting"] == {"stroked": True, "dropped": 1, "pushed": False}


def test_the_ground_of_the_fog_is_whole_again_after_a_flight_nobody_watched(opening):
    assert opening["holed"] == [1, 0]


def test_the_ground_of_flying_land_is_drawn_every_other_step(opening):
    # it is a mask with a soft edge then, and nobody sees the step between
    assert opening["pace"] == 30
