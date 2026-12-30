// the open sea as a loop: a jonswap spectrum on a finite depth, summed by an
// inverse fourier transform once and then only read. nothing here knows a coast.
import { rngOf } from "./scene-coast.js";
import { pause } from "./scene-gl.js";

export const G = 0.85; // gravity of the diorama, in its units a second squared

// a long swell and a short chop. they share one spectrum, cut at `short` and
// `long`, and neither their sizes nor their loops divide each other.
export const CASCADES = [
  { size: 3.13, turn: 0, n: 64, frames: 64, loop: 15.1, long: 9, short: 0.36, limit: 0.6 },
  { size: 0.83, turn: 0.54, n: 128, frames: 48, loop: 4.7, long: 0.36, short: 0.04, limit: 0.3 },
];

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** lets the page breathe whenever `ms` of work are done */
export function slices(ms = 4) {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < ms) return;
    await pause();
    since = performance.now();
  };
}

export const omega = (k, depth) => Math.sqrt(G * k * Math.tanh(k * depth));

/** energy at a wave vector, up to one factor. `peak` is the length of the main wave */
export function spectrum(kx, kz, { peak, depth }) {
  const k = Math.hypot(kx, kz), w = omega(k, depth), wp = omega(TAU / peak, depth), q = w / wp;
  const swell = Math.exp(-((q - 1) ** 2) / (2 * (q > 1 ? 0.09 : 0.07) ** 2));
  const jonswap = w ** -5 * Math.exp(-1.25 * q ** -4) * 3.3 ** swell;
  // the tma factor: a shallow floor holds the long waves down
  const u = w * Math.sqrt(depth / G), tma = u < 1 ? 0.5 * u * u : u < 2 ? 1 - 0.5 * (2 - u) ** 2 : 1;
  const th = Math.tanh(k * depth), slope = (G * (th + k * depth * (1 - th * th))) / (2 * w);
  // long waves run together, short ones fan out. against the wind there is little
  const s = 60 * (q < 1 ? q ** 5 : q ** -1.3), c = kx / k;
  const norm = Math.sqrt((2 * TAU) / (s + 0.3)); // the integral of the fan, within 2%
  return (jonswap * tma * slope * Math.max(0, (1 + c) / 2) ** s * (c < 0 ? 0.15 : 1)) / (norm * k);
}

function transformer(n) {
  const bits = Math.log2(n), swap = new Uint16Array(n), co = new Float32Array(n / 2), si = new Float32Array(n / 2);
  for (let i = 0; i < n; i++) for (let b = 0; b < bits; b++) if (i & (1 << b)) swap[i] |= 1 << (bits - 1 - b);
  for (let i = 0; i < n / 2; i++) { co[i] = Math.cos((TAU * i) / n); si[i] = Math.sin((TAU * i) / n); }
  const rows = (re, im) => {
    for (let o = 0; o < n * n; o += n) {
      for (let i = 0; i < n; i++) {
        const j = swap[i];
        if (j <= i) continue;
        let v = re[o + i]; re[o + i] = re[o + j]; re[o + j] = v;
        v = im[o + i]; im[o + i] = im[o + j]; im[o + j] = v;
      }
      for (let half = 1, step = n / 2; half < n; half *= 2, step /= 2) {
        for (let i = 0; i < n; i += half * 2) {
          for (let k = 0; k < half; k++) {
            const a = o + i + k, b = a + half, c = co[k * step], s = si[k * step];
            const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
            re[b] = re[a] - x; im[b] = im[a] - y;
            re[a] += x; im[a] += y;
          }
        }
      }
    }
  };
  const turn = (m) => {
    for (let j = 1; j < n; j++) for (let i = 0; i < j; i++) {
      const v = m[j * n + i]; m[j * n + i] = m[i * n + j]; m[i * n + j] = v;
    }
  };
  /** in place, from wave numbers to places, both with x along a row */
  return (re, im) => { rows(re, im); turn(re); turn(im); rows(re, im); turn(re); turn(im); };
}

/** the waves of one cascade: `[kx, kz, w, re, im]` for each index of the transform */
export async function waves(cascade, sea, rnd, rest) {
  const { n, size, loop, long, short, turn } = cascade, out = new Float32Array(n * n * 5), dk = TAU / size;
  let hope = 0, got = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = Math.sqrt(-Math.log(1 - rnd())), b = rnd() * TAU, o = (j * n + i) * 5;
    const kx = (i < n / 2 ? i : i - n) * dk, kz = (j < n / 2 ? j : j - n) * dk, k = Math.hypot(kx, kz);
    if (!k || k < TAU / long || k >= TAU / short || i === n / 2 || j === n / 2) continue;
    // the tile is turned against the wind, so the wind is turned in the tile
    const c = Math.cos(turn), s = Math.sin(turn), e = spectrum(kx * c - kz * s, kx * s + kz * c, sea) * dk * dk;
    // every frequency is a whole number of turns a loop, so the loop closes
    const w = (Math.max(1, Math.round((omega(k, sea.depth) * loop) / TAU)) * TAU) / loop, r = Math.sqrt(2 * e) * a;
    out.set([kx, kz, w, r * Math.cos(b), r * Math.sin(b)], o);
    hope += e;
    got += (r * r) / 2;
    if (i === 1) await rest();
  }
  return { list: out, energy: hope, scale: Math.sqrt(hope / got) };
}

