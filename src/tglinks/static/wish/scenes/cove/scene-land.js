// the landscape, grown from a seed: a high range at the back, a low valley in
// front of it, a cliff coast that faces the viewer, and stacks out in the water.
// x runs to the right, z towards the viewer, the still sea is y = 0.
import { RELIEF as SUN } from "./scene-moods.js";
import { pause } from "./scene-gl.js";
import { cove, sandy, shoreOf, strand } from "./scene-shore.js";

export const BOX = { x0: -1.55, z0: -1.3, w: 3.4, d: 2.5 };

export function rngOf(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** gradient noise, about -0.7..0.7 */
function noiseOf(rnd) {
  const perm = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    const a = rnd() * 6.2832;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  perm.copyWithin(256, 0, 256);
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = i & 255, b = j & 255;
    const p = perm[a] + b, q = perm[a + 1] + b;
    const k0 = perm[p], k1 = perm[q], k2 = perm[p + 1], k3 = perm[q + 1];
    const fu = u * u * u * (u * (u * 6 - 15) + 10), fv = v * v * v * (v * (v * 6 - 15) + 10);
    const n0 = gx[k0] * u + gy[k0] * v, n1 = gx[k1] * (u - 1) + gy[k1] * v;
    const n2 = gx[k2] * u + gy[k2] * (v - 1), n3 = gx[k3] * (u - 1) + gy[k3] * (v - 1);
    const top = n0 + (n1 - n0) * fu;
    return top + (n2 + (n3 - n2) * fu - top) * fv;
  };
}

/** the shape as functions of the place, all its choices made once */
function shapeOf(seed) {
  const rnd = rngOf(seed), n = noiseOf(rnd);
  const near = (v, d) => v + (rnd() - 0.5) * 2 * d;
  const peaks = [
    [near(0.5, 0.16), -0.8, near(0.84, 0.05), 0.72], [near(-0.02, 0.1), near(-0.86, 0.05), near(0.6, 0.07), 0.58],
    [near(1.04, 0.1), near(-0.84, 0.05), near(0.68, 0.08), 0.6], [near(-0.52, 0.08), near(-0.95, 0.05), near(0.46, 0.06), 0.5],
    [near(1.55, 0.1), -0.7, near(0.56, 0.08), 0.55], [near(-1.05, 0.08), -1.05, near(0.3, 0.05), 0.45],
  ];
  const tall = near(0.179, 0.018), a = rnd() * 50, b = rnd() * 50;
  const stacks = Array.from({ length: 4 }, (_, i) => ({
    x: near([-0.51, 0.19, -0.68, 1.26][i], 0.032), out: 0.08 + 0.10 * rnd(), r: 0.028 + 0.024 * rnd(), h: tall * (0.4 + 0.43 * rnd()),
  }));
  const shore = shoreOf(seed), { arch, beach } = shore;
  const byArch = (x) => 1 - smooth(arch.a, 0.37, Math.abs(x - arch.x));
  const coast = (x) => {
    const c = 0.28 - 0.88 * (1 - smooth(-1.15, -0.32, x)) + 0.24 * n(x * 1.7 + a, 3.3) + 0.09 * n(x * 4.6, a);
    // the beach lies in a shallow bay, and the arch stands where the title ends
    const bay = 1 - smooth(beach.half * 0.7, beach.half + 0.045, Math.abs(x - beach.x)), c1 = c + (strand(shore, x) - c) * bay;
    return c1 + (arch.z - c1) * byArch(x);
  };
  for (const s of stacks) s.z = coast(s.x) + s.out;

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
    wild: 0.03 + (tall + 0.14 * n(x * 2.3, b) + 0.05 * n(x * 8, a)) * smooth(-0.62, -0.12, x) * (1 - 0.4 * smooth(0.95, 1.15, x)),
    saddle: 1 - smooth(arch.a + 0.03, arch.a + 0.154, Math.abs(x - arch.x)),
    // a ledge breaks the wall in places, at a height that wanders
    step: 0.62 + 0.5 * n(x * 2.9, a + 4), some: smooth(-0.05, 0.25, n(x * 3.7 + b, 8.1)),
  });

  /** height, and how far inland the place is (negative in the sea) */
  const at = ({ x, lean, ledge, front, crack, wild, saddle, step, some }, z, out) => {
    const sand = sandy(shore, x, z);
    let u = (front - z) * (0.66 + 0.34 * Math.abs(lean * 2 - 1));
    if (u > -0.16 && u < 0.25) {
      // buttresses and cracks run straight down, so they hardly depend on z
      const bend = x + 0.05 * n(x * 6 + a, z * 5);
      const wide = n(bend * 5.2 + b, z * 1.5), big = 1 - Math.abs(n(bend * 9 + z * 2.5, a + z * 2)) * 2.4;
      const fine = Math.abs(n(bend * 27 + b, z * 9)) * crack;
      const fall = smooth(-0.16, -0.085, u) * (1 - smooth(0.12, 0.25, u));
      u += (0.075 * wide + 0.026 * big + 0.05 * fine - 0.012) * (0.35 + 0.65 * lean) * (1 - sand) * (1 - 0.75 * ledge) * fall;
    }
    if (Math.abs(x - arch.x) < 0.57 && z > -0.59) {
      const cut = cove(shore, x, z) + 0.026 * n(x * 11, z * 11) + 0.014 * n(x * 29, z * 29);
      // fade along the inlet contour rather than down a meridian of the ridge
      u -= Math.max(0, u - cut) * (1 - smooth(0.066, 0.214, cut));
    }
    let h;
    if (u <= 0) h = -0.03 + Math.max(-0.2, u * 1.6);
    else {
      const shoulder = arch.top - saddle * (0.069 + 0.019 * n(x * 8, z * 7));
      const top = (wild + (shoulder - wild) * ledge) * (1 - 0.72 * smooth(0.19, 0.38, arch.z - z) * ledge);
      const s = u / 0.07 + 0.35 * n(x * 7 + b, z * 4);
      // one sheer wall
      const sheer = smooth(0, 0.38, s), split = step * smooth(0, 0.24, s) + (1 - step) * smooth(0.5, 0.8, s);
      const wall = sheer + (split - sheer) * some;
      const floor = 0.052 + 0.036 * n(x * 4, z * 5);
      h = top * wall * (1 - 0.9 * smooth(0.105, 0.37, u)) + floor * smooth(0.1, 0.37, u) + 0.008 * n(x * 17, z * 17) * wall;
    }
    if (sand > 0) {
      const flat = u < 0 ? 0.24 * u : 0.135 * (1 - Math.exp(-u * 1.85)) + (0.02 + 0.04 * n(x * 5, z * 5)) * smooth(0.34, 0.53, u);
      h += (Math.max(-0.2, flat) - h) * sand;
    }
    // two wooded spurs curling round the pool of low fog
    if (u > 0.07 && z > -0.76 && z < 0.23) {
      const spine = z + 0.16 - 0.20 * Math.sin(x * 4.7 + 0.8) - 0.09 * n(x * 3, z * 4);
      const roll = 0.093 * Math.exp(-((spine / 0.158) ** 2)) + 0.042 * n(x * 4.1 + a, z * 3);
      h += roll * smooth(0.07 + 0.31 * sand, 0.24 + 0.3 * sand, u) * smooth(-0.76, -0.45, z) * (1 - smooth(0.09, 0.23, z));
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
      const stone = ridged(x + 0.05 * n(x * 4, z * 4), z);
      h = Math.max(h, 0) * smooth(0, 0.05, u + 0.02) + e * (0.389 + 0.762 * stone);
      if (h > 0.755) h = 0.755 + 0.38 * (h - 0.755);
      if (u < 0) h = Math.min(h, 0.02 + e);
    }
    for (const s of stacks) {
      const dx = x - s.x, dz = z - s.z, d = Math.sqrt(dx * dx + dz * dz);
      if (d > s.r * 2) continue;
      const r = d / s.r + 0.55 * n(x * 34, z * 34 + b);
      if (r > 1.25) continue;
      // a pillar with one shoulder
      h = Math.max(h, s.h * (0.55 * (1 - smooth(1, 1.25, r)) + 0.45 * (1 - smooth(0.45, 0.75, r))) - 0.01);
    }
    out[0] = h;
    out[1] = u;
  };
  shore.stacks = stacks;
  return { at, column, rnd, n, shore };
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

