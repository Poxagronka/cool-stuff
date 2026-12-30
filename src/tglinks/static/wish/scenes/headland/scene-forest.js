// the trees of this coast: one tree of tiers, and the places and shapes of all.
import { clamp, rngOf, smooth } from "./scene-random.js";
import { sandy } from "./scene-shore.js";
import { aside, gone } from "./scene-camera.js";

// the outer needles bend down past the next tier. alternating the whorls
// breaks the silhouette even on the smallest trees.
function fir(fine) {
  const mesh = [], tips = [], rings = fine ? 6 : 5, sides = 6;
  for (let j = 0; j < rings; j++) {
    const t = j / rings, top = 1 - t * 0.79, foot = top - 0.21 - t * 0.062, edge = [];
    for (let k = 0; k < sides; k++) {
      const a = k * Math.PI / 3 + j * 2.67;
      // the lowest tiers are ragged and draw in to the stem, which goes on into the ground
      const low = Math.max(0, j - rings + 3), up = k % 2 ? 0.034 * low : -0.012 * low;
      const r = (0.32 + t * 0.87) * (1 + 0.17 * Math.cos(3 * a + j)) * (1 - 0.23 * low) * (k % 2 ? 1 - 0.13 * low : 1);
      const p = [Math.cos(a) * r, foot - 0.046 * Math.sin(2 * a + j) + up, Math.sin(a) * r, 0.18 + 0.16 * t];
      edge.push(p);
      if (k === j % sides || (j % 2 && k === (j + 3) % sides)) tips.push(...p.slice(0, 3), -1);
    }
    // the right half is tagged by whole faces: a strike splits the crown there
    for (let k = 0; k < sides; k++) {
      const p = edge[k], q = edge[(k + 1) % sides], side = p[0] + q[0] > 0 ? 2 : 0;
      mesh.push(0, top, 0, 0.84 + side, ...p.slice(0, 3), p[3] + side, ...q.slice(0, 3), q[3] + side);
    }
  }
  for (let i = 0; i < 2; i++) {
    const d = i * 0.16;
    mesh.push(-d, -0.07, d - 0.16, 0, d, -0.07, 0.16 - d, 0, 0, 0.48, 0, 0.12);
  }
  tips.unshift(0, 1, 0, -1);
  return { mesh: new Float32Array(mesh), tips: new Float32Array(tips) };
}

/** how dense the trees stand, 0..1. y is the height, up how level the ground is, u the way from the sea */
export function woods({ shore, n }, x, z, y, up, u) {
  if (y < 0.02 || y > 0.52 || up < 0.55 || u < 0.2 + 0.4 * sandy(shore, x, z)) return 0;
  // behind the beach it starts after the dunes, elsewhere behind the top of the cliff
  const from = 0.25 + 0.42 * sandy(shore, x, z);
  const edge = smooth(0, 0.07, u - from + 0.16 * n(x * 6, z * 6) + 0.07 * n(x * 19, z * 19));
  const line = 1 - smooth(0.2, 0.36, y + 0.16 * n(x * 5 + 3, z * 5));
  const gap = smooth(-0.3, -0.2, n(x * 4.3 + 9, z * 4.3)) * smooth(-0.42, -0.3, n(x * 11, z * 11 + 5));
  return edge * line * gap * smooth(0.55, 0.74, up);
}

/** the first ones are tall and stand apart in the picture: lightning looks for them, and the thinnest forest still has them */
const HERO = 0.135; // the height of the fir of the first strike

function leaders(sites, look, { perch }) {
  // the one for the first strike grows alone at the right shoulder of the arch, with nothing
  // but the sky behind it: before the range it is not seen until the lightning is in it
  const first = [perch.x, look(perch.x, perch.z, 0) - 0.07 * HERO, perch.z];
  const near = ([x, , z]) => Math.abs(x - first[0]) < 0.1 && z > first[2] - 0.12;
  for (let i = sites.length - 1; i >= 0; i--) if (near(sites[i])) sites.splice(i, 1);
  sites.unshift([...first, 1.07 * HERO, 0.022, 0.007, 0.004, 0.8]);
  const tall = [first];
  for (const site of sites.slice(1).sort((p, q) => q[1] + q[3] - p[1] - p[3])) {
    const [x, y, z] = site, way = aside(x, z), n = tall.length;
    if (n > 9) break;
    if (way < -0.18 || way > 0.36 || y > 0.24 || tall.some(([c, , d]) => Math.hypot(c - x, d - z) < 0.13)) continue;
    const k = sites.indexOf(site);
    [sites[k], sites[n]] = [sites[n], site];
    site[3] = 0.118 + 0.02 * site[7];
    tall.push(site);
  }
}

/** in a random order, so that a part of them is a thinner forest */
export async function forest({ seed, shore, wood, grit, W, H, cell, box }, look, hid, fine, rest) {
  const rnd = rngOf(`${seed}/firs`), sites = [], step = fine ? 0.0185 : 0.025;
  for (let z = box.z0 + step; z < box.z0 + box.d - step; z += step) {
    await rest();
    for (let x = box.x0 + step; x < box.x0 + box.w - step; x += step) {
      const px = x + (rnd() - 0.5) * step * 1.5, pz = z + (rnd() - 0.5) * step * 1.5;
      const at = clamp(Math.round((pz - box.z0) / cell), 0, H - 1) * W + clamp(Math.round((px - box.x0) / cell), 0, W - 1), d = wood[at] / 255;
      if (rnd() > d * 1.25 || grit[at] > 80) continue;
      const y = look(px, pz, 0), h = (0.044 + 0.046 * rnd() ** 1.6) * (0.55 + 0.45 * d) * (1 - 0.45 * smooth(0.12, 0.3, y));
      const w = h * (0.128 + 0.108 * rnd()), a = rnd() * 6.2832, k = Math.floor(rnd() * (sites.length + 1));
      sites.push(sites[k]);
      sites[k] = [px, y - 0.003, pz, h, w * Math.cos(a), w * Math.sin(a), (rnd() - 0.32) * h * 0.106, rnd()];
    }
  }
  await rest();
  leaders(sites, look, shore);
  const stand = sites.slice(0, fine ? 1900 : 900).filter(([x, y, z, h]) => !gone(x, z, fine) && !hid(x, y + h, z)), count = stand.length, roots = new Float32Array(count * 4), forms = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    roots.set(stand[i].slice(0, 4), i * 4);
    forms.set(stand[i].slice(4), i * 4);
  }
  return { ...fir(fine), count, roots, forms };
}
