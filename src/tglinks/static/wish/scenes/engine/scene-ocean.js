// the sea as data: baked once in plain js, sent between threads as buffers, read
// by the shaders of scene-ocean-glsl.js and, for a few places, by `height` here.
import { rngOf } from "./scene-coast.js";
import { bakeCascade, CASCADES, laceTile, slices, TILE, waves } from "./scene-ocean-bake.js";
import { bakeCoast } from "./scene-ocean-coast.js";
import { texture } from "./scene-gl.js";

export const HIGH = 0.25;  // significant height of the open sea in a storm
export const SURF = 0.17;  // height of a breaker there
export const GREAT = 0.21; // height of the great crests that only a storm has
const SEA = { peak: 1.62, depth: 0.6, height: HIGH };

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// all that takes time, in slices and without a page. both parts are plain data, and a
// Sea is made of the two together: new Sea({ ...tiles, ...shore }).

/** the waves and their foam. they know no coast, so another worker makes them beside it */
export async function bakeTiles(small) {
  const rest = slices(), rnd = rngOf("sea"), sets = [], tiles = [];
  const casts = CASCADES.map((c) => (small ? { ...c, n: 64, short: Math.max(c.short, 0.05) } : c));
  for (const c of casts) sets.push(await waves(c, SEA, rnd, rest));
  const unit = (0.25 / Math.sqrt(sets[0].energy + sets[1].energy)) * HIGH;
  for (const [i, c] of casts.entries()) tiles.push(await bakeCascade(c, SEA, sets[i], unit, rest));
  return { tiles, lace: await laceTile("sea", rest) };
}

/** what a coast does to them. `look(x, z)` is the height of the ground, `tide` comes from the coast */
export async function bakeShore({ look, box, tide: { heading, period, deeper, at, start } }) {
  const coast = await bakeCoast({ depth: (x, z) => -deeper * look(x, z), box, heading, period }, slices());
  // seconds are counted from the moment when the crest is at the waterline
  const far = coastAt(coast, ...at)[0];
  return { coast, heading, period, far, start: far - start };
}

/** seconds from the entry, depth and way of the swell, or the shares of swell and breakers */
export function coastAt({ field, W, H, box }, x, z, shares = 0) {
  const u = clamp((x - box[0]) * box[2] * W - 0.5, 0, W - 1.001), v = clamp((z - box[1]) * box[3] * H - 0.5, 0, H - 1.001);
  const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, p = ((j + shares * H) * W + i) * 4;
  return [0, 1, 2, 3].map((c) => mix(mix(field[p + c], field[p + 4 + c], f), mix(field[p + W * 4 + c], field[p + W * 4 + 4 + c], f), g));
}

export class Sea {
  constructor(data) {
    const { tiles: [A, B], coast, heading, period, start, far } = data, wind = Math.atan2(heading[1], heading[0]);
    this.data = data;
    this.turns = [A, B].flatMap((t) => [Math.cos(wind + t.turn), Math.sin(wind + t.turn)]);
    // none of these change with the weather, the shaders take that from uSea
    this.uniforms = {
      uSeaBox: coast.box, uSeaTurn: this.turns, uSeaRange: [A.far, A.steep, B.far, B.steep], uSeaTide: [period, start, far],
    };
  }

