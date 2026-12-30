// turns the height map into what is drawn: a dark solid for the land and one
// for the sea, the points on both, and the places where waves hit the rock.
import { BOX } from "./scene-land.js";
import { AIM, EYE, gone, hiddenBy } from "./scene-camera.js";
import { bridge, roughness, sandy } from "./scene-shore.js";
import { boulders } from "./scene-strand.js";
import { forest } from "./scene-forest.js";
import { pause } from "./scene-gl.js";

const [EX, , EZ] = EYE, HEAD = Math.atan2(EX, EZ - 0.14), WIDTH = 0.8, SIDE = 0.2, NEXT = 0.2, Q = -0.5;

/** how far the land goes in a direction, counted from straight ahead to the right */
const reach = (a) => Math.min((EZ + 1.27) / Math.cos(a), a > 0 ? (1.8 - EX) / Math.sin(a) : a < 0 ? (EX + 1.5) / Math.sin(-a) : 9);

/** the slab is a fan before the viewer: s is the direction, t goes from the far end to the near one. it is fine where it is close,
    and turned to the side where a wide page shows more */
function place(s, t) {
  const a = s * WIDTH + SIDE - HEAD, u = (1 - t) / 2, d = (NEXT ** Q + (reach(a) ** Q - NEXT ** Q) * u) ** (1 / Q);
  return [EX + d * Math.sin(a), EZ - d * Math.cos(a)];
}

export function sampler({ map, W, H, cell }) {
  return (x, z, c) => {
    const u = Math.min(W - 1.001, Math.max(0, (x - BOX.x0) / cell)), v = Math.min(H - 1.001, Math.max(0, (z - BOX.z0) / cell));
    const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, k = (j * W + i) * 4 + c;
    const top = map[k] + (map[k + 4] - map[k]) * f, low = map[k + W * 4] + (map[k + W * 4 + 4] - map[k + W * 4]) * f;
    return top + (low - top) * g;
  };
}

/** a grid over the slab with a skirt that hangs from its rim */
async function sheet(rest, nx, nz, height, keep) {
  const pos = [], index = [], ok = [], row = nx + 1;
  for (let j = 0; j <= nz; j++) {
    if (j % 12 === 0) await rest();
    for (let i = 0; i <= nx; i++) {
      const [x, z] = place((i / nx) * 2 - 1, (j / nz) * 2 - 1);
      pos.push(x, height(x, z), z, 0);
      ok.push(keep(x, z));
    }
  }
  for (let j = 0; j < nz; j++) {
    if (j % 12 === 0) await rest();
    for (let i = 0; i < nx; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      if (ok[a] || ok[b] || ok[c] || ok[d]) index.push(a, c, b, b, c, d);
    }
  }
  const rim = [];
  for (let i = 0; i <= nx; i++) rim.push(nz * row + i);
  for (let j = nz - 1; j >= 0; j--) rim.push(j * row + nx);
  for (let i = nx - 1; i >= 0; i--) rim.push(i);
  for (let j = 1; j < nz; j++) rim.push(j * row);
  const base = pos.length / 4;
  for (const a of rim) pos.push(pos[a * 4], pos[a * 4 + 1], pos[a * 4 + 2], 1);
  rim.forEach((a, k) => {
    const b = rim[(k + 1) % rim.length], c = base + k, d = base + ((k + 1) % rim.length);
    if (ok[a] || ok[b]) index.push(a, c, b, b, c, d);
  });
  return { pos, index };
}