/**
 * one cascade as two volumes, x, z and time: `move` has the height and the pull
 * towards the crests in 10 bits, `face` the slopes, the foam that stays and the
 * crest that breaks. `far` and `steep` are what a full texel means at the height 1.
 */
export async function bakeCascade(cascade, sea, set, unit, rest) {
  const { n, frames, size, loop, limit } = cascade, m = n * n, fft = transformer(n);
  const move = new Float32Array(m * frames * 3), slope = new Float32Array(m * frames * 2), fold = new Float32Array(m * frames);
  const f = Array.from({ length: 6 }, () => new Float32Array(m)), [r0, i0, r1, i1, r2, i2] = f;
  const { list } = set, amp = set.scale * unit;
  for (let t = 0; t < frames; t++) {
    const time = (t / frames) * loop;
    for (const v of f) v.fill(0);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = (j * n + i) * 5;
      if (!list[a + 2]) continue;
      const kx = list[a], kz = list[a + 1], k = Math.hypot(kx, kz), c = Math.cos(list[a + 2] * time), s = Math.sin(list[a + 2] * time);
      // half of the wave and half of its mirror image make a real field, so two
      // fields fit into one transform
      const x = (list[a + 3] * c + list[a + 4] * s) * amp * 0.5, y = (list[a + 4] * c - list[a + 3] * s) * amp * 0.5;
      const p = j * n + i, q = ((n - j) % n) * n + ((n - i) % n), ux = kx / k, uz = kz / k;
      const put = (re, im, ar, ai, br, bi) => {
        re[p] += ar - bi; im[p] += ai + br;
        re[q] += ar + bi; im[q] += br - ai;
      };
      put(r0, i0, x, y, -y * ux, x * ux);
      put(r1, i1, -y * uz, x * uz, -y * kx, x * kx);
      put(r2, i2, -y * kz, x * kz, 0, 0);
    }
    await rest();
    for (const [re, im] of [[r0, i0], [r1, i1], [r2, i2]]) {
      fft(re, im);
      await rest();
    }
    for (let p = 0, o = t * m; p < m; p++, o++) {
      move[o * 3] = r0[p]; move[o * 3 + 1] = i0[p]; move[o * 3 + 2] = r1[p];
      slope[o * 2] = i1[p]; slope[o * 2 + 1] = r2[p];
    }
    await rest();
  }
  // how much the pull squeezes the surface at each place. the worst place says
  // how hard it may pull before a crest runs over itself
  const h = n / (2 * size), at = (i, j) => (j & (n - 1)) * n + (i & (n - 1));
  const squeeze = new Float32Array(m * frames * 2);
  let worst = 0;
  for (let t = 0; t < frames; t++) {
    const b = t * m;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const o = b + j * n + i, e = (b + at(i + 1, j)) * 3, w = (b + at(i - 1, j)) * 3, s = (b + at(i, j + 1)) * 3, q = (b + at(i, j - 1)) * 3;
      const xx = (move[e + 1] - move[w + 1]) * h, zz = (move[s + 2] - move[q + 2]) * h, xz = (move[s + 1] - move[q + 1]) * h;
      const least = (xx + zz) / 2 - Math.sqrt(((xx - zz) / 2) ** 2 + xz * xz);
      squeeze[o * 2] = xx; squeeze[o * 2 + 1] = zz; fold[o] = least;
      if (least < worst) worst = least;
    }
    await rest();
  }
  const pull = Math.min(1.25, -limit / worst);
  let far = 0, steep = 0;
  for (let o = 0; o < fold.length; o++) {
    move[o * 3 + 1] *= pull; move[o * 3 + 2] *= pull; fold[o] *= -pull / limit;
    slope[o * 2] /= Math.max(0.35, 1 + pull * squeeze[o * 2]); slope[o * 2 + 1] /= Math.max(0.35, 1 + pull * squeeze[o * 2 + 1]);
    far = Math.max(far, Math.abs(move[o * 3]), Math.abs(move[o * 3 + 1]), Math.abs(move[o * 3 + 2]));
    steep += slope[o * 2] ** 2 + slope[o * 2 + 1] ** 2;
    if ((o & 16383) === 0) await rest();
  }
  await rest();
  steep = Math.sqrt(steep / fold.length / 2) * 4;
  const face = await foam(cascade, fold, slope, steep, rest);
  // no mesh follows the finest waves, so half of the places are enough for them
  const grid = 64, every = n / grid, packed = new Uint32Array(grid * grid * frames), ten = (v) => Math.round(511.5 + (v / far) * 511.5);
  for (let o = 0; o < packed.length; o++) {
    const i = o % grid, j = Math.floor(o / grid) % grid, p = (Math.floor(o / grid / grid) * m + (j * n + i) * every) * 3;
    packed[o] = ten(move[p]) | (ten(move[p + 1]) << 10) | (ten(move[p + 2]) << 20);
    if ((o & 16383) === 0) await rest();
  }
  return { ...cascade, grid, move: packed, face, far: far / sea.height, steep: steep / sea.height, pull, worst: pull * worst };
}

