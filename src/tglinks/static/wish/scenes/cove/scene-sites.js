import { heroHeight } from "./scene-camera.js";
import { sampler } from "./scene-mesh.js";
import { FIELD } from "./scene-strand.js";

export const FIR = 0, PEAK = 1, ARCH = 2, SEA = 3, SAND = 4;

export const canStrike = cam => cam.bottom > 0.3 * heroHeight(cam.vh);

// the ceiling can move independently of the direction of the key
export function origin(kind, hit, rnd) {
  const side = hit[0] < 0.11 ? 1 : -1;
  const x = hit[0] + side * (0.32 + rnd() * 0.33) * (kind === SAND ? 0.68 : 1);
  const z = kind === PEAK || kind === SAND ? -0.21 - rnd() * 0.12 : -0.31 - rnd() * 0.17;
  return [x, 0.907 + 0.048 * rnd(), z];
}

export function retry(source, hit, n, rnd) {
  return [
    hit[0] + (source[0] - hit[0]) * (n === 1 ? 0.52 : n === 2 ? -0.46 : 0.18) * (0.72 + rnd() * 0.5),
    0.91 + 0.04 * rnd(),
    Math.min(0.03, hit[2] + rnd() * 0.16 - 0.09),
  ];
}

function foamLimit(beach, x, t, squall) {
  const dx = x - beach.x, clock = t / 5.6 + 0.14 - 0.23 * dx + 0.036 * Math.sin(dx * 12 + beach.phase);
  const reach = (w) => 0.197 + 0.046 * Math.sin(w * 2.4 + beach.phase) + 0.023 * Math.sin(18 * dx + 1.5 * w);
  const slide = (s, top) => top - (top + 0.049) * ((s - 0.37) / (s < 0.37 ? 0.37 : 0.75)) ** 2;
  const w = Math.floor(clock), age = clock - w;
  // allow for the maximum ripple, half-float rounding and a frame of travel
  return 0.033 + Math.max(slide(age, reach(w)), slide(age + 1, reach(w - 1)),
    squall > 1.7 ? slide((squall - 1.77) / 5.6, 0.354) : 0);
}

export function strikeSites({ solid, trees, field }, land, lower) {
  const { pos } = solid, { beach, arch, stacks } = land.shore, look = sampler(land);
  const lists = [[], [], [], [], []];
  for (let i = 0; i < trees.count * 4; i += 4) {
    const r = trees.roots;
    if (r[i + 3] >= 0.116 && r[i + 1] + r[i + 3] > 0.271 && r[i] > -0.65 && r[i] < 0.95)
      lists[FIR].push({ kind: FIR, i });
  }
  for (let i = 0; i < pos.length; i += 4) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2], tag = pos[i + 3];
    if (x < -0.78 || x > 1.13 || y < 0.025) continue;
    let kind;
    if (tag === -1 && Math.abs(x - arch.x) < arch.a * 0.64 && y > arch.crown + 0.045 &&
        z > arch.z - 0.071 && y >= pos[i - 3] && y >= pos[i + 5]) kind = ARCH;
    if (!tag && !lower[i / 4]) {
      if (z < -0.53 && y > 0.375 && y < 0.69 &&
          y > look(x, z + 0.056, 0) + 0.027 && y > look(x, z - 0.056, 0)) kind = PEAK;
      if (y > 0.047 && y < 0.18 && stacks.some(s => (x - s.x) ** 2 + (z - s.z) ** 2 < s.r ** 2)) kind = SEA;
    }
    if (!tag && Math.abs(x - beach.x) < 0.207 && y < 0.076 && y > 0.032) {
      const d = -look(x, z, 1), fx = Math.floor((x - FIELD.x) * FIELD.pixels / FIELD.size);
      const fz = Math.floor((z - FIELD.z) * FIELD.pixels / FIELD.size);
      if (d > 0.116 && d < 0.272 && field[(fz * FIELD.pixels + fx) * 4 + 2] < 8) kind = SAND;
    }
    if (kind !== undefined) lists[kind].push({ kind, i, p: [x, y, z] });
  }
  return lists;
}

export function exposure(land, sea) {
  const { beach } = land.shore, look = sampler(land);
  function dry(x, z, t, squall) {
    const d = -look(x, z, 1);
    return d >= 0.006 + Math.max(foamLimit(beach, x, t, squall), foamLimit(beach, x, t + 0.06, squall + 0.06),
      foamLimit(beach, x, t + 0.13, squall + 0.13));
  }
  return (kind, p, cam, t, squall) => {
    const [x, y, z] = p, { eye } = cam;
    const screen = cam.project(x, y, z);
    const hero = heroHeight(cam.vh);
    if (screen.x < 0.079 * cam.vw || screen.x > 0.924 * cam.vw ||
        screen.y < 0.082 * hero || screen.y > hero * (cam.vw < 760 ? 0.675 : 0.735)) return false;
    if (kind === ARCH) return squall <= 0.4 || squall >= 1.94;
    if (kind !== SEA && kind !== SAND) return true;
    if (squall < 2.42 || (kind === SAND && !dry(x, z, t, squall))) return false;
    const dx = eye[0] - x, dy = eye[1] - y, dz = eye[2] - z;
    for (let k = 0.006; k < 1 && y + dy * k < 0.34; k += 0.005) {
      const a = x + dx * k, b = z + dz * k, d = look(a, b, 1);
      if (d > 0 && y + dy * k < (sea ? sea.height(a, b, t) + 0.009 : 0.052 + 0.66 * d)) return false;
    }
    return true;
  };
}
