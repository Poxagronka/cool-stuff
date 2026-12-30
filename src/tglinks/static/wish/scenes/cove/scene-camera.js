// the camera: it looks at the coast from the sea and only sways, because the
// picture is composed for one side. it is fitted to a place in the hero and
// mapped into the full-viewport canvas, so nothing is cut at the hero's edge.
import { invert, lookAt, multiply, perspective, transform } from "./scene-gl.js";

const DIST = 3.6;

export const heroHeight = (vh) => Math.min(vh * 0.62, 620);

export class Camera {
  constructor() {
    this.tilt = [0, 0]; // eased pointer position, -1..1
  }

  update(vw, vh, scroll, time) {
    const hero = heroHeight(vh), wide = vw >= 760;
    // css px of one world unit, and where the origin of the world stands.
    // the cover and the title keep the bottom left, on a phone the bottom.
    this.unit = wide ? Math.min(hero * 0.58, vw * 0.265) : Math.min(vw * 0.51, hero * 0.42);
    const cx = wide ? Math.min(vw * 0.71, vw / 2 + 400) : vw * 0.45;
    const cy = hero * (wide ? 0.645 : 0.485) - scroll;
    const at = [0.12, 0, 0];
    // a slightly higher eye keeps the far edge of the swash above the breakers
    const el = 0.465 - 0.035 * this.tilt[1] + 0.22 * Math.min(1, scroll / hero);
    const az = -0.095 + 0.05 * Math.sin(time * 0.05) + 0.065 * this.tilt[0];
    this.eye = [at[0] + DIST * Math.cos(el) * Math.sin(az), DIST * Math.sin(el), DIST * Math.cos(el) * Math.cos(az)];
    this.view = lookAt(this.eye, at);
    const proj = perspective(2 * Math.atan(vh / (2 * DIST * this.unit)), vw / vh, 1, 8);
    const shift = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (2 * cx) / vw - 1, 1 - (2 * cy) / vh, 0, 1];
    this.vp = multiply(shift, multiply(proj, this.view));
    this.inv = invert(this.vp);
    this.vw = vw;
    this.vh = vh;
    this.bottom = hero - scroll;
  }

  /** viewport css px of a world point */
  project(x, y, z) {
    const c = transform(this.vp, x, y, z);
    return { x: ((c[0] / c[3] + 1) / 2) * this.vw, y: ((1 - c[1] / c[3]) / 2) * this.vh };
  }

  /** where the ray through a css px meets the level of the water and the valley */
  ground(cx, cy, level = 0.04) {
    const p = transform(this.inv, (cx / this.vw) * 2 - 1, 1 - (cy / this.vh) * 2, 1);
    const far = [p[0] / p[3], p[1] / p[3], p[2] / p[3]];
    const k = (level - this.eye[1]) / (far[1] - this.eye[1]);
    if (!(k > 0)) return null;
    return [this.eye[0] + (far[0] - this.eye[0]) * k, this.eye[2] + (far[2] - this.eye[2]) * k];
  }
}