/** foam is born where the surface is squeezed most, stays with the water, smears and thins */
async function foam({ n, frames, loop }, fold, slope, steep, rest) {
  const m = n * n, face = new Uint8Array(m * frames * 4), sorted = Float32Array.from({ length: 8192 }, (_, i) => fold[Math.floor((i / 8192) * fold.length)]).sort();
  const low = sorted[Math.floor(8192 * 0.85)], high = sorted[Math.floor(8192 * 0.965)], keep = Math.exp(-loop / frames / 1.7);
  let old = new Float32Array(m), now = new Float32Array(m);
  // the second round starts with what the first has left, so the foam loops too
  for (let r = 0; r < frames * 2; r++) {
    const t = r % frames;
    for (let j = 0, p = 0; j < n; j++) for (let i = 0; i < n; i++, p++) {
      const fresh = clamp((fold[t * m + p] - low) / (high - low));
      const row = j * n, up = ((j + n - 1) & (n - 1)) * n, down = ((j + 1) & (n - 1)) * n, back = (i + n - 1) & (n - 1);
      const left = (old[p] * 0.62 + old[row + back] * 0.26 + (old[up + i] + old[down + i]) * 0.06) * keep;
      now[p] = Math.max(left, fresh);
      if (r < frames) continue;
      const o = (t * m + p) * 4, side = (v) => clamp(127.5 + (v / steep) * 127.5, 0, 255);
      face[o] = side(slope[(t * m + p) * 2]); face[o + 1] = side(slope[(t * m + p) * 2 + 1]);
      face[o + 2] = now[p] * 255; face[o + 3] = fresh * 255;
    }
    [old, now] = [now, old];
    await rest();
  }
  return face;
}

export const TILE = 256;

/** a tile of foam: red is a net of bubbles, 1 on the threads and 0 in the holes, green is soft noise */
export async function laceTile(seed, rest) {
  const rnd = rngOf(`${seed}/lace`), out = new Uint8Array(TILE * TILE * 2);
  const nets = [9, 23].map((c) => ({ c, at: Float32Array.from({ length: c * c * 2 }, rnd) }));
  const cells = 8, lat = Float32Array.from({ length: cells * cells * 3 }, rnd);
  const soft = (x, y, k) => {
    const i = Math.floor(x), j = Math.floor(y), s = (v) => v * v * (3 - 2 * v), u = s(x - i), v = s(y - j);
    const g = (a, b) => lat[(((b % cells) + cells) % cells * cells + (((a % cells) + cells) % cells)) * 3 + k];
    return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
  };
  for (let y = 0, o = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const u = x / TILE, v = y / TILE;
      const wx = soft(u * 8, v * 8, 0) - 0.5, wy = soft(u * 8, v * 8, 1) - 0.5;
      let net = 0;
      for (const [q, { c, at }] of nets.entries()) {
        const a = (u + wx * 0.07) * c, b = (v + wy * 0.07) * c, i = Math.floor(a), j = Math.floor(b);
        let one = 9, two = 9;
        for (let dj = -1; dj < 2; dj++) for (let di = -1; di < 2; di++) {
          const k = ((((j + dj) % c) + c) % c) * c + ((((i + di) % c) + c) % c);
          const d = Math.hypot(i + di + at[k * 2] - a, j + dj + at[k * 2 + 1] - b);
          if (d < one) { two = one; one = d; } else if (d < two) two = d;
        }
        net += (1 - clamp((two - one) / 0.8)) ** 1.3 * (q ? 0.45 : 0.55);
      }
      out[o++] = net * 255;
      out[o++] = (soft(u * 8, v * 8, 2) * 0.7 + soft(u * 16, v * 16, 0) * 0.3) * 255;
    }
    if ((y & 7) === 0) await rest();
  }
  return out;
}