/** the near land is rock of its own, with a smooth broken normal: a wall is only one row of the grid, and its triangles would show */
async function cliffs(solid, { n, grit, W, cell }, look, rest) {
  const pos = [], index = [], shade = [], rough = roughness(n), twin = new Map(), left = [], e = 0.011, { pos: from } = solid;
  const normal = new Map(), at = (v) => {
    if (!normal.has(v)) {
      const x = from[v * 4], z = from[v * 4 + 2];
      normal.set(v, [look(x - e, z, 0) - look(x + e, z, 0), 2 * e, look(x, z - e, 0) - look(x, z + e, 0)]);
    }
    return normal.get(v);
  };
  const near = (a, b, c) => {
    // the highest corner counts: a wall may stand with one foot on the seabed
    const y = Math.max(from[a * 4 + 1], from[b * 4 + 1], from[c * 4 + 1]), z = from[a * 4 + 2];
    if (from[a * 4 + 3] || from[b * 4 + 3] || from[c * 4 + 3]) return false;
    // behind the arch only the foot: a shelf there is one row too, and a pale patch with straight sides
    if (z < -0.5 && (z < -0.72 || y > 0.12)) return false;
    // flat ground by the sand stays ground, or its edge would show where the sand begins
    const lies = level(a, b, c), most = lies < 0.6 ? 40 : 2;
    if ([a, b, c].some((v) => sandAt(from[v * 4], from[v * 4 + 2]) > most)) return false;
    return y > -0.05 && (y > 0.1 || lies < 0.85);
  };
  const sandAt = (x, z) => grit[Math.round((z - BOX.z0) / cell) * W + Math.round((x - BOX.x0) / cell)];
  // the upper normal of a triangle. its y is how level it lies, 1 is flat
  const upright = (a, b, c) => {
    const p = a * 4, q = b * 4, r = c * 4, ux = from[q] - from[p], uy = from[q + 1] - from[p + 1], uz = from[q + 2] - from[p + 2];
    const vx = from[r] - from[p], vy = from[r + 1] - from[p + 1], vz = from[r + 2] - from[p + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    return [nx, ny, nz].map((v) => (v * (ny < 0 ? -1 : 1)) / (Math.hypot(nx, ny, nz) || 1));
  };
  const level = (...of) => upright(...of)[1], walls = new Map();
  for (let i = 0; i < solid.index.length; i += 3) {
    if (i % 9000 === 0) await rest();
    if (!near(solid.index[i], solid.index[i + 1], solid.index[i + 2])) {
      left.push(solid.index[i], solid.index[i + 1], solid.index[i + 2]);
      continue;
    }
    const out = upright(solid.index[i], solid.index[i + 1], solid.index[i + 2]);
    for (let q = i; q < i + 3; q++) {
      if (out[1] < 0.6) walls.set(solid.index[q], out.map((v, k) => v + (walls.get(solid.index[q])?.[k] ?? 0)));
      const v = solid.index[q];
      if (!twin.has(v)) {
        const p = from.slice(v * 4, v * 4 + 3);
        twin.set(v, twin.size);
        pos.push(...p, -2);
        shade.push(...rough(p, at(v)));
      }
      index.push(twin.get(v));
    }
  }
  // the rim of a wall looks out from it and not up, or its snow would run down the whole face
  for (const [v, [x, , z]] of walls) {
    const k = twin.get(v) * 4;
    if (shade[k + 1] / 127.5 - 1 < 0.45) continue;
    const flat = 0.89 / (Math.hypot(x, z) || 1);
    [x * flat, 0.45, z * flat].forEach((q, i) => { shade[k + i] = 127.5 * (1 + q); });
  }
  solid.index = left;
  return { pos, index, shade, quads: [] };
}

const packed = ({ pos, index, relief }) => ({ pos: new Float32Array(pos), index: new Uint32Array(index), relief });

// a grain is as large on the screen wherever it lies, a little larger close to the eye.
// `fine` is a big screen: there a pixel is a smaller part of the picture
const AHEAD = [AIM[0] - EX, AIM[2] - EZ].map((v, _, all) => v / Math.hypot(...all));
const grainAt = (fine) => (x, z) => {
  const w = Math.max(0.2, (x - EX) * AHEAD[0] + (z - EZ) * AHEAD[1]);
  return Math.min(2.5, (fine ? 0.26 : 0.68) * (Math.min(1.8, w) * 1.35 + 0.5));
};

class Points {
  constructor(rnd, most, normals = false) {
    if (normals) this.normals = new Uint8Array(most * 3);
    Object.assign(this, { rnd, count: 0, pos: new Float32Array(most * 3), meta: new Uint8Array(most * 4) });
  }

  /**
   * `tag` is 253 for a steep face, 254 for a loose stone, 255 for the bridge. each one
   * takes the place of a random earlier one, which moves to the end: so the cloud
   * is always shuffled, and a slow machine can draw a prefix of it.
   */
  add(x, y, z, tone, size, tag = 0, normal) {
    const { pos, meta, normals, rnd } = this, n = this.count;
    if ((n + 1) * 3 > pos.length) return;
    const j = Math.floor(rnd() * (n + 1));
    for (let k = 0; k < 3; k++) {
      pos[n * 3 + k] = pos[j * 3 + k];
      if (!normals) continue;
      normals[n * 3 + k] = normals[j * 3 + k];
      normals[j * 3 + k] = normal ? 127.5 * (1 + normal[k]) : 128;
    }
    for (let k = 0; k < 4; k++) meta[n * 4 + k] = meta[j * 4 + k];
    pos[j * 3] = x; pos[j * 3 + 1] = y; pos[j * 3 + 2] = z;
    meta[j * 4] = Math.min(255, tone * 255); meta[j * 4 + 1] = rnd() * 255;
    meta[j * 4 + 2] = Math.min(255, size * 100); meta[j * 4 + 3] = tag;
    this.count++;
  }
}

const inside = (x, z) => {
  const a = Math.atan2(x - EX, EZ - z), d = Math.hypot(x - EX, z - EZ);
  return Math.abs(a + HEAD - SIDE) < WIDTH && d > NEXT && d < reach(a);
};
// a place far away needs fewer points for the same tone
const close = (x, z) => 1 / (0.1 + (x - EX) ** 2 + (z - EZ) ** 2) ** 0.8;

const ROWS = 4;

/** `budget` is the number of points on land and on the sea */
export async function buildMesh(land, budget, fine, rest = pause) {
  const { W, H, cell, weight, grit, map, rnd, shore } = land, look = sampler(land), hid = hiddenBy(look);
  const solid = await sheet(rest, 210, 160, (x, z) => look(x, z, 0), (x, z) => look(x, z, 0) > -0.09 && look(x, z, 1) < 0.2 && !gone(x, z) && !hid(x, look(x, z, 0), z));
  const grainOf = grainAt(fine);
  await rest();
  const walls = await cliffs(solid, land, look, rest);
  await rest();
  const stones = await boulders(land, look, rest);
  await rest();
  // the nearest first: then what they hide is not shaded. the skirt goes over the land behind it
  const rows = [], skirt = [];
  for (let i = solid.index.length - 3; i >= 0; i -= 3) {
    const [a, b, c] = solid.index.slice(i, i + 3);
    (solid.pos[a * 4 + 3] || solid.pos[b * 4 + 3] || solid.pos[c * 4 + 3] ? skirt : rows).push(a, b, c);
  }
  solid.index = [];
  const own = [walls, await bridge(land, look, rest), stones];
  await rest();
  for (const { pos, index } of own) {
    const first = solid.pos.length / 4;
    for (const v of pos) solid.pos.push(v);
    for (const v of index) solid.index.push(v + first);
  }
  for (const list of [rows, skirt]) for (const v of list) solid.index.push(v);
  solid.relief = new Uint8Array(solid.pos.length);
  let at = solid.relief.length - own.reduce((sum, o) => sum + o.shade.length, 0);
  for (const { shade } of own) {
    solid.relief.set(shade, at);
    at += shade.length;
  }
  await rest();
  // the sea reaches as far up the beach as a wave can
  const wet = (x, z) => look(x, z, 1) > (sandy(shore, x, z) > 0 ? -0.66 : 0);
  const water = await sheet(rest, 130, 96, () => 0, (x, z) => (look(x, z, 1) > -0.05 || wet(x, z)) && !gone(x, z));
  await rest();

  // the slab is smaller than the map, so the budgets are never reached
  const rock = new Points(rnd, budget.land * 1.1, true), sea = new Points(rnd, budget.sea * 1.4);
  let sum = 0;
  for (let i = 0; i < weight.length; i++) {
    if (i % 32768 === 0) await rest();
    const x = BOX.x0 + (i % W) * cell, z = BOX.z0 + Math.floor(i / W) * cell;
    sum += weight[i] = weight[i] && inside(x, z) ? weight[i] * close(x, z) : 0;
  }
  const k = budget.land / sum;
  for (let j = 1, i; j < H - 1; j++) {
    if (j % ROWS === 0) await rest();
    i = j * W;
    for (let c = 0; c < W; c++, i++) {
      if (!weight[i]) continue;
      for (let n = Math.floor(weight[i] * k + rnd()); n > 0; n--) {
        const x = BOX.x0 + (c + rnd() - 0.5) * cell, z = BOX.z0 + (j + rnd() - 0.5) * cell;
        if (!inside(x, z) || gone(x, z) || hid(x, look(x, z, 0), z)) continue;
        const tone = map[i * 4 + 3];
        // sand is fine and even
        if (grit[i] > 128) { rock.add(x, look(x, z, 0), z, tone * (0.12 + 0.22 * rnd()), 0.8 * grainOf(x, z)); continue; }
        // a bare wall is grain, a crest or a snow field is light
        const grain = Math.min(1, weight[i] / close(x, z) / (1.5 + 6 * tone));
        const nx = map[(i - 1) * 4] - map[(i + 1) * 4], nz = map[(i - W) * 4] - map[(i + W) * 4];
        const inv = 1 / Math.sqrt(nx * nx + nz * nz + 4 * cell * cell), steep = Math.abs(nx) + Math.abs(nz) > 2.4 * cell;
        rock.add(x, look(x, z, 0), z, tone * (0.72 + 0.49 * rnd()) * (1 - 0.33 * grain), (0.8 + 0.45 * tone) * grainOf(x, z),
          steep ? 253 : 0, [nx * inv, 2 * cell * inv, nz * inv]);
      }
    }
  }
  for (const { at: [a, b, c, d], area, lip, tone, normal, tag } of own.flatMap((o) => o.quads)) {
    for (let m = Math.floor((area / cell ** 2) * k * close(a[0], a[2]) * (0.25 + 1.5 * tone + lip) + rnd()); m > 0; m--) {
      const u = rnd(), v = rnd(), p = (q) => (a[q] + (c[q] - a[q]) * u) * (1 - v) + (b[q] + (d[q] - b[q]) * u) * v;
      if (p(1) > 0 && !gone(p(0), p(2))) rock.add(p(0), p(1), p(2), tone * (0.62 + 0.5 * rnd()), (0.8 + 0.45 * tone) * grainOf(p(0), p(2)), tag, normal);
    }
  }
  await rest();
  const trees = await forest(land, look, hid, fine, rest);
  await rest();
  const side = Math.round(Math.sqrt(budget.sea * 1.8)), deep = Math.round(side / 1.4);
  for (let j = 0; j < deep; j++) {
    if (j % ROWS === 0) await rest();
    for (let i = 0; i < side; i++) {
      const [x, z] = place(((i + rnd()) / side) * 2 - 1, ((j + rnd()) / deep) * 2 - 1);
      if (wet(x, z) && !gone(x, z)) sea.add(x, 0, z, 0.5 + 0.5 * rnd(), 1);
    }
  }
  await rest();
  return { solid: packed(solid), water: packed(water), rock, sea, trees, field: stones.field, spots: await spots(land, look, rest) };
}

/** `[x, z, out x, out z]` along the foot of the rocks, where a wave breaks */
async function spots(land, look, rest) {
  const { W, H, cell, map, rnd } = land, found = [];
  for (let j = 4; j < H - 4; j++) {
    if (j % 48 === 4) await rest();
    for (let c = 4; c < W - 4; c++) {
      const i = (j * W + c) * 4, d = map[i + 1];
      if (d <= 0 || d > cell * 1.5) continue;
      const x = BOX.x0 + c * cell, z = BOX.z0 + j * cell;
      const gx = look(x + 0.03, z, 1) - look(x - 0.03, z, 1), gz = look(x, z + 0.03, 1) - look(x, z - 0.03, 1);
      const l = Math.hypot(gx, gz);
      // only steep places that look out to the open sea
      const high = Math.max(look(x - (gx / l) * 0.05, z - (gz / l) * 0.05, 0), look(x - (gx / l) * 0.03, z - (gz / l) * 0.03, 0));
      if (l < 0.02 || gz / l < -0.1 || high < 0.05 || !inside(x, z)) continue;
      found.push([x, z, gx / l, gz / l]);
    }
  }
  const out = new Float32Array(48 * 4);
  if (found.length) for (let i = 0; i < 48; i++) out.set(found[Math.floor(((i + rnd()) / 48) * found.length)], i * 4);
  // and always some at the feet of the arch
  const { x, z, a } = land.shore.arch;
  for (let i = 0; i < 6; i++) out.set([x + (i % 2 ? a : -a) * (1 + 0.25 * rnd()), z + 0.01, 0, 1], i * 8 * 4);
  return out;
}
