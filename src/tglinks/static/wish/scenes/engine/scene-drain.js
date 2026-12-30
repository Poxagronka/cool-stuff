import { BOX, FIELD, SHAPE } from "./scene-coast.js";

const clamp = t => t > 0 ? t < 1 ? t : 1 : 0;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export async function blur(src, w, h, radius, rest) {
  const temp = new Float32Array(src.length), out = new Float32Array(src.length);
  const sums = new Float64Array(w), span = 2 * radius + 1;
  function across(base) {
    let total = radius * src[base];
    for (let x = 0; x < radius; x++) total += src[base + x];
    for (let x = 0; x < w; x++) {
      total += src[base + Math.min(w - 1, x + radius)];
      temp[base + x] = total / span;
      total -= src[base + Math.max(0, x - radius)];
    }
  }
  // all columns together, so the memory is read in its order
  function down(y) {
    const base = y * w, next = Math.min(h - 1, y + radius) * w, old = Math.max(0, y - radius) * w;
    for (let x = 0; x < w; x++) {
      const total = sums[x] + temp[next + x];
      out[base + x] = total / span;
      sums[x] = total - temp[old + x];
    }
  }
  for (let y = 0; y < h; y++) {
    if (y % 40 === 0) await rest();
    across(y * w);
  }
  for (let x = 0; x < w; x++) {
    sums[x] = radius * temp[x];
    for (let y = 0; y < radius; y++) sums[x] += temp[y * w + x];
  }
  for (let y = 0; y < h; y++) {
    if (y % 40 === 0) await rest();
    down(y);
  }
  return out;
}

// trace parcels once. over water their inertia carries them past the
// shoreline, even where the nearest land is now a stack in front of them.
async function trace(w, h, relief, block, shore, seeds, rest) {
  const flux = new Float32Array(w * h);
  const grad = (field, i, step) => field[i - step] - field[i + step];
  function parcel(n) {
    let x = seeds[n], z = seeds[n + 1], mass = seeds[n + 2], dx = seeds[n + 3], dz = 0.6;
    for (let k = 0; k < 112 && x > 1 && x < w - 2 && z > 1 && z < h - 2; k++) {
      const i = Math.round(z) * w + Math.round(x);
      if (block[i] > 0.88) break;
      flux[i] += mass;
      const sea = smooth(-0.02, 0.15, shore[i]);
      const lead = (1 - sea) * 0.76, slope = 1 - smooth(-0.13, 0.018, shore[i]);
      const a = i + Math.round(dx * 2) + Math.round(dz * 2) * w;
      const probe = a > w && a < flux.length - w ? a : i;
      dx = (0.72 + 0.19 * sea) * dx + (6 * grad(block, probe, 1) +
        lead * (167 * grad(relief, i, 1) - 22 * slope * grad(shore, i, 1))) + 0.019 * sea * seeds[n + 3];
      dz = (0.72 + 0.19 * sea) * dz + (6 * grad(block, probe, w) +
        lead * (167 * grad(relief, i, w) - 22 * slope * grad(shore, i, w))) + 0.205 - 0.165 * sea;
      const speed = 1 / Math.max(0.01, Math.sqrt(dx * dx + dz * dz));
      dx *= speed;
      dz *= speed;
      x += dx * 1.47;
      z += dz * 1.47;
      mass *= 0.995 - 0.031 * sea;
    }
  }
  for (let n = 0; n < seeds.length; n += 4) {
    if (n % 192 === 0) await rest();
    parcel(n);
  }
  return flux;
}