/** everything the shaders read about the place: height, shore distance, valley, tone */
export async function buildLand(seed, cell, rest = pause) {
  const shape = shapeOf(seed), { rnd, n, shore } = shape, { arch } = shore;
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
  const map = new Float32Array(W * H * 4), weight = new Float32Array(W * H), grit = new Uint8Array(W * H);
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
      // a single water table crosses the low ridges. the depth pass will
      // stop it at trees and rock, including the near face of each spur.
      const basin = y >= 0.34 ? 0 : smooth(-0.88, -0.55, z) * (1 - smooth(-0.12, 0.12, z + 0.083 * n(x * 3, z * 4)));
      const low = basin * (1 - smooth(0.21, 0.34, y));
      const plume = Math.exp(-(((x + 0.748 + z * 0.41) / 0.38) ** 2) - ((z + 0.02) / 0.40) ** 2);
      const tongue = Math.exp(-(((x + 0.545 - z * 0.18) / 0.176) ** 2) - ((z - 0.135) / 0.225) ** 2);
      // vapour lies in the cove, and a tongue of it hangs out under the bridge
      const dz = arch.z - z, lair = Math.exp(-(((x - arch.x - arch.bend * dz) / arch.a) ** 2) - ((dz - 0.225) / 0.203) ** 2);
      const sand = sandy(shore, x, z) * (1 - smooth(0.395, 0.5, inland[i])) * (1 - smooth(0.01, 0.04, y - 0.26 * Math.max(0, inland[i])));
      const far = y > 0 ? -toSea[i] : toLand[i];
      map[i * 4] = y;
      // the grid would show in the line of the water, so the beach has the exact way
      map[i * 4 + 1] = far + (-inland[i] - far) * sand;
      const dry = sand * (1 - smooth(0.32, 0.475, inland[i]));
      map[i * 4 + 2] = clamp(Math.max(low, plume, 0.77 * tongue, 1.43 * lair) * (1 - dry));
      map[i * 4 + 3] = sand ? tone + (0.83 + 0.12 * n(x * 4, z * 9) - tone) * sand : tone;
      if (y > -0.01 - 0.02 * sand) weight[i] = (0.22 + 1.5 * tone + 1.2 * Math.max(0, crest) + 1.6 * edge) * Math.min(6, 1 / up) * (1 - sand) + 1.08 * sand;
      grit[i] = sand * 255;
    }
  });
  return { seed, map, W, H, cell, weight, grit, rnd, n, shore, sun: SUN };
}
