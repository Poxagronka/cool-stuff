// the camera: it stands in the shallows, a hand above the water, and looks along the
// wash at the arch. it is level, so what stands upright stays upright, and its picture
// is moved to a place in the hero, so nothing is cut at the hero's edge.
import { invert, lookAt, multiply, perspective, transform } from "./scene-gl.js";
import { smooth } from "./scene-random.js";

export const EYE = [0.44, 0.125, 1.3], NEAR = 0.14, FAR = 5;
export const AIM = [0.0, 0.125, 0.14];

// the engine sizes its grains for a coast seen from 3.6 units away. this one is seen
// from one, so a unit counts for less there, or near drops and flakes would be balls
const GRAIN = 0.22;

/** how far to the right of its way a place lies, for one step ahead: the picture reaches from -0.48 to 0.43, on a phone from -0.2 */
export function aside(x, z) {
  const dx = EYE[0] - AIM[0], dz = EYE[2] - AIM[2];
  return ((x - EYE[0]) * dz - (z - EYE[2]) * dx) / ((EYE[0] - x) * dx + (EYE[2] - z) * dz);
}

/**
 * a place that no picture shows: `fade` of the shaders is 0 there whatever its noise is, or
 * it lies to the right of the widest page. `fine` is a big screen. nothing is built on it
 */
export function gone(x, z, fine) {
  const way = aside(x, z), left = 0.42 * smooth(0.05, 0.6, EYE[0] - x), near = 0.35 * Math.max(z, 0);
  return way < -0.56 || way > (fine ? 1.5 : 0.85) || Math.hypot(x - EYE[0], z - EYE[2]) < 0.24 + left || x - near < -1.55 || x + near > 1.93;
}

/**
 * tells what stands behind the crests of the range for every place of the camera: from each
 * of three eyes the steepest ground on the way is kept, by direction and distance
 */
export function hiddenBy(look) {
  const A = 220, D = 170, STEP = 0.016, FROM = -1.15, TURN = 1.9 / A;
  const eyes = [-0.06, 0, 0.06].map((side) => {
    const x0 = EYE[0] + side, y0 = 0.22, steep = new Float32Array(A * D).fill(-9);
    for (let a = 0; a < A; a++) for (let k = 1, s = Math.sin(FROM + a * TURN), c = Math.cos(FROM + a * TURN); k < D; k++) {
      const d = k * STEP;
      steep[a * D + k] = Math.max(steep[a * D + k - 1], d < 0.3 ? -9 : (look(x0 + d * s, EYE[2] - d * c, 0) - y0) / d);
    }
    return { x0, y0, steep };
  });
  return (x, y, z) => z < -0.45 && eyes.every(({ x0, y0, steep }) => {
    const d = Math.hypot(x - x0, z - EYE[2]), a = Math.floor((Math.atan2(x - x0, EYE[2] - z) - FROM) / TURN), k = Math.min(D - 1, Math.floor(d / STEP) - 2);
    return a >= 0 && a < A - 1 && (y + 0.015 - y0) / d < Math.min(steep[a * D + k], steep[(a + 1) * D + k]);
  });
}

export const heroHeight = (vh) => Math.min(vh * 0.62, 620);

export class Camera {
  constructor() {
    this.tilt = [0, 0]; // eased pointer position, -1..1
  }

  update(vw, vh, scroll, time) {
    const hero = heroHeight(vh), wide = vw >= 760;
    // css px of one world unit at the distance of one
    const focal = wide ? Math.min(hero * 1.75, vw * 0.74) : Math.min(vw * 1.42, hero * 1.2);
    this.scale = focal / 3.6;
    this.unit = GRAIN * this.scale; // for sprites
    // where the arch stands: over the end of the title, and on a phone left of the middle
    const cx = wide ? vw / 2 + Math.min(vw * 0.135, 230) : vw * 0.35;
    const cy = hero * (wide ? 0.53 : 0.41) - scroll;
    const up = 0.09 * Math.min(1, scroll / hero);
    this.eye = [EYE[0] + 0.035 * this.tilt[0] + 0.02 * Math.sin(time * 0.05), EYE[1] - 0.012 * this.tilt[1] + 0.004 * Math.sin(time * 0.6) + up, EYE[2]];
    this.view = lookAt(this.eye, [AIM[0], this.eye[1], AIM[2]]);
    const proj = perspective(2 * Math.atan(vh / (2 * focal)), vw / vh, NEAR, FAR);
    const shift = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (2 * cx) / vw - 1, 1 - (2 * cy) / vh, 0, 1];
    this.vp = multiply(shift, multiply(proj, this.view));
    this.inv = invert(this.vp);
    // where the picture has its middle and its horizon, for the sky
    this.middle = [cx, cy];
    this.vw = vw;
    this.vh = vh;
    this.bottom = hero - scroll;
  }

  /** viewport css px of a world point */
  project(x, y, z) {
    const c = transform(this.vp, x, y, z);
    return { x: ((c[0] / c[3] + 1) / 2) * this.vw, y: ((1 - c[1] / c[3]) / 2) * this.vh };
  }

  /** where the ray through a css px meets the level of the water, nothing above the horizon */
  ground(cx, cy, level = 0) {
    const p = transform(this.inv, (cx / this.vw) * 2 - 1, 1 - (cy / this.vh) * 2, 1);
    const far = [p[0] / p[3], p[1] / p[3], p[2] / p[3]];
    const k = (level - this.eye[1]) / (far[1] - this.eye[1]);
    if (!(k > 0)) return null;
    return [this.eye[0] + (far[0] - this.eye[0]) * k, this.eye[2] + (far[2] - this.eye[2]) * k];
  }
}
