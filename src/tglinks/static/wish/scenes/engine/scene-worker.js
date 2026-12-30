// off the thread of the page: the waves, or first the coast and then a channel for every lightning.
import { bakeTiles } from "./scene-ocean.js";
import { build, transfers } from "./scene-build.js";
import { Discharge } from "./scene-discharge.js";
import { retry, rngOf } from "./scene-coast.js";
import { Sight } from "./scene-targets.js";

let sight;
async function coast(request) {
  const made = await build(request), { solid, survey } = made.mesh;
  // the page takes the arrays with it. the lightning is solved on a copy
  if (survey) sight = new Sight(solid.pos.slice(), { ...survey, triangles: survey.triangles.slice() });
  self.postMessage(made, transfers(made));
}

async function tiles({ small }) {
  const made = await bakeTiles(small);
  self.postMessage(made, transfers(made));
}

function channel({ source, hit, seed, eye }) {
  const arc = new Discharge(), cam = { eye };
  const clear = (x, y, z) => sight.clear(cam, x, y, z);
  // a mountain can screen an entire growth front. retry here before
  // asking the main thread to choose a different cloud and electrode.
  for (let n = 0; n < 4 && !arc.ready; n++) {
    const rnd = rngOf(n ? seed + "/retry/" + n : seed);
    // try a steeper descent on alternate sides of a screening ridge
    const origin = n ? retry(source, hit, n, rnd) : source;
    arc.start(origin, hit, rnd);
    while (!arc.ready && !arc.failed) arc.advance(clear);
  }
  if (arc.failed) return self.postMessage({ failed: true });
  // transfer the solved trunk and ribbons. the frontier stays here.
  const { x, y, z, parent, length, order, current, at, tangent, phase, count, end, written } = arc;
  const arrays = { x, y, z, parent, length, order, current, at, tangent, phase };
  self.postMessage({ ...arrays, count, end, written, source: arc.source, ready: true }, Object.values(arrays).map((a) => a.buffer));
}

self.onmessage = ({ data }) => {
  if (data.hit) return channel(data);
  (data.tiles ? tiles : coast)(data).catch((error) => self.postMessage({ error: String(error) }));
};
