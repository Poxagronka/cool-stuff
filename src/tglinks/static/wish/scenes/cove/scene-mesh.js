// turns the height map into what is drawn: a dark solid for the land and one
// for the sea, the points on both, and the places where waves hit the rock.
import { BOX } from "./scene-land.js";
import { bridge, sandy } from "./scene-shore.js";
import { pause } from "./scene-gl.js";
import { forest } from "./scene-forest.js";
import { strandline } from "./scene-strand.js";

const CENTRE = [0.15, -0.05], HALF = [1.62, 1.16];

/** the slab: a square of (s, t) pulled into a rounded, slightly uneven shape */
function place(s, t) {
  const wob = 1 + 0.022 * Math.sin(5 * s + 3 * t) + 0.016 * Math.sin(9 * t - 7 * s);
  return [CENTRE[0] + HALF[0] * s * Math.sqrt(1 - 0.32 * t * t) * wob, CENTRE[1] + HALF[1] * t * Math.sqrt(1 - 0.32 * s * s) * wob];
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

const packed = ({ pos, index, relief }) => ({ pos: new Float32Array(pos), index: new Uint32Array(index), relief });

class Points {
  constructor(rnd, most, normals = false) {
    if (normals) this.normals = new Uint8Array(most * 3);
    Object.assign(this, { rnd, count: 0, pos: new Float32Array(most * 3), meta: new Uint8Array(most * 4) });
  }

  /**
   * `hang` is how far under its surface the point is, for the cut sides. each one
   * takes the place of a random earlier one, which moves to the end: so the cloud
   * is always shuffled, and a slow machine can draw a prefix of it.
   */
  add(x, y, z, tone, size, hang = 0, tag = 0, normal) {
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
    // tags 253..255 are reserved for steep faces, loose stones and the bridge
    meta[j * 4 + 2] = size * 100; meta[j * 4 + 3] = tag || Math.min(252, hang * 400);
    this.count++;
  }
}

const inside = (x, z) => {
  // the slab's own mapping, turned back closely enough to clip points
  let s = (x - CENTRE[0]) / HALF[0], t = (z - CENTRE[1]) / HALF[1];
  // the slab is nowhere pulled in by more than a fifth, so from here no step leads out
  if (Math.abs(s) < 0.75 && Math.abs(t) < 0.75) return true;
  for (let i = 0; i < 4; i++) {
    const [px, pz] = place(s, t);
    s += (x - px) / HALF[0];
    t += (z - pz) / HALF[1];
  }
  return Math.max(Math.abs(s), Math.abs(t)) < 1;
};

const ROWS = 4;

/** the budget is the number of points on land, on the sea and on the cut sides */
export async function buildMesh(land, budget, fine, rest = pause) {
  const { W, H, cell, weight, grit, map, rnd, shore } = land, look = sampler(land);
  const trees = await forest(land, look, fine, rest);
  await rest();
  const solid = await sheet(rest, fine ? 280 : 170, fine ? 210 : 130, (x, z) => look(x, z, 0), (x, z) => look(x, z, 0) > -0.09);
  await rest();
  const arch = await bridge(land, look, rest), first = solid.pos.length / 4;
  for (const v of arch.pos) solid.pos.push(v);
  for (const v of arch.index) solid.index.push(v + first);
  await rest();
  // the sea reaches as far up the beach as a wave can
  const wet = (x, z) => look(x, z, 1) > (sandy(shore, x, z) > 0.12 ? -0.39 : 0);
  const water = await sheet(rest, fine ? 210 : 130, fine ? 150 : 96, () => 0, (x, z) => look(x, z, 1) > -0.05 || wet(x, z));
  await rest();

  // the slab is smaller than the map, so the budgets are never reached
  const rock = new Points(rnd, budget.land + budget.side, true), sea = new Points(rnd, budget.sea + budget.side);
  const field = await strandline(land, look, solid, rock, trees.roots, fine, rest);
  await rest();
  let sum = 0;
  for (let i = 0; i < weight.length; i++) sum += weight[i];
  await rest();
  const k = budget.land / sum;
  for (let j = 1, i; j < H - 1; j++) {
    if (j % ROWS === 0) await rest();
    i = j * W;
    for (let c = 0; c < W; c++, i++) {
      if (!weight[i]) continue;
      for (let n = Math.floor(weight[i] * k + rnd()); n > 0; n--) {
        const x = BOX.x0 + (c + rnd() - 0.5) * cell, z = BOX.z0 + (j + rnd() - 0.5) * cell;
        if (!inside(x, z)) continue;
        const tone = map[i * 4 + 3];
        // sand is fine and even
        if (grit[i] > 128) { rock.add(x, look(x, z, 0), z, tone * (0.12 + 0.22 * rnd()), 0.53); continue; }
        // a bare wall is grain, a crest or a snow field is light
        const grain = Math.min(1, weight[i] / (1.5 + 6 * tone));
        const nx = map[(i - 1) * 4] - map[(i + 1) * 4], nz = map[(i - W) * 4] - map[(i + W) * 4];
        const steep = Math.abs(nx) + Math.abs(nz) > 2.4 * cell;
        const inv = 1 / Math.sqrt(nx * nx + nz * nz + 4 * cell * cell);
        rock.add(x, look(x, z, 0), z, tone * (0.72 + 0.49 * rnd()) * (1 - 0.33 * grain),
          0.66 + 0.39 * tone - 0.1 * grain, 0, steep ? 253 : 0, [nx * inv, 2 * cell * inv, nz * inv]);
      }
    }
  }
  for (const { at: [a, b, c, d], area, lip, tone, normal } of arch.quads) {
    for (let m = Math.floor((area / cell ** 2) * k * (0.25 + 1.5 * tone + lip) + rnd()); m > 0; m--) {
      const u = rnd(), v = rnd(), p = (q) => (a[q] + (c[q] - a[q]) * u) * (1 - v) + (b[q] + (d[q] - b[q]) * u) * v;
      if (p(1) > 0) rock.add(p(0), p(1), p(2), tone * (0.62 + 0.5 * rnd()), 0.66 + 0.36 * tone, 0, 255, normal);
    }
  }
  const side = Math.round(Math.sqrt((budget.sea * HALF[0] * 1.29) / HALF[1])), deep = Math.round((side * HALF[1]) / HALF[0]);
  for (let j = 0; j < deep; j++) {
    if (j % ROWS === 0) await rest();
    for (let i = 0; i < side; i++) {
      const [x, z] = place(((i + rnd()) / side) * 2 - 1, ((j + rnd()) / deep) * 2 - 1);
      if (wet(x, z)) sea.add(x, 0, z, 0.5 + 0.5 * rnd(), 1);
    }
  }
  await rest();
  for (let i = 0; i < budget.side; i++) {
    if (i % 2600 === 0) await rest();
    const v = rnd() * 2 - 1, front = rnd() < 0.62;
    const [x, z] = front ? place(v, 0.999) : place(rnd() < 0.5 ? -0.999 : 0.999, v);
    // most of it near the surface, a few long strands below
    const strand = rnd() < 0.1, hang = strand ? 0.25 + 0.38 * rnd() : 0.34 * rnd() ** 1.8;
    const y = look(x, z, 0), drop = look(x, z, 1) > 0;
    (drop ? sea : rock).add(x, drop ? 0 : y, z, (strand ? 0.22 : 0.6) * (1 - hang * 1.5) * (0.5 + 0.8 * rnd()), 0.85, hang);
  }
  await rest();
  return { solid: packed(solid), water: packed(water), rock, sea, trees, field, spots: await spots(land, look, rest) };
}

/** spray sites `[x, z, out x, out z]` along the foot of the rocks, where a wave breaks */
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
      if (l < 0.02 || gz / l < -0.1 || sandy(land.shore, x, z) > 0.32 || !inside(x, z)) continue;
      // only steep places that look out to the open sea
      const high = Math.max(look(x - (gx / l) * 0.05, z - (gz / l) * 0.05, 0), look(x - (gx / l) * 0.03, z - (gz / l) * 0.03, 0));
      if (high < 0.05) continue;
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