  /** the textures of one context by the names of their uniforms */
  upload(gl) {
    const { tiles: [A, B], coast, lace } = this.data;
    const volume = ({ grid, n, frames, move, face }, mips) => {
      const t = texture(gl, gl.TEXTURE_3D, { wrap: gl.REPEAT });
      if (mips) {
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, frames, 0, gl.RGBA, gl.UNSIGNED_BYTE, face);
        gl.generateMipmap(gl.TEXTURE_3D);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
      } else gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB10_A2, grid, grid, frames, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, move);
      return { target: gl.TEXTURE_3D, texture: t };
    };
    const map = texture(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, coast.W, coast.H * 2, 0, gl.RGBA, gl.FLOAT, coast.field);
    const net = texture(gl, gl.TEXTURE_2D, { wrap: gl.REPEAT });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, TILE, TILE, 0, gl.RG, gl.UNSIGNED_BYTE, lace);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return {
      uSeaMoveA: volume(A), uSeaMoveB: volume(B), uSeaFaceA: volume(A, true), uSeaFaceB: volume(B, true),
      uSeaCoast: { target: gl.TEXTURE_2D, texture: map }, uSeaLace: { target: gl.TEXTURE_2D, texture: net },
    };
  }

  /** soft noise of the lace at a place, another one for every wave */
  uneven(x, z, n, far) {
    const { lace } = this.data, wrap = (v) => ((v % TILE) + TILE) % TILE;
    const u = (x * far + n * 0.377) * TILE - 0.5, v = (z * far + n * 0.619) * TILE - 0.5, i = Math.floor(u), j = Math.floor(v);
    const g = (a, b) => lace[(wrap(j + b) * TILE + wrap(i + a)) * 2 + 1] / 255;
    return mix(mix(g(0, 0), g(1, 0), u - i), mix(g(0, 1), g(1, 1), u - i), v - j);
  }

  /** how high the `n`th wave of the sets is at a place, against the mean one */
  high(x, z, n) {
    return (0.74 + 0.26 * Math.cos(n * 0.9 + 1.1 * Math.sin(n * 2.3))) * (0.72 + 0.56 * this.uneven(x, z, n, 0.115));
  }

  /** the same for a great crest of a storm */
  hump(x, z, n) {
    const uneven = this.uneven(x, z, n, 0.22), along = z * this.turns[0] - x * this.turns[1];
    return 0.74 + 0.12 * Math.cos(n * 2.3) + 0.6 * (uneven - 0.5) + 0.2 * Math.sin(6.5 * along + 5.3 * n + 5 * uneven);
  }

  /** where the resting place `x, z` of the water is: `[out x, height, out z]`, as `sea` in the shader */
  move(x, z, time, swell) {
    const { tiles, coast, period, start } = this.data, c = coastAt(coast, x, z), share = coastAt(coast, x, z, 1), out = [0, 0, 0];
    const l = Math.hypot(c[2], c[3]) || 1, way = [c[2] / l, c[3] / l], storm = smooth(0.72, 1, swell), open = [share[0] * (1 - 0.55 * storm), smooth(0, 0.13, c[1]) * (0.4 + 0.6 * share[0])];
    if (open[1] > 0) {
      for (const [k, t] of tiles.entries()) {
        const [cos, sin] = this.turns.slice(k * 2), n = t.grid, wrap = (v) => ((v % n) + n) % n;
        const u = ((cos * x + sin * z) / t.size) * n - 0.5, v = ((cos * z - sin * x) / t.size) * n - 0.5;
        const w = ((time / t.loop) % 1) * t.frames + t.frames - 0.5;
        const i = Math.floor(u), j = Math.floor(v), l = Math.floor(w), got = [0, 0, 0];
        for (let q = 0; q < 8; q++) {
          const a = q & 1, b = (q >> 1) & 1, d = q >> 2, s = (a ? u - i : 1 - u + i) * (b ? v - j : 1 - v + j) * (d ? w - l : 1 - w + l);
          const texel = t.move[(((l + d) % t.frames) * n + wrap(j + b)) * n + wrap(i + a)];
          for (let e = 0; e < 3; e++) got[e] += s * (((texel >> (e * 10)) & 1023) / 511.5 - 1);
        }
        const far = t.far * HIGH * swell * (k ? 1.3 - 0.3 * Math.min(1, swell) : 1) * open[k];
        out[0] += (got[1] * cos - got[2] * sin) * far;
        out[1] += got[0] * far;
        out[2] += (got[1] * sin + got[2] * cos) * far;
      }
      out[1] /= Math.hypot(1, out[1] / Math.max((out[1] > 0 ? 0.7 : 0.29) * HIGH * swell, 0.001));
    }
    if (share[1] + share[0] * storm > 0) {
      const beat = (time + start - c[0]) / period, n = Math.floor(beat + 0.5);
      const even = this.high(x, z, n), hump = this.hump(x, z, n), great = share[0] * storm, a = (beat - n) * period + great * 0.5 * (hump - 0.74), high = SURF * swell * share[1] * even + GREAT * great * hump ** 1.2, most = 0.78 * Math.max(c[1], 0), r = high / Math.max(most, 0.001);
      const bore = smooth(1, 1.8, r), H = (high * most) / Math.max((high ** 4 + most ** 4) ** 0.25, 0.0001);
      const wide = period * (a < 0 ? mix(0.18, 0.06, Math.max(smooth(0.55, 1, r), 0.6 * great)) : mix(0.18 - 0.09 * great, 0.21, bore));
      const hill = 1 / Math.cosh(clamp(a / wide, -9, 9)) ** 2, push = H * 0.7 * hill ** 3 * smooth(0.8, 1.05, r) * (1 - 0.7 * bore);
      out[0] += way[0] * push;
      out[1] += H * (hill - 0.2 + 0.2 * smooth(0.3 * period, 0.5 * period, Math.abs(a)));
      out[2] += way[1] * push;
    }
    return out;
  }

  /** the level of the water over a place. `swell` is that of uSea, lightning only asks in a storm */
  height(x, z, time, swell = 1) {
    // the water that stands here rests somewhere near
    let m = this.move(x, z, time, swell);
    for (let i = 0, u = x, v = z; i < 6; i++) {
      u += (x - m[0] - u) * 0.7;
      v += (z - m[2] - v) * 0.7;
      m = this.move(u, v, time, swell);
    }
    return m[1];
  }
}
