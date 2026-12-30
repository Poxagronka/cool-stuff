// what lies on the sand and at the foot of the cliff: rocks, pebbles and wood, and
// the marks they leave in the water that runs around them.
import { footing, onBeach, quad } from "./scene-shore.js";

export const FIELD = { x: 0.05, z: 0.08, size: 1.24, pixels: 256 };

// red holds back the tongue of water behind a stone, green is the bow and two seams of
// foam, blue marks the stones, so that no lightning strikes the sand under them. the sea
// is to the left of this beach, so all of it is laid along the beach and down it
function imprint(field, { tx, tz }, { x, z, r, long }) {
  const { pixels, size } = FIELD, k = size / pixels, far = r * Math.min(long, 3) * 2.8 + 0.01;
  const span = (v) => [Math.max(0, Math.floor((v - far) / k)), Math.min(pixels, Math.ceil((v + far) / k))];
  const [i0, i1] = span(x - FIELD.x), [j0, j1] = span(z - FIELD.z), much = Math.min(1, r / 0.032);
  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      const dx = (FIELD.x + (i + 0.5) * k - x) / r, dz = (FIELD.z + (j + 0.5) * k - z) / r;
      const a = dx * tx + dz * tz, down = dx * tz - dz * tx, d = Math.hypot(a, down), q = (j * pixels + i) * 4;
      const most = (c, v) => { field[q + c] = Math.max(field[q + c], v); };
      if (d < 1.5) most(2, 255);
      if (long > 1) continue;
      const bow = Math.exp(-18 * (d - 1.08) ** 2), seams = Math.exp(-16 * (Math.abs(a) - 0.85 - down * 0.14) ** 2 - 0.53 * (down + 1.22) ** 2);
      most(0, 255 * much * Math.exp(-1.35 * a * a - 0.32 * (down + 0.93) ** 2));
      most(1, 255 * much * Math.max(bow, seams * 0.7));
    }
  }
}

/** closed rocks, each a ball with a few flat faces cut off. `shade` holds their normals */
export async function boulders({ stones, shore, sun, rnd, n }, look, rest) {
  const pos = [], index = [], quads = [], shade = [], field = new Uint8Array(FIELD.pixels ** 2 * 4);
  for (const stone of [...stones, ...footing(shore)]) {
    await rest();
    const { x, z, r, flat, long, turn, sunk } = stone;
    if (look(x, z, 0) > 0.09 && !stone.high) continue; // not on top of the cliff
    if (!stone.high && onBeach(shore, x, z).up < 0.42) imprint(field, shore.beach, stone);
    const rings = r > 0.012 ? 18 : 5, wide = r > 0.012 ? 30 : 8, first = pos.length / 4, at = [];
    const cuts = Array.from({ length: 16 }, () => {
      const a = rnd() * 6.2832, y = rnd() * 1.5 - 0.5, l = Math.hypot(1, y);
      return [Math.cos(a) / l, y / l, Math.sin(a) / l, 0.55 + 0.3 * rnd()];
    });
    const y0 = look(x, z, 0) + r * flat * (1 - 2 * sunk), c = Math.cos(turn), s = Math.sin(turn);
    for (let i = 0; i <= rings; i++) {
      for (let j = 0; j < wide; j++) {
        const a = (j / wide) * 6.2832, b = (i / rings) * 3.1416, d = [Math.cos(a) * Math.sin(b), Math.cos(b), Math.sin(a) * Math.sin(b)];
        let q = 1;
        for (const [cx, cy, cz, way] of cuts) q = Math.min(q, way / Math.max(0.01, d[0] * cx + d[1] * cy + d[2] * cz));
        // broken faces: no edge is straight and no side is flat
        q *= 1 + 0.13 * n(d[0] * 2.7 + x * 90, d[1] * 2.7 + d[2] * 2.1) + 0.07 * n(d[2] * 7 + z * 90, d[1] * 7 - d[0] * 5);
        const px = d[0] * q * r * long, pz = d[2] * q * r;
        at.push([x + px * c - pz * s, y0 + d[1] * q * r * flat, z + px * s + pz * c]);
        pos.push(...at[at.length - 1], long > 1 ? -3 : -2);
      }
    }
    const normals = at.map(() => [0, 0, 0]);
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < wide; j++) {
        const a = i * wide + j, b = i * wide + ((j + 1) % wide), e = a + wide, f = b + wide;
        index.push(first + a, first + e, first + b, first + b, first + e, first + f);
        const face = quad([at[a], at[b], at[e], at[f]], [x, y0, z], sun, i < 2 ? 0.25 : 0);
        for (const v of [a, b, e, f]) for (let k = 0; k < 3; k++) normals[v][k] += face.normal[k] * face.area;
        quads.push({ ...face, tag: 254 });
      }
    }
    for (const m of normals) {
      const l = Math.hypot(...m) || 1;
      shade.push(...m.map((v) => Math.round(127.5 * (1 + v / l))), 255);
    }
  }
  return { pos, index, quads, shade, field };
}
