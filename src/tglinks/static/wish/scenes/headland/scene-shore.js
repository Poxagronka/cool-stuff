// the two places of the coast that a height map alone cannot make: a cove under a
// bridge of rock, and a flat beach with its stones. every list has both.
import { rngOf, smooth } from "./scene-random.js";

/** the slope of the sand at the water. the sea lays its thin sheet on just this one */
export const SAND = 0.26;

/** where they are. `a` is half the width of the opening, `crown` its height */
export function shoreOf(seed) {
  const rnd = rngOf(`${seed}/shore`), near = (v, d) => v + (rnd() - 0.5) * 2 * d;
  const arch = { x: near(0, 0.03), z: near(0.2, 0.02), a: near(0.165, 0.012), crown: near(0.27, 0.015), top: near(0.33, 0.015), bend: near(-0.40, 0.04), // the opening looks at the viewer
    deep: near(0.95, 0.03) };
  return {
    arch,
    // a knob of rock at its right shoulder, with a level top for the fir of the first strike
    perch: { x: arch.x + 0.285, y: 0.2, z: 0.06, flat: 0.026, wide: 0.066 },
    // a bay of sand on the right: its waterline runs from the viewer to the foot of the arch, t is its direction
    beach: { x: near(0.32, 0.01), z: near(0.70, 0.01), half: near(0.56, 0.01), tx: -0.03, tz: -0.99955 },
  };
}

const BEND = 0.2; // how much the ends of the beach come forward

/** the way along the beach to the arch, and up it from the still sea */
export function onBeach({ beach: b }, x, z) {
  const al = (x - b.x) * b.tx + (z - b.z) * b.tz;
  return { al, up: (z - b.z) * b.tx - (x - b.x) * b.tz + BEND * al * al };
}

/** and back */
export function atBeach({ beach: b }, al, up) {
  const u = up - BEND * al * al;
  return [b.x + b.tx * al - b.tz * u, b.z + b.tz * al + b.tx * u];
}

/** 1 on the stretch of the coast that is sand. `sandy` in the shaders is the same */
export function sandy(shore, x, z) {
  const { al, up } = onBeach(shore, x, z);
  return (1 - smooth(0.62, 1, Math.abs(al) / shore.beach.half)) * smooth(-0.66, -0.40, up);
}

/** how far a place is from the water of the cove, negative in it */
export function cove({ arch }, x, z) {
  const dz = arch.z - z, r = arch.a * (1.12 + 1.1 * smooth(0.08, 0.5, dz)); // open water behind it, so the sky shows through
  return Math.hypot(x - arch.x - arch.bend * dz, Math.max(0, dz - arch.deep + r)) - r;
}

/** what holds the fir on its perch: rocks against the stem, and three roots between them */
export function footing({ perch: { x, z } }) {
  const at = (dx, dz, r, more) => ({ x: x + dx, z: z + dz, r, flat: 0.8, long: 1, turn: 90 * dx, sunk: 0.3, high: true, ...more });
  return [at(-0.015, 0.007, 0.0095), at(0.017, 0.004, 0.0085), at(0.004, 0.02, 0.006),
    ...[1.1, 2.2, 0.1].map((a) => at(0.01 * Math.cos(a), 0.01 * Math.sin(a), 0.0026, { long: 5, flat: 1, turn: a, sunk: 0.35 }))];
}

/** what lies on the sand: `r` the size, `long` for a log, and the first two stand in the wash */
export function stonesOf(seed, shore) {
  const rnd = rngOf(`${seed}/stones`), near = (v, d) => v + (rnd() - 0.5) * 2 * d, out = [];
  const lay = (al, up, r, more) => out.push({ x: atBeach(shore, al, up)[0], z: atBeach(shore, al, up)[1], r, flat: near(0.72, 0.14), long: 1, turn: near(0, 3), sunk: near(0.3, 0.2), ...more });
  lay(near(0.1, 0.03), near(0.06, 0.015), near(0.034, 0.003), { sunk: 0.2 });
  lay(near(-0.17, 0.03), near(0.075, 0.015), near(0.017, 0.002), { sunk: 0.2 });
  // a fall from the end of the cliff: large by the wall, smaller outwards
  for (let i = 0; i < 15; i++) {
    const t = (i + rnd()) / 15;
    lay(0.50 - 0.30 * t ** 1.2 + near(0, 0.02), 0.02 + 0.30 * rnd() * (1 - 0.3 * t), 0.040 * (1 - t) ** 1.3 + 0.007 + 0.006 * rnd());
  }
  for (let i = 0; i < 4; i++) lay(near(0.0, 0.2), near(0.42, 0.05), 0.007 + 0.013 * rnd());
  // pebbles in heaps and a little wood, where the highest waves leave them
  for (const c of [0.2, 0.02, -0.22]) {
    const x = near(c, 0.03);
    for (let i = 0; i < 13; i++) lay(x + near(0, 0.02) + near(0, 0.03), near(0.3, 0.018), 0.0028 + 0.004 * rnd() ** 2);
    if (c < 0.1) lay(x + near(0.05, 0.02), near(0.335, 0.012), near(0.0045, 0.001), { long: near(7, 2), flat: 0.9, turn: near(0, 0.4), sunk: 0.1 });
  }
  return out;
}

const LOOP = 44, WIDE = 84;

/** the tag of the bridge: rock with normals of its own, that does not fill the opening under it with stone */
export const BRIDGE = -2.25;

