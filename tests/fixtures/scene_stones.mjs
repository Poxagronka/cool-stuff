// bakes the light of a coast with its loose stones and with the same stones as plain rock, and
// prints what the stones change in the map: `low` stones under their own top, `far` cells of the
// canopy away from every stone, `other` cells of the three channels that have to stay.
import path from "node:path";

const load = name => import(path.resolve(name)), rest = async () => {};
const { BOX, buildCoast, geography } = await load("scene-coast.js"), { bakeLight } = await load("scene-bake.js"), out = [];
for (const small of [false, true]) {
  const { land, mesh } = await buildCoast("light", small, rest), { W, cell, map } = land, v = mesh.solid.pos;
  const made = await bakeLight(land, mesh, rest), top = geography(land).uHeights[2] / 255, stones = [];
  for (let i = 0; i < v.length; i += 4) {
    if (v[i + 3] !== -2) continue;
    const k = Math.round((v[i + 2] - BOX.z0) / cell) * W + Math.round((v[i] - BOX.x0) / cell), up = v[i + 1] - map[4 * k];
    if (up > 0.02 && up < 0.1) stones.push([k, v[i + 1]]);
    v[i + 3] = -1.6;
  }
  const plain = await bakeLight(land, mesh, rest), near = new Set();
  let low = 0, far = 0, other = 0, cells = 0;
  for (const [k, y] of stones) if (made[4 * k + 1] * top < y) low++;
  // a stone of less than 2 cm has a skirt too, so every vertex counts here
  for (let i = 0; i < v.length; i += 4) if (v[i + 3] === Math.fround(-1.6)) near.add(Math.round((v[i + 2] - BOX.z0) / cell) * W + Math.round((v[i] - BOX.x0) / cell));
  const n = Math.ceil(0.025 / cell);
  for (let k = 0; k < made.length / 4; k++) {
    for (const c of [0, 2, 3]) if (made[4 * k + c] !== plain[4 * k + c]) other++;
    if (made[4 * k + 1] === plain[4 * k + 1]) continue;
    cells++;
    let by = false;
    for (let z = -n; z <= n && !by; z++) for (let x = -n; x <= n && !by; x++) by = near.has(k + x + z * W);
    if (!by) far++;
  }
  out.push({ small, stones: stones.length, cells, low, far, other });
}
console.log(JSON.stringify(out));
