// what flies when the pointer stirs the land: every solid cut into small loose
// triangles, and a home for each of them, for each point and each branch.
import { pause } from "./scene-gl.js";
import { tiled } from "./scene-tiles.js";

const MOST = 4e7;   // numbers in the corners of one solid. past it the arguments are wrong

/** cuts a solid into loose triangles, none longer than a piece, each with a home inside it */
async function shatter({ pos, index, relief }, rnd, { hem, piece, strip, seen }) {
  // a length that is not a number would cut the pieces without end
  if (!(piece > 0 && strip > 0 && Number.isFinite(hem))) throw new Error(`bad piece ${piece}, strip ${strip} or hem ${hem}`);
  let room = pos.length, corners = new Float32Array(room * 2), tint = relief && new Uint8Array(room * 2);
  corners.set(pos);
  tint?.set(relief);
  const wide = (a, b) => {
    const p = corners, dy = p[a + 1] - p[b + 1] - hem * (Math.max(p[a + 3], 0) - Math.max(p[b + 3], 0));
    return (p[a] - p[b]) ** 2 + dy * dy + (p[a + 2] - p[b + 2]) ** 2;
  };
  const out = [], from = [];
  for (let i = 0; i < index.length; i += 3) {
    if (i % 60000 === 0) await pause();
    const todo = [index[i] * 4, index[i + 1] * 4, index[i + 2] * 4];
    while (todo.length) {
      const c = todo.pop(), b = todo.pop(), a = todo.pop(), ab = wide(a, b), bc = wide(b, c), ca = wide(c, a);
      const most = Math.max(ab, bc, ca);
      if (most < (corners[a + 3] + corners[b + 3] + corners[c + 3] > 0 ? strip : piece) ** 2) { out.push(a, b, c); from.push(i / 3); continue; }
      const [p, q, r] = most === ab ? [a, b, c] : most === bc ? [b, c, a] : [c, a, b], m = room;
      room += 4;
      if (room > MOST) throw new Error("too many pieces");
      if (room > corners.length) {
        const more = new Float32Array(room * 2), tints = tint && new Uint8Array(room * 2);
        more.set(corners);
        tints?.set(tint);
        [corners, tint] = [more, tints];
      }
      for (let k = 0; k < 4; k++) {
        corners[m + k] = (corners[p + k] + corners[q + k]) / 2;
        if (tint) tint[m + k] = (tint[p + k] + tint[q + k]) / 2;
      }
      todo.push(p, m, r, m, q, r);
    }
  }
  await pause();
  const flat = new Float32Array(out.length * 4), tints = tint && new Uint8Array(out.length * 4);
  const homes = new Float32Array((out.length / 3) * 4);
  for (let i = 0; i < out.length; i++) {
    for (let k = 0; k < 4; k++) {
      flat[i * 4 + k] = corners[out[i] + k];
      if (tints) tints[i * 4 + k] = tint[out[i] + k];
    }
    if (i % 3 < 2) continue;
    // a random place in the piece, so that the grains don't fly in rows
    const s = Math.sqrt(rnd()), t = rnd(), o = (i - 2) * 4, h = ((i - 2) / 3) * 4;
    for (let k = 0; k < 4; k++) homes[h + k] = flat[o + k] * (1 - s) + flat[o + 4 + k] * s * (1 - t) + flat[o + 8 + k] * s * t;
    homes[h + 1] -= Math.max(homes[h + 3], 0) * hem;
    homes[h + 3] = seen(homes[h], homes[h + 2]);
  }
  return { pos: flat, relief: tints, homes, from };
}

/**
 * the homes of all that `buildMesh` made. the last number of a home is its share in the smoke.
 * `hem` is how far the skirt hangs, `piece` and `strip` the longest side of a piece of the
 * ground and of the skirt, `seen(x, z)` is 0 where the slab has melted into the page, and
 * `arch` the gate whose light goes out with it, if there is one.
 */
export async function loosen({ solid, water, rock, sea, trees }, rnd, shape) {
  const { seen, arch } = shape, land = await shatter(solid, rnd, shape), waves = await shatter(water, rnd, shape);
  let best = Infinity;
  for (let i = 0, h = land.homes; arch && i < h.length; i += 4) {
    const d = Math.hypot(h[i] - arch.x, h[i + 1] - arch.crown, h[i + 2] - arch.z);
    if (d < best) [best, land.homes.key] = [d, i / 4];
  }
  await pause();
  const cloud = ({ pos, meta, count }) => {
    const homes = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const [x, y, z] = pos.subarray(i * 3, i * 3 + 3), hang = meta[i * 4 + 3];
      homes.set([x, y - (hang < 253 ? hang / 400 : 0), z, seen(x, z)], i * 4);
    }
    return homes;
  };
  const { mesh, tips, roots, forms, count } = trees, twigs = [];
  for (let i = 0; i < mesh.length; i += 12) twigs.push([0, 1, 2].map((k) => (mesh[i + k] + mesh[i + 4 + k] + mesh[i + 8 + k]) / 3));
  for (let i = 0; i < tips.length; i += 4) twigs.push([...tips.subarray(i, i + 3)]);
  const firs = new Float32Array(count * twigs.length * 4);
  for (let i = 0, o = 0; i < count; i++) {
    const [x, y, z, h] = roots.subarray(i * 4, i * 4 + 4), [c, s, lean] = forms.subarray(i * 4, i * 4 + 3);
    for (const [u, t, v] of twigs) {
      firs[o++] = x + c * u - s * v + t * lean;
      firs[o++] = y + t * h;
      firs[o++] = z + s * u + c * v;
      firs[o++] = seen(x, z);
    }
  }
  return { land, waves, homes: { land: land.homes, water: waves.homes, rock: cloud(rock), sea: cloud(sea), fir: firs } };
}

/** both forms of a solid in one buffer, so that a calm tile is drawn as its mesh */
export async function paired({ solid, water }, { land, waves, homes }) {
  const join = (a, b) => { const all = new a.constructor(a.length + b.length); all.set(a); all.set(b, a.length); return all; };
  const both = async (mesh, loose) => {
    await pause();
    return { pos: join(loose.pos, mesh.pos), relief: mesh.relief && join(loose.relief, mesh.relief), ...tiled(mesh, loose) };
  };
  return { land: await both(solid, land), waves: await both(water, waves), homes };
}
