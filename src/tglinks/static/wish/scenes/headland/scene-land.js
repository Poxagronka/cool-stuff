// the landscape, grown from a seed: a high range at the back, a low valley in
// front of it, a cliff coast that faces the viewer, and stacks out in the water.
// x runs to the right, z towards the viewer, the still sea is y = 0.
import { pause } from "./scene-gl.js";
import { RELIEF as SUN } from "./scene-moods.js";
import { clamp, noiseOf, rngOf, smooth } from "./scene-random.js";
import { cove, onBeach, SAND, sandy, shoreOf, stonesOf } from "./scene-shore.js";
import { woods } from "./scene-forest.js";

export const BOX = { x0: -1.55, z0: -1.3, w: 3.4, d: 2.5 };

/** the shape as functions of the place, all its choices made once */
function shapeOf(seed) {
  const rnd = rngOf(seed), n = noiseOf(rnd);
  const near = (v, d) => v + (rnd() - 0.5) * 2 * d;
  const peaks = [
    [near(0.62, 0.1), -0.8, near(0.6, 0.04), 0.72], [near(-0.16, 0.05), near(-0.95, 0.04), near(0.46, 0.05), 0.42],
    [near(1.04, 0.1), near(-0.84, 0.05), near(0.56, 0.06), 0.6], [near(-0.52, 0.08), near(-0.95, 0.05), near(0.46, 0.06), 0.5],
    [near(1.55, 0.1), -0.7, near(0.56, 0.08), 0.55], [near(-1.05, 0.08), -1.05, near(0.3, 0.05), 0.45],
  ];
  const tall = near(0.215, 0.02), a = rnd() * 50, b = rnd() * 50;
  const stacks = Array.from({ length: 4 }, (_, i) => ({
    x: near([-0.47, -0.36, -0.68, 1.5][i], 0.03), out: 0.1 + 0.13 * rnd(), r: 0.028 + 0.024 * rnd(), h: tall * (0.45 + 0.5 * rnd()),
  }));
  const shore = shoreOf(seed), { arch } = shore;
  const byArch = (x) => Math.exp(-(((x - arch.x) / (x > arch.x ? 0.22 : 0.26)) ** 2));
  const coast = (x) => {
    const c = 0.28 - 0.88 * (1 - smooth(-1.15, -0.32, x)) + 0.24 * n(x * 1.7 + a, 3.3) + 0.09 * n(x * 4.6, a);
    return c + (arch.z - c) * byArch(x);
  };
  for (const s of stacks) s.z = coast(s.x) + s.out;
  shore.stacks = stacks;
  const stones = stonesOf(seed, shore);

  const ridged = (x, z) => {
    let sum = 0, amp = 0.62, w = 1, f = 2.1;
    for (let o = 0; o < 5; o++) {
      let r = 1 - Math.abs(n(x * f + a + o * 7.7, z * f + b)) * 1.9;
      r = r < 0 ? 0 : r * r;
      sum += r * amp * w;
      w = clamp(r * 1.6);
      amp *= 0.42;
      f *= 2.07;
    }
    return sum;
  };

  /** all that does not change from the range to the viewer */
  const column = (x) => ({
    x, lean: smooth(-1.15, -0.32, x), ledge: byArch(x), front: coast(x), crack: n(x * 6, b),
    wild: 0.03 + (tall + 0.14 * n(x * 2.3, b) + 0.05 * n(x * 8, a)) * smooth(-0.62, -0.12, x) * (1 - 0.85 * smooth(0.18, 0.34, x)),
    around: Math.exp(-(((x - arch.x) / 0.5) ** 4)),
    // a ledge breaks the wall in places, at a height that wanders
    step: 0.62 + 0.5 * n(x * 2.9, a + 4), some: smooth(-0.05, 0.25, n(x * 3.7 + b, 8.1)),
  });

  /** height, and how far inland the place is (negative in the sea) */
  const at = ({ x, lean, ledge, front, crack, wild, around, step, some }, z, out) => {
    const sand = sandy(shore, x, z);
    let u = (front - z) * (0.66 + 0.34 * Math.abs(lean * 2 - 1));
    if (u > -0.16 && u < 0.25) {
      // buttresses and cracks run straight down, so they hardly depend on z
      const bend = x + 0.05 * n(x * 6 + a, z * 5);
      const wide = n(bend * 5.2 + b, z * 1.5), big = 1 - Math.abs(n(bend * 9 + z * 2.5, a + z * 2)) * 2.4;
      const fine = Math.abs(n(bend * 27 + b, z * 9)) * crack;
      u += (0.075 * wide + 0.026 * big + 0.05 * fine - 0.012) * (0.35 + 0.65 * lean) * (1 - sand) * (1 - 0.75 * ledge);
    }
    if (ledge > 0.2) u = Math.min(u, cove(shore, x, z) + 0.05 * n(x * 11, z * 11) + 0.02 * n(x * 29, z * 29));
    let h;
    if (u <= 0) h = -0.03 + Math.max(-0.2, u * 1.6);
    else {
      // behind the arch the rock is low, so the sky and the range show through the opening
      const free = 1 - 0.85 * smooth(0.12, 0.30, arch.z - z);
      const crag = (0.07 * n(x * 8 + b, z * 6) + 0.04 * n(x * 21, z * 18 + a)) * smooth(0.02, 0.12, u) + (0.05 * n(x * 24 + 3, z * 14) + 0.03 * n(x * 51, z * 33)) * ledge;
      const top = (wild + (arch.top - wild) * ledge + crag) * (1 - around + around * free);
      const s = u / 0.07 + 0.35 * n(x * 7 + b, z * 4);
      // one sheer wall
      const sheer = smooth(0, 0.38, s), split = step * smooth(0, 0.24, s) + (1 - step) * smooth(0.5, 0.8, s);
      const wall = sheer + (split - sheer) * some;
      const floor = 0.04 + 0.02 * n(x * 6, z * 6);
      h = top * wall * (1 - 0.86 * smooth(0.1, 0.42, u)) + floor * smooth(0.1, 0.42, u) + 0.012 * n(x * 17, z * 17) * wall;
    }
    if (sand > 0) {
      u += (onBeach(shore, x, z).up - u) * sand;
      // the floor of the shallows is close under the water: this low, the eye looks far along
      // it through the thin sheet, and an edge of the ground would show there
      const flat = u < 0 ? -0.02 * (1 - Math.exp(u * 14)) : SAND * 0.38 * (1 - Math.exp(-u * 2.6)) + (0.014 + 0.03 * n(x * 4, z * 9) + 0.02 * n(x * 9, z * 13)) * smooth(0.4, 0.66, u);
      h += (Math.max(-0.2, flat) - h) * sand;
    }
    let range = 0;
    for (const [px, pz, ph, pr] of peaks) {
      const dz = (z - pz) * 1.42;
      if (Math.abs(dz) >= pr || Math.abs(x - px) >= pr + 0.07) continue; // too far for any noise
      const dx = x - px + 0.07 * n(z * 3.1 + px, x * 2);
      const c = 1 - Math.sqrt(dx * dx + dz * dz) / pr;
      if (c > 0) range += (ph * c ** 1.1) ** 5;
    }
    if (range > 0) {
      const e = range ** 0.2;
      h = Math.max(h, 0) * smooth(0, 0.05, u + 0.02) + e * (0.36 + 0.82 * ridged(x + 0.05 * n(x * 4, z * 4), z));
      if (u < 0) h = Math.min(h, 0.02 + e);
    }
    for (const s of stacks) {
      const dx = x - s.x, dz = z - s.z, d = Math.sqrt(dx * dx + dz * dz);
      if (d > s.r * 2) continue;
      const r = d / s.r + 0.55 * n(x * 34, z * 34 + b);
      if (r > 1.25) continue;
      // a pillar that narrows
      h = Math.max(h, s.h * (0.6 * (1 - smooth(0.75, 1.25, r)) + 0.4 * (1 - smooth(0.2, 0.8, r))) - 0.01);
    }
    const { perch } = shore;
    if (Math.abs(x - perch.x) < perch.wide && Math.abs(z - perch.z) < perch.wide) {
      const d = Math.hypot(x - perch.x, z - perch.z) + 0.012 * n(x * 31, z * 31), top = perch.y + 0.004 * n(x * 60, z * 60);
      h = Math.max(h, top * (1 - smooth(perch.flat, perch.wide, d)));
    }
    out[0] = h;
    out[1] = u;
  };
  return { at, column, rnd, n, shore, stones };
}

