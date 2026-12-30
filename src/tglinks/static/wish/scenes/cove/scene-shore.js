// the two places of the coast that a height map alone cannot make: a cove under a
// bridge of rock, and a flat beach that the waves run up. every list has both.
import { rngOf } from "./scene-land.js";

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** where they are. `a` is half the width of the opening, `crown` its height */
export function shoreOf(seed) {
  const rnd = rngOf(`${seed}/shore`), near = (v, d) => v + (rnd() - 0.5) * 2 * d;
  return {
    arch: {
      x: near(-0.09, 0.036), z: near(0.205, 0.018), a: near(0.151, 0.012), crown: near(0.181, 0.009),
      top: near(0.247, 0.012), bend: near(0.14, 0.09), deep: near(0.412, 0.03),
    },
    beach: { x: near(0.69, 0.023), z: near(0.323, 0.025), half: near(0.469, 0.018), slope: near(0.51, 0.07), phase: rnd() * 6.28 },
  };
}

/** returns one on the stretch of the coast that is sand. `sandy` in the shaders is the same */
export const sandy = ({ beach }, x, z) => 1 - smooth(0.67, 1, Math.abs(x - beach.x + 0.018 * Math.sin(z * 11)) / beach.half);

export function strand({ beach }, x) {
  const u = x - beach.x;
  return beach.z + u * (1.43 * u - beach.slope) + 0.014 * Math.sin(15 * u + beach.phase);
}

/** how far a place is from the water of the cove, negative in it */
export function cove({ arch }, x, z) {
  const dz = arch.z - z, r = arch.a * (1.04 + 0.27 * smooth(0.07, 0.24, dz));
  return Math.hypot(x - arch.x - arch.bend * dz, Math.max(0, dz - arch.deep + r)) - r;
}

const LOOP = 32, WIDE = 64;

/** the bridge: rings of rock from one wall to the other, `tone` is made as on the land */
export async function bridge({ shore: { arch }, n, sun }, look, rest) {
  const pos = [], index = [], at = [], zc = arch.z - 0.062;
  const ends = [-1, 1].map((k) => look(arch.x + k * (arch.a + 0.09), zc, 0));
  for (let i = 0; i <= WIDE; i++) {
    if (i % 8 === 0) await rest();
    // the opening is walked by angle, its legs by length
    const p = (i / WIDE) * 2 - 1, k = Math.abs(p) / 0.72, t = Math.min(1, k) * Math.PI * 0.5;
    const x = Math.sign(p) * (arch.a * Math.sin(t) + Math.max(0, k - 1) * 0.2);
    const lean = 0.082 + (arch.bend - 0.14) * 0.47;
    const u = x / arch.a;
    const under = k < 1 ? (arch.crown * (1 + lean * u) + 0.015 * n(x * 14, 4.4)) * Math.cos(t) ** 1.06 : -0.06;
    // both edges turn down into the abutments, even when the headlands
    // happen to be higher than the keystone
    const vault = arch.crown + 0.078 - 0.076 * (u - lean) ** 2;
    const wing = clamp(ends[x < 0 ? 0 : 1], 0.13, 0.214);
    const top = vault + (wing - vault) * smooth(0.82, 1.39, Math.abs(u))
      + 0.018 * n(x * 10 + arch.x, 7.7) + 0.009 * n(x * 31, 1.2);
    const thick = 0.05 + 0.012 * Math.min(1, k) + 0.02 * n(x * 7, 2.2);
    for (let j = 0; j < LOOP; j++) {
      const a = (j / LOOP) * 6.2832, c = Math.cos(a), s = Math.sin(a), box = (v) => Math.sign(v) * Math.abs(v) ** 0.48;
      const y = (top + under) / 2 + ((top - under) / 2) * box(s);
      const z = zc + thick * box(c) + 0.03 * n(x * 17 + c, y * 15) + 0.012 * n(x * 41, y * 37 + c);
      const flake = 0.012 * n(y * 32, x * 17 + z * 9);
      at.push([arch.x + x - arch.bend * (z - arch.z) + flake, y + flake * 0.65, z]);
      pos.push(...at[at.length - 1], -1);
    }
  }
  const quads = [];
  for (let i = 0; i < WIDE; i++) {
    if (i % 8 === 0) await rest();
    for (let j = 0; j < LOOP; j++) {
      const a = i * LOOP + j, b = i * LOOP + ((j + 1) % LOOP), c = a + LOOP, d = b + LOOP;
      index.push(a, c, b, b, c, d);
      const [A, B, C] = [at[a], at[b], at[c]], u = C.map((v, q) => v - A[q]), w = B.map((v, q) => v - A[q]);
      const m = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]], area = Math.hypot(...m);
      const out = m[2] * (A[2] - zc) + m[1] * (A[1] - (at[i * LOOP + LOOP / 4][1] + at[i * LOOP + (LOOP * 3) / 4][1]) / 2) < 0 ? -1 : 1;
      const lit = area ? Math.max(0, (out * (m[0] * sun[0] + m[1] * sun[1] + m[2] * sun[2])) / area) : 0;
      // the lip over the opening and the edge of the top catch the light
      const near = (v, d) => Math.exp(-((((j + 0.5) / LOOP - v) / d) ** 2)), lip = near(0.16, 0.05) + 0.6 * near(0.80, 0.032);
      quads.push({ normal: m.map(v => out * v / (area || 1)), at: [A, B, C, at[d]], area, lip, tone: clamp(0.04 + 0.52 * lit ** 1.8 + 0.64 * lip) });
    }
  }
  return { pos, index, quads };
}
