"""The panel of the backdrop: which choices are saved, and what a refusal leaves behind."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from tglinks import wishweb

STATIC = Path(wishweb.__file__).parent / "static" / "wish"

# the few parts of the page that backdrop.js touches
PAGE = """
export const sent = [], shown = [], said = [], on = {}, error = { textContent: "" };
export const values = { coast: "cove", auto: "false", light: "day", weather: "calm", fog: "20", hand: "all" };
export const page = { open: true };
const answers = [];
export const send = (path, look) => {
  sent.push(look);
  return new Promise(go => answers.push(go));
};
export const why = () => "No.", say = text => said.push(text);
export const setBackdrop = look => shown.push(look);
const turn = () => new Promise(go => setTimeout(go, 1));
export const answer = async (ok, status) => { answers.shift()({ ok, status }); await turn(); };
export async function pick(weather) {
  values.weather = weather;
  on.input(); on.change();
  await turn();
}
const field = name => ({
  get value() { return values[name]; },
  set value(next) { values[name] = String(next); },
  get valueAsNumber() { return Number(values[name]); },
  setAttribute() {}, nextElementSibling: {},
});
const elements = Object.fromEntries(Object.keys(values).map(name => [name, field(name)]));
const form = { elements, addEventListener: (name, act) => { on[name] = act; } };
const panel = {
  querySelector: name => name === "form" ? form : error,
  addEventListener() {}, get popover() { return page.old ? undefined : "auto"; },
  matches() { if (page.old) throw new SyntaxError("no such selector"); return page.open; },
};
globalThis.document = { getElementById: () => panel, querySelector: () => ({}) };
globalThis.FormData = class { * [Symbol.iterator]() { yield* Object.entries(values); } };
"""
RUN = """
import { answer, error, on, page, pick, said, sent, shown, values } from "./page.mjs";
import { start } from "./backdrop.mjs";
start({ id: 1, backdrop: { coast: "cove", auto: false, light: "day", weather: "calm", fog: 20, hand: "all" } });
const out = {}, names = list => list.map(look => look.weather);
await pick("rain"); await pick("storm"); await pick("snow");
out.busy = names(sent);
await answer(true);
out.queued = names(sent);
await answer(false);
out.refused = { ...values, shown: shown.at(-1), error: error.textContent, sent: sent.length };
page.open = false;
await pick("windy"); await answer(false);
out.closed = { weather: values.weather, said: said.length };
await pick("windy"); await pick("snow"); await answer(false);
out.newer = [values.weather, sent.at(-1).weather];
await answer(true);
out.first = sent[0];
let before = sent.length;
await pick("rain"); await answer(false, 0);
out.again = names(sent.slice(before));
await answer(true);
out.lost = [values.weather, said.length];
before = sent.length;
values.hand = "fog";
await pick("calm"); await answer(false, 0); await answer(false, 0);
out.hand = [sent.at(-1).hand, shown.at(-1).hand, values.hand];
out.dead = [values.weather, said.length, sent.length - before];
page.old = true;
await pick("storm"); await answer(false);
out.old = [values.weather, said.length];
page.old = false; page.open = true;
const line = Object.getOwnPropertyDescriptor(error, "textContent");
let broken = false;
Object.defineProperty(error, "textContent", {
  configurable: true, get: () => "", set(text) { if (text) { broken = true; throw new Error("no"); } },
});
process.once("unhandledRejection", () => {});
await pick("windy"); await answer(false);
Object.defineProperty(error, "textContent", line);
before = sent.length;
await pick("snow");
out.after = [broken, sent.length - before];
on.submit({ preventDefault() { out.stays = true; } });
console.log(JSON.stringify(out));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_the_last_choice_is_saved_and_a_refused_one_is_taken_back(tmp_path):
    script = (STATIC / "backdrop.js").read_text()
    for path in ("../upload.js", "./page.js"):
        assert f'"{path}"' in script
        script = script.replace(f'"{path}"', '"./page.mjs"')
    for name, text in (("backdrop", script), ("page", PAGE), ("run", RUN)):
        (tmp_path / f"{name}.mjs").write_text(text)
    done = subprocess.run(["node", str(tmp_path / "run.mjs")], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout)
    assert out["first"] == {"coast": "cove", "auto": False, "light": "day", "weather": "rain",
                            "fog": 20, "hand": "all"}
    # one request at a time, and what was passed over is never sent
    assert out["busy"] == ["rain"] and out["queued"] == ["rain", "snow"]
    # the panel and the scene go back to what the server has
    refused = out["refused"]
    assert refused["weather"] == refused["shown"]["weather"] == "rain" and refused["sent"] == 2
    assert refused["error"].startswith("The backdrop was not saved.")
    assert out["closed"] == {"weather": "rain", "said": 1}
    # a refusal of an older choice does not take the newer one back
    assert out["newer"] == ["snow", "snow"]
    # a lost answer is asked for once more, and only then the choice is taken back
    assert out["again"] == ["rain", "rain"] and out["lost"] == ["rain", 1]
    assert out["hand"] == ["fog", "all", "all"]
    assert out["dead"] == ["rain", 2, 2]
    # a browser without popovers says it in the toast, and an error never stops the saving
    assert out["old"] == ["rain", 3]
    assert out["after"] == [True, 1]
    assert out["stays"]