/**
 * every 16th row first, then the rows between. one after another they would bring sea, beach
 * and peaks in turn, and the browser would compile the same function anew for each
 */
async function scattered(rows, rest, row) {
  for (let first = 0; first < 16; first++) {
    for (let j = first; j < rows; j += 16) {
      await rest();
      row(j);
    }
  }
}

/** two sweeps of a chamfer: how far every cell is from the nearest marked one */
async function distance(h, W, H, cell, dry, rest) {
  const d = new Float32Array(W * H).fill(9), q = cell * Math.SQRT2;
  for (let i = 0; i < d.length; i++) if ((h[i] > 0) === dry) d[i] = 0;
  const down = (y) => {
    for (let x = 1, i = y * W + 1; x < W - 1; x++, i++) {
      if (!d[i]) continue;
      d[i] = Math.min(d[i], d[i - 1] + cell, d[i - W] + cell, d[i - W - 1] + q, d[i - W + 1] + q);
    }
  };
  const back = (y) => {
    for (let x = W - 2, i = y * W + x; x > 0; x--, i--) {
      if (!d[i]) continue;
      d[i] = Math.min(d[i], d[i + 1] + cell, d[i + W] + cell, d[i + W + 1] + q, d[i + W - 1] + q);
    }
  };
  for (let y = 1; y < H; y++) {
    if (y % 32 === 1) await rest();
    down(y);
  }
  for (let y = H - 2; y >= 0; y--) {
    if (y % 32 === 0) await rest();
    back(y);
  }
  return d;
}

