import { rngOf } from "./scene-land.js";
import { sandy } from "./scene-shore.js";

// the outer needles bend down past the next tier. alternating the whorls
// breaks the silhouette even on the smallest trees.
function fir(fine) {
  const mesh = [], tips = [];
  const rings = fine ? 6 : 5, sides = 6;
  for (let j = 0; j < rings; j++) {
    const t = j / rings, top = 1 - t * 0.79, foot = top - 0.21 - t * 0.062;
    const edge = [];
    for (let k = 0; k < sides; k++) {
      const a = k * Math.PI / 3 + j * 2.67;
      // the lowest tiers are ragged and draw in to the stem, which goes on into the ground
      const low = Math.max(0, j - rings + 3), up = k % 2 ? 0.034 * low : -0.012 * low;
      const r = (0.32 + t * 0.87) * (1 + 0.17 * Math.cos(3 * a + j)) * (1 - 0.23 * low) * (k % 2 ? 1 - 0.13 * low : 1);
      const p = [Math.cos(a) * r, foot - 0.046 * Math.sin(2 * a + j) + up, Math.sin(a) * r, 0.18 + 0.16 * t];
      edge.push(p);
      if (k === j % sides || (j % 2 && k === (j + 3) % sides)) tips.push(...p.slice(0, 3), -1);
    }
    // tag whole faces so that both halves keep their needles on impact
    for (let k = 0; k < sides; k++) {
      const a = edge[k], b = edge[(k + 1) % sides], side = a[0] + b[0] > 0 ? 2 : 0;
      mesh.push(0, top, 0, side + 0.84, ...a.slice(0, 3), a[3] + side, ...b.slice(0, 3), b[3] + side);
    }
  }
  for (let i = 0; i < 2; i++) {
    const d = i * 0.16;
    mesh.push(-d, -0.07, d - 0.16, 0, d, -0.07, 0.16 - d, 0, 0, 0.48, 0, 0.12);
  }
  tips.unshift(0, 1, 0, -1);
  return { mesh: new Float32Array(mesh), tips: new Float32Array(tips) };
}

function root(land, look, x, z) {
  const y = look(x, z, 0);
  if (y < 0.037 || y > 0.235 || look(x, z, 1) > -0.078) return 0;
  if (sandy(land.shore, x, z) > 0 && look(x, z, 1) > -0.524) return 0;
  if (Math.abs(x - land.shore.arch.x) < 0.285 && z > -0.145) return 0;
  for (const step of [0.01, 0.026]) {
    const a = look(x + step, z, 0), b = look(x - step, z, 0);
    const c = look(x, z + step, 0), d = look(x, z - step, 0);
    if (Math.max(a, b, c, d, y) - Math.min(a, b, c, d, y) > step * 1.48) return 0;
  }
  return y;
}

// leave one windward fir standing clear in projection. the tests for
// footing are exactly those used for the rest of the forest.
function headland(land, look, sites, rnd) {
  let best = -Infinity, place;
  const preferred = -0.46 + 0.045 * rnd();
  for (let z = 0.184; z > -0.21; z -= 0.009) {
    for (let x = -0.511; x < -0.329; x += 0.007) {
      const y = root(land, look, x, z);
      if (!y) continue;
      const score = z * 0.7 - 1.08 * Math.abs(x - preferred) - Math.abs(y - 0.119)
        + 0.026 * rnd() - Math.max(0, look(x, z + 0.064, 0) - y);
      if (score > best) { best = score; place = [x, y, z]; }
    }
  }
  if (!place) return;
  const [x, y, z] = place;
  for (let i = sites.length - 1; i >= 0; i--) {
    const [a, , b] = sites[i].at;
    if (b > z - 0.47 && Math.abs(a - x - 0.04) < 0.112) sites.splice(i, 1);
  }
  const h = Math.min(0.334, Math.max(0.292, 0.411 - y));
  // stones cover its foot, see scene-strand.js
  sites.unshift({ at: [x, y - 0.07 * h, z, 1.07 * h], form: [0.196 * h, 0.026 * h, -0.009, rnd()] });
}

export async function forest(land, look, fine, rest) {
  const { n, seed } = land, rnd = rngOf(seed + "/firs");
  const sites = [], step = fine ? 0.020 : 0.025;
  for (let j = -0.76; j < 0.245; j += step) {
    await rest();
    for (let i = -1.02; i < 1.35; i += step) {
      const x = i + step * rnd(), z = j + step * rnd(), y = root(land, look, x, z);
      if (!y) continue;
      const stand = n(x * 3.2, z * 4.3) + 0.45 * n(x * 10, z * 9);
      const line = 0.192 + 0.105 * n(x * 4.5, 6.7) + 0.023 * rnd();
      const rim = Math.max(0, Math.min(1, (x + 1.02) * 5, (1.35 - x) * 5));
      if (y > line || rnd() > (0.64 + 1.22 * stand) * rim) continue;
      const h = (0.052 + 0.077 * rnd() ** 1.7 + 0.027 * stand) * Math.min(1.13, 0.73 + 6 * (line - y)) * (0.54 + 0.46 * rim);
      const w = h * (0.128 + 0.108 * rnd()), a = rnd() * 6.2832;
      const tree = { at: [x, y, z, h], form: [w * Math.cos(a), w * Math.sin(a), (rnd() - 0.32) * h * 0.106, rnd()] };
      const k = Math.floor(rnd() * (sites.length + 1));
      sites.push(sites[k]);
      sites[k] = tree;
    }
  }
  // keep a few exposed leaders above the mist even on the last rung.
  // spacing the crowns also gives the flash a readable silhouette.
  const spires = [];
  for (const tree of sites.slice().sort((a, b) => b.at[1] + b.at[3] - a.at[1] - a.at[3])) {
    const [x, y, z, h] = tree.at;
    if (x < -0.5 || x > 0.82 || z < -0.5 || h < 0.085 || y < 0.09) continue;
    if (spires.some(([a, b]) => Math.hypot(a - x, b - z) < 0.11)) continue;
    const k = sites.indexOf(tree), n = spires.length;
    sites[k] = sites[n];
    sites[n] = tree;
    tree.at[3] = Math.max(h, 0.16, 0.296 - y);
    spires.push([x, z]);
    if (spires.length >= 10) break;
  }
  await rest();
  headland(land, look, sites, rnd);
  const count = Math.min(fine ? 1250 : 680, sites.length);
  const roots = new Float32Array(count * 4), forms = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    if (i % 160 === 0) await rest();
    const { at, form } = sites[i];
    roots.set(at, i * 4);
    forms.set(form, i * 4);
  }
  return { ...fir(fine), count, roots, forms };
}
