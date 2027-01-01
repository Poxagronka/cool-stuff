// walks round the circle of the day and prints where the key of a coast comes from against the
// disc as the page shows it: `off` css px beside the place under the disc, `turn` degrees since
// the step before, `up` of the key and `high` of the disc.
import path from "node:path";

const load = name => import(path.resolve(name));
const { BOX, Camera, RIDGE, sky } = await load("scene-coast.js"), { aim, lane, lightAt } = await load("scene-day.js");
const { shoreOf } = await load("scene-shore.js"), STEPS = 1440, out = [];
const angle = (a, b) => Math.acos(Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0) / Math.hypot(...a) / Math.hypot(...b))) * 180 / Math.PI;
for (const [vw, vh] of [[1440, 900], [390, 844]]) for (const scroll of [0, 200]) {
  const cam = new Camera(), land = { shore: shoreOf("light") };
  cam.update(vw, vh, scroll, 0);
  let last;
  for (let i = 0; i <= STEPS; i++) {
    const l = lightAt(i / STEPS), place = sky(cam, land, l), body = l.moon ? place.uMoon : place.uBody;
    const key = aim(l, lane(cam.vp, body), BOX, RIDGE.plane), strength = Math.hypot(...key);
    if (strength < 0.01) { last = null; continue; }
    // from the middle of the land towards the light, along the ground, as far as the range
    const x = BOX.x0 + BOX.w / 2, z = BOX.z0 + BOX.d / 2, foot = cam.project(x + key[0] * (RIDGE.plane - z) / key[2], 0, RIDGE.plane);
    out.push({
      page: `${vw}+${scroll}`, source: l.sun ? "sun" : l.moon ? "moon" : "stars", hour: l.moon ? l.lunar : l.hour, strength, due: l.strength,
      off: Math.abs(foot.x - body[0] * vw), turn: last ? angle(key, last) : 0, up: key[1] / strength, high: body[1] * vh,
    });
    last = key;
  }
}
console.log(JSON.stringify(out));