/** the bridge: rings of rock from one wall to the other, `tone` is made as on the land */
export async function bridge({ shore: { arch }, n, sun }, look, rest) {
  const pos = [], index = [], at = [], zc = arch.z - 0.062;
  const ends = [-1, 1].map((k) => look(arch.x + k * (arch.a + 0.09), zc, 0));
  for (let i = 0; i <= WIDE; i++) {
    if (i % 8 === 0) await rest();
    // the opening is walked by angle, its legs by length
    const p = (i / WIDE) * 2 - 1, k = Math.abs(p) / 0.72, t = Math.min(1, k) * 1.5708;
    const x = Math.sign(p) * (arch.a * Math.sin(t) + Math.max(0, k - 1) * 0.2);
    const under = k < 1 ? arch.crown * Math.cos(t) ** 0.7 + 0.03 * n(x * 13, 4.4) * (1 - k) : -0.06;
    const f = smooth(-arch.a - 0.09, arch.a + 0.09, x);
    const top = Math.max(arch.crown + 0.06, ends[0] + (ends[1] - ends[0]) * f - 0.008) + 0.055 * n(x * 7 + arch.x, 7.7) + 0.02 * n(x * 31, 1.2)
      + 0.045 * Math.exp(-(((x + 0.05) / 0.1) ** 2)) - 0.16 * smooth(1.0, 1.39, k);
    const thick = (0.062 + 0.02 * Math.min(1, k) + 0.035 * n(x * 7, 2.2)) * (1 - 0.7 * smooth(1.0, 1.39, k));
    for (let j = 0; j < LOOP; j++) {
      const a = (j / LOOP) * 6.2832, c = Math.cos(a), s = Math.sin(a), box = (v) => Math.sign(v) * Math.abs(v) ** 0.6;
      const y = (top + under) / 2 + ((top - under) / 2) * box(s), foot = 1 - smooth(0, 0.13, y);
      // it stands on wide feet, and the sea has eaten into it above them
      const z = zc + thick * box(c) * (1 + 0.5 * foot) + 0.045 * n(x * 13 + c, y * 11) + 0.018 * n(x * 41, y * 37 + c);
      const wide = Math.sign(x) * Math.min(1, k) * (-0.028 * foot + 0.03 * n(y * 14, Math.sign(x) * 3 + c * 0.5));
      at.push([arch.x + x + wide - arch.bend * (z - arch.z), y, z]);
      pos.push(...at[at.length - 1], BRIDGE);
    }
  }
  const quads = [], shade = roughness(n), normals = [];
  for (let i = 0; i < WIDE; i++) {
    if (i % 8 === 0) await rest();
    for (let j = 0; j < LOOP; j++) {
      const a = i * LOOP + j, b = i * LOOP + ((j + 1) % LOOP), c = a + LOOP, d = b + LOOP;
      index.push(a, c, b, b, c, d);
      const [top, low] = [at[i * LOOP + LOOP / 4], at[i * LOOP + (LOOP * 3) / 4]];
      // the lip over the opening and the edge of the top catch the light
      const near = (v, d) => Math.exp(-((((j + 0.5) / LOOP - v) / d) ** 2)), lip = near(0.13, 0.05) + 0.7 * near(0.87, 0.04);
      quads.push(quad([at[a], at[b], at[c], at[d]], [at[a][0], (top[1] + low[1]) / 2, zc], sun, lip));
      quads[quads.length - 1].tag = 255;
    }
  }
  for (let i = 0; i <= WIDE; i++) {
    if (i % 8 === 0) await rest();
    for (let j = 0; j < LOOP; j++) {
      const k = Math.min(i, WIDE - 1) * LOOP, m = [0, 0, 0];
      for (const q of [k + j, k + ((j + LOOP - 1) % LOOP), Math.max(0, k - LOOP) + j]) quads[q].normal.forEach((v, c) => { m[c] += v; });
      normals.push(...shade(at[i * LOOP + j], m));
    }
  }
  return { pos, index, quads, shade: normals };
}

/** the normal of a rock wall as bytes: broken by the noise, so that part of it always turns to the light */
export function roughness(n) {
  return ([x, y, z], m) => {
    const l = Math.hypot(...m) || 1, bend = [
      1.0 * n(x * 9 + z * 5, y * 6) + 0.7 * n(x * 27 + z * 11, y * 15) - 0.55, 0.5 * n(x * 13 - z * 7, y * 23 + 3) + 0.32, 0.5 * n(z * 15 + x * 4, y * 9 + 7)];
    const p = m.map((v, i) => v / l + bend[i]), k = Math.hypot(...p) || 1;
    return [...p.map((v) => Math.round(127.5 * (1 + v / k))), 255];
  };
}

/** a face with the light it gets. `mid` is a point inside the rock */
export function quad(at, mid, sun, lip) {
  const [A, B, C, D] = at, u = D.map((v, q) => v - A[q]), w = B.map((v, q) => v - C[q]);
  const m = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]], size = Math.hypot(...m) || 1;
  const out = m.reduce((sum, v, q) => sum + v * (A[q] + D[q] - 2 * mid[q]), 0) < 0 ? -1 : 1, normal = m.map((v) => (out * v) / size);
  const lit = Math.max(0, normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2]);
  return { at, area: size / 2, lip, normal, tone: Math.min(1, 0.27 + 0.56 * lit ** 1.7 + 0.5 * lip) };
}
