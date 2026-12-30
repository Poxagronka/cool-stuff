// where lightning strikes on this coast: five lists of places, from which cloud it
// comes, and whether the viewer sees the place.
import { AIM, aside, EYE, heroHeight } from "./scene-camera.js";
import { BRIDGE } from "./scene-shore.js";
import { sampler } from "./scene-mesh.js";
import { FIELD } from "./scene-strand.js";

export const FIR = 0, PEAK = 1, ARCH = 2, SEA = 3, SAND = 4;

export const canStrike = (cam) => cam.bottom > 0.3 * heroHeight(cam.vh);

// the eye is low and near, so a cloud at the top of the picture hangs the lower the closer it is
const roof = (z) => EYE[1] + 0.262 * (EYE[2] - z);

export function origin(kind, hit, rnd) {
  const z = kind === PEAK ? hit[2] + 0.06 + 0.1 * rnd() : -0.34 - 0.17 * rnd();
  // the same way on the screen is longer farther off. it comes from the side with more sky
  const far = (EYE[2] - z) / (EYE[2] - hit[2]), side = hit[0] < 0.2 ? 1 : -1;
  const x = EYE[0] + (hit[0] - EYE[0]) * far + side * (0.11 + 0.22 * rnd());
  return [x, roof(z) + 0.03 * rnd(), z];
}

export function retry(source, hit, n, rnd) {
  const z = Math.min(source[2] + 0.14 * n * rnd(), 0.1), far = (EYE[2] - z) / (EYE[2] - hit[2]);
  const x = EYE[0] + (hit[0] - EYE[0]) * far, lean = [0, 0.5, -0.45, 0.16][n];
  return [x + (source[0] - x) * lean * (0.72 + 0.5 * rnd()), roof(z), z];
}

export function strikeSites({ solid, trees, field }, land, lower) {
  const { pos } = solid, { arch, stacks } = land.shore, look = sampler(land), lists = [[], [], [], [], []];
  for (let i = 0; i < trees.count * 4; i += 4) if (trees.roots[i + 3] >= 0.115) lists[FIR].push({ kind: FIR, i });
  for (let i = 0; i < pos.length; i += 4) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2], tag = pos[i + 3];
    if (y < 0.03 || tag > 0) continue;
    let kind;
    if (tag === BRIDGE) {
      if (Math.abs(x - arch.x) < arch.a * 0.64 && y > arch.crown + 0.045 && z > arch.z - 0.071 && y >= pos[i - 3] && y >= pos[i + 5]) kind = ARCH;
    } else if (z < -0.53 && (x > 0.15 || !lower[i / 4])) {
      // the range on the right counts along its whole crest: some seeds show no summit there
      if (y > 0.3 && y > look(x, z + 0.056, 0) + 0.027 && y > look(x, z - 0.056, 0)) kind = PEAK;
    } else if (!lower[i / 4] && y > 0.07 && stacks.some((s) => (x - s.x) ** 2 + (z - s.z) ** 2 < s.r ** 2)) kind = SEA;
    if (tag === 0 && y < 0.14 && z > 0.2 && Math.abs(aside(x, z)) < 0.43) {
      const d = -look(x, z, 1), at = (v) => Math.floor(v * FIELD.pixels / FIELD.size);
      const q = (at(z - FIELD.z) * FIELD.pixels + at(x - FIELD.x)) * 4 + 2;
      if (d > 0.14 && d < 0.6 && !field[q]) kind = SAND;
    }
    // from below, the top of the bridge hides behind its own edge, so its places stand off it
    const off = kind === ARCH ? 0.004 : 0;
    if (kind !== undefined) lists[kind].push({ kind, i, p: [x, y + off, z + off] });
  }
  return lists;
}

export function exposure(land) {
  const { arch } = land.shore, way = Math.hypot(EYE[0] - AIM[0], EYE[2] - AIM[2]);
  return (kind, [x, y, z], cam, t, squall) => {
    const { eye } = cam, hero = heroHeight(cam.vh), wide = cam.vw >= 760, at = cam.project(x, y, z);
    // not behind the eye, not at the rim, and not under the words
    if ((eye[0] - x) * (EYE[0] - AIM[0]) + (eye[2] - z) * (EYE[2] - AIM[2]) < 0.3 * way) return false;
    if (at.x < (wide ? 0.31 : 0.07) * cam.vw || at.x > 0.93 * cam.vw || at.y < 0.07 * hero || at.y > hero * (wide ? 0.93 : 0.66)) return false;
    if (z < arch.z - 0.2) {
      // a place seen through the opening: the bridge hides the way down from the cloud
      const k = (eye[2] - arch.z) / (eye[2] - z), u = eye[0] + (x - eye[0]) * k, v = eye[1] + (y - eye[1]) * k;
      if (v < arch.crown + 0.1 && Math.abs(u - arch.x) < arch.a + 0.09) return false;
    }
    if (kind === ARCH) return squall <= 0.4 || squall >= 1.94;
    if (kind === SEA) return squall >= 2.42;
    // the dry sand lies outside the picture: a common wave can still run over the place, the big one must not
    if (kind === SAND) return squall >= 12;
    return true;
  };
}
