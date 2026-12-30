// which part of a solid flies right now. the ground is split into tiles, and each
// tile is drawn either as the whole mesh or as its loose pieces. nothing is read
// back from the gpu: the same equations run here once for a tile, always with the
// worst case, so a tile is whole only while no piece of it can have moved.
const SIDE = 0.2;     // of a tile
const HUSH = 0.002;   // `burst` holds a piece still up to this offset, before the scale
const REACH = 0.3;    // firs and hanging points stand out of their tile by less
const SWIRL = 3.15;   // the longest vector that `swirl` gives

/**
 * one index buffer for both forms of a solid: the triangles of the mesh by tile, then
 * the pieces by tile. their corners stand in one buffer too, the mesh after the pieces.
 * `from` has the triangle that each piece was cut from: so both forms of a tile share an outline.
 */
export function tiled({ pos, index }, { from, homes }) {
  const cells = new Map(), many = index.length / 3, own = new Array(many), mesh = from.length * 3;
  for (let t = 0; t < many; t++) {
    const p = index[t * 3] * 4, q = index[t * 3 + 1] * 4, r = index[t * 3 + 2] * 4;
    const x = (pos[p] + pos[q] + pos[r]) / 3, z = (pos[p + 2] + pos[q + 2] + pos[r + 2]) / 3;
    const key = Math.floor(z / SIDE) * 1000 + Math.floor(x / SIDE);
    if (!cells.has(key)) cells.set(key, { key, whole: [], loose: [], low: [9, 9, 9], high: [-9, -9, -9], agit: 0, v: 0, far: 0 });
    own[t] = cells.get(key);
    own[t].whole.push(t);
  }
  for (let i = 0; i < from.length; i++) {
    const c = own[from[i]];
    c.loose.push(i);
    for (let k = 0; k < 3; k++) {
      const v = homes[i * 4 + k];
      if (v < c.low[k]) c.low[k] = v;
      if (v > c.high[k]) c.high[k] = v;
    }
  }
  // the far rows first, like the mesh, because the melting sides of the slab are blended
  const tiles = [...cells.values()].sort((a, b) => a.key - b.key), all = new Uint32Array(index.length + from.length * 3);
  let at = 0;
  for (const form of ["whole", "loose"]) {
    for (const c of tiles) {
      const start = at;
      for (const t of c[form]) for (let k = 0; k < 3; k++) all[at++] = form === "whole" ? mesh + index[t * 3 + k] : t * 3 + k;
      c[form] = [start, at - start];
    }
  }
  for (const c of tiles) {
    c.mid = c.low.map((v, k) => (v + c.high[k]) / 2);
    c.size = Math.hypot(...c.high.map((v, k) => v - c.mid[k]));
  }
  return { index: all, tiles };
}

/**
 * one step of the bounds: how far the wildest piece of each tile may be from home.
 * false while the pointer is so far away that nothing at all can have left it.
 */
export function drift(sheets, dt, { eye, dir, vel, strength, radius }, scale) {
  const wide = radius * 1.35, carry = Math.hypot(...vel), [ex, ey, ez] = eye, [dx, dy, dz] = dir;
  let awake = false;
  for (const { tiles } of sheets) {
    for (const c of tiles) {
      const x = c.mid[0] - ex, y = c.mid[1] - ey, z = c.mid[2] - ez, along = x * dx + y * dy + z * dz;
      const d = Math.sqrt(Math.max(0, x * x + y * y + z * z - along * along)) - c.size - c.far;
      const near = (gap) => strength * Math.exp(-(Math.max(0, gap) ** 2) / (wide * wide)), hit = near(d);
      c.agit = Math.min(c.agit * Math.exp(-dt / 0.9) + hit * dt * 7, 1.6);
      const k = 6.5 * (1 - 0.8 * Math.min(c.agit, 1));
      const push = hit * (34 * scale + 9 * carry) + c.agit * (4.5 * SWIRL + 0.5) * scale;
      c.v = Math.min(c.v + (push - k * c.far - 2 * Math.sqrt(k) * c.v) * dt, 7 * scale);
      c.far = Math.max(0, c.far + c.v * dt);
      c.flies = c.far > HUSH * scale;
      awake ||= c.agit > 1e-4 || near(d - REACH) > 1e-4;
    }
  }
  return awake;
}

/** the parts of the index buffer to draw, [first, count, loose] each, neighbours joined. null when all is calm */
export function runs(tiles) {
  if (!tiles.some((c) => c.flies)) return null;
  const out = [];
  for (const c of tiles) {
    const [start, count] = c.flies ? c.loose : c.whole, last = out.at(-1);
    if (last && last[2] === c.flies) last[1] += count;
    else out.push([start, count, c.flies]);
  }
  return out;
}