/** the mean over `r` cells to both sides, along each line of one channel */
function soften(map, channel, lines, len, row, step, r) {
  const line = new Float32Array(len);
  for (let j = 0; j < lines; j++) {
    const at = (k) => (j * row + k * step) * 4 + channel;
    for (let k = 0; k < len; k++) line[k] = map[at(k)];
    let sum = line[0] * r;
    for (let k = 0; k < r; k++) sum += line[k];
    for (let k = 0; k < len; k++) {
      sum += line[Math.min(len - 1, k + r)];
      map[at(k)] = sum / (2 * r + 1);
      sum -= line[Math.max(0, k - r)];
    }
  }
}

/** everything the shaders read about the place: height, shore distance, fog level, tone */
export async function buildLand(seed, cell, rest = pause) {
  const shape = shapeOf(seed), { rnd, n, shore, stones } = shape, { arch } = shore;
  const W = Math.round(BOX.w / cell) + 1, H = Math.round(BOX.d / cell) + 1;
  const h = new Float32Array(W * H), inland = new Float32Array(W * H), out = [0, 0];
  const columns = Array.from({ length: W }, (_, k) => shape.column(BOX.x0 + k * cell));
  await scattered(H, rest, (j) => {
    for (let k = 0, i = j * W; k < W; k++, i++) {
      shape.at(columns[k], BOX.z0 + j * cell, out);
      h[i] = out[0];
      inland[i] = out[1];
    }
  });
  await rest();
  const toLand = await distance(h, W, H, cell, true, rest);
  const toSea = await distance(h, W, H, cell, false, rest);
  const map = new Float32Array(W * H * 4), weight = new Float32Array(W * H), grit = new Uint8Array(W * H), wood = new Uint8Array(W * H);
  await scattered(H, rest, (j) => {
    for (let k = 0, i = j * W; k < W; k++, i++) {
      const x = BOX.x0 + k * cell, z = BOX.z0 + j * cell, y = h[i];
      const at = (a, b) => h[clamp(j + b, 0, H - 1) * W + clamp(k + a, 0, W - 1)];
      const east = at(1, 0), west = at(-1, 0), near = at(0, 1), back = at(0, -1);
      const gx = (east - west) / (2 * cell), gz = (near - back) / (2 * cell);
      const up = 1 / Math.sqrt(1 + gx * gx + gz * gz);
      const lit = Math.max(0, (-gx * SUN[0] + SUN[1] - gz * SUN[2]) * up);
      const crest = clamp((y - (at(3, 0) + at(-3, 0) + at(0, 3) + at(0, -3)) / 4) / cell * 0.55, -1, 1);
      // the sharp edge of a ridge, which the wide one above blurs
      const edge = clamp((4 * y - east - west - near - back) / cell * 0.7);
      const cold = y < 0.24 ? 0 : smooth(0.36, 0.56, y + 0.12 * n(x * 9, z * 9)) * smooth(0.2, 0.46, up);
      const rock = 0.055 + 0.63 * lit ** 1.65;
      let tone = rock + (0.24 + 1.1 * lit - rock) * cold;
      tone = clamp(tone * (1 + 0.46 * crest) + (0.082 * Math.max(0, crest) + 0.19 * edge) * (0.42 + 0.58 * lit));
      // the near walls are seen from close by, so their grains show in the shadow too
      tone = Math.min(1, tone + 0.17 * smooth(0.8, 0.5, up) * smooth(-0.55, -0.35, z));
      const low = 1 - smooth(0.1, 0.3, y);
      const plume = Math.exp(-(((x + 0.78) / 0.36) ** 2) - ((z + 0.02 + (x + 0.78) * 0.5) / 0.24) ** 2);
      // vapour lies in the cove, and a tongue of it hangs out under the bridge
      const in1 = arch.z - 0.19 - z, lair = 1.35 * Math.exp(-(((x - arch.x - arch.bend * 0.19) / 0.13) ** 2) - (in1 / 0.16) ** 2);
      const sand = sandy(shore, x, z) * (1 - smooth(0.62, 0.76, inland[i])) * (1 - smooth(0.01, 0.04, y - SAND * Math.max(0, inland[i])));
      const far = y > 0 ? -toSea[i] : toLand[i];
      const trees = woods(shape, x, z, y, up, inland[i]);
      map[i * 4] = y;
      // the grid would show in the line of the water, so the beach has the exact way
      map[i * 4 + 1] = far + (-inland[i] - far) * sand;
      // not how much fog there is but how high it stands: over the ground in the
      // lowland, and below it where there is none, so that it ends in a round edge
      const lies = Math.max(low * smooth(0.13 + 0.45 * sand, 0.32 + 0.45 * sand, inland[i]), plume, lair);
      map[i * 4 + 2] = Math.min(Math.max(y, 0), 0.2) - 0.07 + (0.138 - 0.024 * smooth(-0.1, -0.6, z)) * lies;
      map[i * 4 + 3] = sand ? tone + ((0.9 + 0.22 * n(x * 4, z * 9)) * (1 - 0.45 * smooth(0.36, 0.7, inland[i])) - tone) * sand : tone;
      // no sun on the floor of the forest, and weed where the highest waves end
      const drift = sand && Math.exp(-(((inland[i] - 0.315 - 0.07 * n(x * 3.1, 6.6) - 0.02 * n(x * 17, 1.1)) / 0.008) ** 2)) * smooth(-0.1, 0.15, n(x * 8, 2.2));
      map[i * 4 + 3] *= (1 - 0.7 * trees) * (1 - 0.7 * drift * sand);
      if (y > -0.01 - 0.02 * sand) weight[i] = (0.25 + 1.5 * tone + 1.2 * Math.max(0, crest) + 1.6 * edge) * Math.min(6, 1 / up) * (1 - sand) * (1 - 0.8 * trees) + 1.3 * sand;
      grit[i] = sand * 255;
      wood[i] = trees * 255;
    }
  });
  await rest();
  // it fills the hollows and finds a level, so its surface is the land with the relief taken out
  for (const r of [0.08, 0.05]) {
    for (const [lines, len, row, step] of [[H, W, W, 1], [W, H, 1, W]]) {
      await rest();
      soften(map, 2, lines, len, row, step, Math.round(r / cell));
    }
  }
  await rest();
  // the sand is dark where a stone keeps the light off it
  for (const { x, z, r } of stones) {
    const near = Math.ceil((r * 2.4) / cell), k0 = Math.round((x - BOX.x0) / cell), j0 = Math.round((z - BOX.z0) / cell);
    for (let j = Math.max(0, j0 - near); j <= Math.min(H - 1, j0 + near); j++) {
      for (let k = Math.max(0, k0 - near); k <= Math.min(W - 1, k0 + near); k++) {
        // it falls away from the sun
        const d = Math.hypot(BOX.x0 + k * cell - x - r * 0.35, BOX.z0 + j * cell - z + r * 0.1);
        map[(j * W + k) * 4 + 3] *= 1 - 0.75 * (1 - smooth(r * 0.9, r * 1.9, d));
      }
    }
  }
  return { seed, map, W, H, cell, weight, grit, wood, box: BOX, rnd, n, shore, stones, sun: SUN };
}