export async function drain(land, mesh, out, w, h, rest) {
  const { map, W, H, cell, shore: { arch }, grit, n } = land;
  const field = mesh.field, size = w * h, make = () => new Float32Array(size);
  const relief = make(), block = make(), shore = make(), beach = new Uint8Array(size), seeds = [];
  function row(j) {
    const z = BOX.z0 + j * BOX.d / (h - 1), q = z - arch.z, sill = 1 - smooth(0.06, 0.11, Math.abs(q + 0.062));
    const down = Math.min(H - 1.001, Math.max(0, (z - BOX.z0) / cell)), g = down - Math.floor(down);
    for (let k = 0; k < w; k++) {
      const i = j * w + k, x = BOX.x0 + k * BOX.w / (w - 1);
      const ix = Math.round((x - BOX.x0) / cell), iz = Math.round((z - BOX.z0) / cell);
      beach[i] = grit[iz * W + ix];
      // the sampler of the land, with its weights shared by the three channels
      const across = Math.min(W - 1.001, Math.max(0, (x - BOX.x0) / cell)), f = across - Math.floor(across);
      const a = 4 * (Math.floor(down) * W + Math.floor(across)), b = a + 4 * W;
      const at = c => {
        const top = map[a + c] + (map[a + 4 + c] - map[a + c]) * f, low = map[b + c] + (map[b + 4 + c] - map[b + c]) * f;
        return top + (low - top) * g;
      };
      const y = at(0), d = at(1), sand = beach[i] / 255;
      const u = Math.floor((x - FIELD.x) * FIELD.pixels / FIELD.size);
      const v = Math.floor((z - FIELD.z) * FIELD.pixels / FIELD.size);
      const stone = u >= 0 && u < FIELD.pixels && v >= 0 && v < FIELD.pixels &&
        field[4 * (v * FIELD.pixels + u) + 2] > 127;
      const cross = (x - arch.x + q * arch.bend) / arch.a;
      // keep the span hollow, with two feet even below the height map
      const pier = sill && smooth(0.71, 0.96, Math.abs(cross)) * (1 - smooth(1.05, 1.5, Math.abs(cross))) * sill;
      block[i] = Math.max(stone ? 1 : 0, pier, smooth(0.107, 0.191, y),
        (1 - sand) * smooth(0.012, 0.065, y) * smooth(-0.05, 0.0, d));
      relief[i] = Math.max(y, 0);
      shore[i] = d;
      out[4 * i] = y;
      out[4 * i + 1] = d;
      out[4 * i + 2] = at(2);
      // break up the retreating edge inside the existing fade
      // a full block lets nothing through, whatever is seen of it
      const seen = block[i] === 1 ? 0 : SHAPE.seen(x, z);
      const fringe = seen > 0 && seen < 1 ? n(9 * x, 6 * z) + 0.55 * n(23 * x, 15 * z) : 0;
      out[4 * i + 3] = seen * (1 - (1 - seen) * clamp(0.62 + 2.15 * fringe));
      if (j % 3 || k % 3 || block[i] > 0.3) continue;
      const channel = (1 - smooth(0.42, 0.99, Math.abs(cross))) * (1 - smooth(0.03, 0.09, Math.abs(q + 0.23)));
      const hollow = smooth(0.045, 0.21, -d) * (1 - smooth(0.075, 0.16, y)) *
        (1 - smooth(-0.22, 0.025, q)) * smooth(-0.86, -0.5, z);
      const rim = sand * smooth(0.20, 0.36, -d) * (1 - smooth(0.49, 0.64, -d));
      const source = Math.max(channel * 2.2, hollow, 1.45 * rim);
      if (source > 0) seeds.push(k, j, source * (0.18 + smooth(-0.25, 0.39, n(5 * x, 6 * z))), -channel * arch.bend + 0.92 * n(x * 13, z * 13));
    }
  }
  for (let j = 0; j < h; j++) {
    if (j % 4 === 0) await rest();
    row(j);
  }

  const hill = await blur(relief, w, h, 4, rest), walls = await blur(block, w, h, 2, rest);
  const flux = await trace(w, h, hill, walls, await blur(shore, w, h, 4, rest), seeds, rest);
  const run = await blur(await blur(flux, w, h, 3, rest), w, h, 2, rest);
  const spread = await blur(await blur(run, w, h, 9, rest), w, h, 6, rest);
  let total = 0, count = 0;
  function rise(i) {
    const cut = Math.max(block[i], 0.7 * walls[i]);
    if (cut === 1) {
      out[4 * i + 3] = 0;
      return;
    }
    const pool = 1 + clamp((hill[i] - relief[i]) * 42);
    const plume = smooth(-0.08, 0.23, shore[i]);
    const feed = pool * ((0.35 - plume * 0.18) * run[i] + (0.29 + plume * 0.32) * spread[i]);
    const lip = smooth(0.19, 0.42, -shore[i]) * (1 - smooth(0.092, 0.16, relief[i]));
    const reach = 1 - (0.76 / (0.76 + feed)) * (1 - 0.39 * lip);
    // the pedestal leaves room for sea smoke and for the highest flood
    out[4 * i + 3] *= (1 - cut) * (0.125 + 0.875 * reach);
    const supply = out[4 * i + 3];
    if (beach[i] > 160 && shore[i] < -0.02 && shore[i] > -0.25 && supply > 0.15) {
      total += supply;
      count++;
    }
  }
  for (let i = 0; i < size; i++) {
    if (i % 8192 === 0) await rest();
    rise(i);
  }
  // broad outlets share their supply across more sand. keep the gaps
  // between channels open where overlapping plumes would fill the beach.
  const excess = 0.32 * smooth(0.52, 0.65, total / Math.max(1, count));
  if (!excess) return;
  for (let i = 0; i < size; i++) {
    if (i % 8192 === 0) await rest();
    const k = 4 * i + 3;
    if (!beach[i] || out[k] <= 0.125) continue;
    out[k] -= excess * (beach[i] / 255) * smooth(0, 0.08, -shore[i]) * (out[k] - 0.125);
  }
}
