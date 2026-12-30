"""The scene behind a wishlist, played in node on a webgl that only takes notes."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from tglinks import wishweb

SCENES = Path(wishweb.__file__).parent / "static" / "wish" / "scenes"
COASTS = sorted(land.parent for land in SCENES.glob("*/scene-coast.js"))


def play(script, coast, folder):
    """a script of the fixtures beside a coast and the engine, as the site serves them"""
    shutil.copytree(SCENES / "engine", folder, dirs_exist_ok=True)
    shutil.copytree(coast, folder, dirs_exist_ok=True)
    shutil.copy(Path(__file__).parent / "fixtures" / script, folder)
    (folder / "package.json").write_text('{"type": "module"}')
    done = subprocess.run(["node", script], cwd=folder, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
@pytest.mark.parametrize("coast", COASTS, ids=lambda coast: coast.name)
def test_no_pipeline_is_built_after_the_whirl(coast, tmp_path):
    # a pass that draws in a new way needs its look in scene-rehearsal.js, and a dead look goes
    found = play("scene_opening.mjs", coast, tmp_path)
    assert {name: case["late"] for name, case in found.items()} == dict.fromkeys(found, [])
    assert not found["storm"]["idle"]
