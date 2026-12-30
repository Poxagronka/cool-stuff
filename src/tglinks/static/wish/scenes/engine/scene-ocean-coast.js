// how a swell finds its way to a shore: once, on a coarse grid, from the depth
// alone. it slows down on shallow ground, so its front turns towards the beach.
import { G } from "./scene-ocean-bake.js";

const TAU = Math.PI * 2;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** speed of a wave with this period, by eckart. the shader has the same line */
export const speed = (h, period) => ((G * period) / TAU) * Math.sqrt(Math.tanh(((TAU / period) ** 2 / G) * Math.max(h, 0.012)));

/**
 * `depth(x, z)` is negative on land. gives for each cell the seconds the swell
 * needs to get there, the depth, the way it runs, and how much of it is left there:
 * all in the open, little behind a headland.
 */
export async function bakeCoast({ depth, box, heading: [hx, hz], period }, rest) {
  const W = 128, cell = box.w / W, H = Math.ceil(box.d / cell), size = W * H;
  const deep = new Float32Array(size), slow = new Float32Array(size);
  const x = (i) => box.x0 + (i + 0.5) * cell, z = (j) => box.z0 + (j + 0.5) * cell;
  const open = speed(9, period);
  let wall = new Float32Array(size), time = new Float32Array(size).fill(1e3);
  const at = (m, i, j) => m[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))];
  const calm = (m, i, j) => (4 * at(m, i, j) + 2 * (at(m, i - 1, j) + at(m, i + 1, j) + at(m, i, j - 1) + at(m, i, j + 1))
    + at(m, i - 1, j - 1) + at(m, i + 1, j - 1) + at(m, i - 1, j + 1) + at(m, i + 1, j + 1)) / 16;
  for (let j = 0, p = 0; j < H; j++) for (let i = 0; i < W; i++, p++) deep[p] = depth(x(i), z(j));
  await rest();
  for (let j = 0, p = 0; j < H; j++) for (let i = 0; i < W; i++, p++) {
    slow[p] = cell / speed(deep[p], period);
    // a wave breaks over a slope and only sloshes at a wall, where the ground
    // climbs about as much as it is long
    const climb = Math.hypot(at(deep, i + 1, j) - at(deep, i - 1, j), at(deep, i, j + 1) - at(deep, i, j - 1)) / (2 * cell);
    wall[p] = deep[p] > -0.5 ? smooth(0.9, 1.6, climb) : 1;
    // the swell enters as a straight front over the sides that face it
    const edge = (hz < 0 ? j === H - 1 : j === 0) || (hx > 0 ? i === 0 : i === W - 1);
    if (edge && deep[p] > 0) time[p] = ((x(i) - box.x0) * hx + (z(j) - box.z0 - box.d) * hz) / open + 1;
  }
  // the shallows end softly too, or a breaker and its foam would be cut off in a line
  let bank = deep.map((h) => 1 - smooth(0.26, 0.45, h)), bed = deep.map((h) => Math.min(0.5, Math.max(0, h)));
  const soft = (m) => m.map((_, p) => calm(m, p % W, Math.floor(p / W)));
  for (let k = 0; k < 22; k++) {
    [wall, bank, bed] = [soft(wall), soft(bank), soft(bed)];
    await rest();
  }
  // fast sweeping: each round follows the fronts of one quarter of the circle
  for (let round = 0; round < 12; round++) {
    const right = round & 1, down = round & 2;
    for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) {
      const i = right ? a : W - 1 - a, j = down ? b : H - 1 - b, p = j * W + i;
      const u = Math.min(i ? time[p - 1] : 1e3, i < W - 1 ? time[p + 1] : 1e3), v = Math.min(j ? time[p - W] : 1e3, j < H - 1 ? time[p + W] : 1e3);
      const s = slow[p], d = Math.abs(u - v);
      time[p] = Math.min(time[p], d >= s ? Math.min(u, v) + s : (u + v + Math.sqrt(2 * s * s - d * d)) / 2);
    }
    await rest();
  }
  // the kinks of the sweep would show as stripes in the sun
  for (let k = 0; k < 5; k++) time = soft(time);
  await rest();
  // a place gets the part of the swell that comes to it past the headlands
  const fan = [-1.05, -0.79, -0.52, -0.26, 0, 0.26, 0.52, 0.79, 1.05], seen = new Float32Array(size);
  for (let j = 0, p = 0; j < H; j++) {
    for (let i = 0; i < W; i++, p++) {
      if (deep[p] < -0.35) continue;
      let sum = 0, all = 0;
      for (const a of fan) {
        const w = Math.cos(a) ** 2, dx = -(hx * Math.cos(a) - hz * Math.sin(a)), dz = -(hz * Math.cos(a) + hx * Math.sin(a));
        let free = 1;
        // land right at the place itself does not count, or no wave would reach a beach
        for (let r = 3.5; r < 48; r += 1.5) {
          const u = Math.round(i + dx * r), v = Math.round(j + dz * r);
          if (u < 0 || v < 0 || u >= W || v >= H) break;
          if (deep[v * W + u] < -0.02) { free = 0; break; }
        }
        sum += w * free;
        all += w;
      }
      seen[p] = Math.min(1, (1.15 * sum) / all);
    }
    await rest();
  }
  // two maps, one over the other: the travel, and the shares of the swell and of
  // the breakers with the softened ground. the swell dies out over a shallow slope, but not at a wall
  const field = new Float32Array(size * 8);
  for (let j = 0, p = 0; j < H; j++) for (let i = 0; i < W; i++, p++) {
    if (!i) await rest();
    const gx = calm(time, i + 1, j) - calm(time, i - 1, j), gz = calm(time, i, j + 1) - calm(time, i, j - 1), l = Math.hypot(gx, gz) || 1;
    field.set([calm(time, i, j), deep[p], gx / l, gz / l], p * 4);
    const s = 0.06 + 0.94 * calm(seen, i, j), steep = Math.min(1, 1.5 * wall[p]);
    const shoal = Math.min(1.2, (0.45 / Math.max(deep[p], 0.05)) ** 0.25);
    field.set([s * Math.max(smooth(0.03, 0.42, deep[p]), steep), s * (1 - steep) * shoal * bank[p], bed[p]], (size + p) * 4);
  }
  return { field, W, H, box: [box.x0, box.z0, 1 / (W * cell), 1 / (H * cell)] };
}
