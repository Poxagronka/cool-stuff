// the landscape, grown from a seed: a high range at the back, a low valley in
// front of it, a cliff coast that faces the viewer, and stacks out in the water.
// x runs to the right, z towards the viewer, the still sea is y = 0.
import { pause } from "./scene-gl.js";

export const BOX = { x0: -1.55, z0: -1.3, w: 3.4, d: 2.5 };
const SUN = [-0.72, 0.5, 0.48];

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
  const tall = near(0.27, 0.03), a = rnd() * 50, b = rnd() * 50;
  const stacks = Array.from({ length: 4 }, (_, i) => ({
    x: near([-0.22, 0.2, 0.72, 1.18][i], 0.11), out: 0.12 + 0.13 * rnd(), r: 0.028 + 0.024 * rnd(), h: tall * (0.45 + 0.5 * rnd()),
  }));
  const coast = (x) => 0.28 - 0.88 * (1 - smooth(-1.15, -0.32, x)) + 0.24 * n(x * 1.7 + a, 3.3) + 0.09 * n(x * 4.6, a);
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

  /** height, and how far inland the place is (negative in the sea) */
  const at = (x, z, out) => {
    const lean = smooth(-1.15, -0.32, x);
    let u = (coast(x) - z) * (0.66 + 0.34 * Math.abs(lean * 2 - 1));
    if (u > -0.16 && u < 0.25) {
      // buttresses and cracks run straight down, so they hardly depend on z
      const bend = x + 0.05 * n(x * 6 + a, z * 5);
      const wide = n(bend * 5.2 + b, z * 1.5), big = 1 - Math.abs(n(bend * 9 + z * 2.5, a + z * 2)) * 2.4;
      const fine = Math.abs(n(bend * 27 + b, z * 9)) * n(x * 6, b);
      u += (0.075 * wide + 0.026 * big + 0.05 * fine - 0.012) * (0.35 + 0.65 * lean);
    }
    let h;
    if (u <= 0) h = -0.03 + Math.max(-0.2, u * 1.6);
    else {
      const top = 0.03 + (tall + 0.17 * n(x * 2.3, b) + 0.05 * n(x * 8, a)) * smooth(-0.62, -0.12, x);
      const s = u / 0.07 + 0.35 * n(x * 7 + b, z * 4);
      // one sheer wall. a ledge breaks it in places, at a height that wanders
      const step = 0.62 + 0.5 * n(x * 2.9, a + 4), some = smooth(-0.05, 0.25, n(x * 3.7 + b, 8.1));
      const sheer = smooth(0, 0.38, s), split = step * smooth(0, 0.24, s) + (1 - step) * smooth(0.5, 0.8, s);
      const wall = sheer + (split - sheer) * some;
      const floor = 0.04 + 0.02 * n(x * 6, z * 6);
      h = top * wall * (1 - 0.86 * smooth(0.1, 0.42, u)) + floor * smooth(0.1, 0.42, u) + 0.012 * n(x * 17, z * 17) * wall;
    }
    let range = 0;
    for (const [px, pz, ph, pr] of peaks) {
      const dx = x - px + 0.07 * n(z * 3.1 + px, x * 2), dz = (z - pz) * 1.42;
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
      // a pillar with one shoulder
      h = Math.max(h, s.h * (0.55 * (1 - smooth(1, 1.25, r)) + 0.45 * (1 - smooth(0.45, 0.75, r))) - 0.01);
    }
    out[0] = h;
    out[1] = u;
  };
  return { at, rnd, n };
}

/** two sweeps of a chamfer: how far every cell is from the nearest marked one */
function distance(mark, W, H, cell) {
  const d = new Float32Array(W * H).fill(9), q = cell * Math.SQRT2;
  for (let i = 0; i < d.length; i++) if (mark[i]) d[i] = 0;
  for (let y = 1; y < H; y++) {
    for (let x = 1, i = y * W + 1; x < W - 1; x++, i++) {
      d[i] = Math.min(d[i], d[i - 1] + cell, d[i - W] + cell, d[i - W - 1] + q, d[i - W + 1] + q);
    }
  }
  for (let y = H - 2; y >= 0; y--) {
    for (let x = W - 2, i = y * W + x; x > 0; x--, i--) {
      d[i] = Math.min(d[i], d[i + 1] + cell, d[i + W] + cell, d[i + W + 1] + q, d[i + W - 1] + q);
    }
  }
  return d;
}

const ROWS = 64; // made in one go, about 20 ms, then the page gets a turn

/** everything the shaders read about the place: height, shore distance, valley, tone */
export async function buildLand(seed, cell) {
  const shape = shapeOf(seed), { rnd, n } = shape;
  const W = Math.round(BOX.w / cell) + 1, H = Math.round(BOX.d / cell) + 1;
  const h = new Float32Array(W * H), inland = new Float32Array(W * H), out = [0, 0];
  for (let j = 0, i = 0; j < H; j++) {
    if (j % ROWS === 0) await pause();
    for (let k = 0; k < W; k++, i++) {
      shape.at(BOX.x0 + k * cell, BOX.z0 + j * cell, out);
      h[i] = out[0];
      inland[i] = out[1];
    }
  }
  const toLand = distance(h.map((v) => (v > 0 ? 1 : 0)), W, H, cell);
  const toSea = distance(h.map((v) => (v > 0 ? 0 : 1)), W, H, cell);
  const map = new Float32Array(W * H * 4), weight = new Float32Array(W * H);
  const l = Math.hypot(...SUN), sun = SUN.map((v) => v / l);
  for (let j = 0, i = 0; j < H; j++) {
    if (j % ROWS === 0) await pause();
    for (let k = 0; k < W; k++, i++) {
      const x = BOX.x0 + k * cell, z = BOX.z0 + j * cell, y = h[i];
      const at = (a, b) => h[clamp(j + b, 0, H - 1) * W + clamp(k + a, 0, W - 1)];
      const gx = (at(1, 0) - at(-1, 0)) / (2 * cell), gz = (at(0, 1) - at(0, -1)) / (2 * cell);
      const up = 1 / Math.sqrt(1 + gx * gx + gz * gz);
      const lit = Math.max(0, (-gx * sun[0] + sun[1] - gz * sun[2]) * up);
      const crest = clamp((y - (at(3, 0) + at(-3, 0) + at(0, 3) + at(0, -3)) / 4) / cell * 0.55, -1, 1);
      const cold = smooth(0.36, 0.56, y + 0.12 * n(x * 9, z * 9)) * smooth(0.2, 0.46, up);
      const rock = 0.07 + 0.68 * lit ** 1.5;
      let tone = rock + (0.24 + 1.1 * lit - rock) * cold;
      tone = clamp(tone * (1 + 0.5 * crest) + 0.1 * Math.max(0, crest));
      const low = 1 - smooth(0.1, 0.3, y);
      const plume = Math.exp(-(((x + 0.78) / 0.36) ** 2) - ((z + 0.02 + (x + 0.78) * 0.5) / 0.24) ** 2);
      map[i * 4] = y;
      map[i * 4 + 1] = y > 0 ? -toSea[i] : toLand[i];
      map[i * 4 + 2] = clamp(Math.max(low * smooth(0.13, 0.32, inland[i]), plume));
      map[i * 4 + 3] = tone;
      if (y > -0.01) weight[i] = (0.25 + 1.5 * tone + 1.2 * Math.max(0, crest)) * Math.min(6, 1 / up);
    }
  }
  return { map, W, H, cell, weight, rnd };
}
