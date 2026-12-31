// the fog as a fluid around the hand. it lies on the ground of the diorama: the flow is solved
// on a map of the land, and the march of the fog reads from it how high the layer stands.
import { LIFE, SHOVES, TAKEN } from "./scene-fluid-glsl.js";
import { FOG } from "./scene-coast.js";
import { texture, transform, UNITS } from "./scene-gl.js";

const LAG = 0.06;  // seconds that the air needs to feel that the hand has slowed down
const STEP = 0.01; // seconds, no shorter: a screen of 120 hz gets the same eddies as one of 60. a phone solves 30
const CAP = 12.8;  // radii of the hand a second. the fog is viscous: a faster hand slips through it
const CALM = 3;    // seconds after the last move. what is left then only creeps, and half the passes do
const LOOK = 0.05; // seconds between two looks for the ground: to read an answer back holds up a frame
const STILL = { uSeen: 0, uNear: [0, 0, 1, 0], uPlot: FOG.plot };
const MAPS = { flow: "uDraft", press: "uPress", wisp: "uWisp", bed: "uBed", wake: "uWake" };

export class Fluid {
  constructor(gl, small) {
    Object.assign(this, { gl, small, maps: {}, frames: {}, quiet: LIFE, left: 0, found: 0, lost: 0, close: 0, way: 0, wait: 0, grip: 0, push: [0, 0], shown: STILL });
    const [, , w, d] = FOG.plot, wide = small ? 160 : 256, size = [wide, Math.round(wide * d / w)];
    gl.activeTexture(gl.TEXTURE0 + UNITS.uWake);
    for (const key in MAPS) this.maps[key] = Array.from({ length: key === "bed" || key === "wake" ? 1 : 2 }, () => this.target(...size));
    this.maps.pick = [this.target(1, 1)];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.back = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.back);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 16, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }

  target(w, h) {
    const { gl } = this, tex = texture(gl, gl.TEXTURE_2D), fb = gl.createFramebuffer();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h, id: this.made = (this.made ?? 0) + 1 };
  }

  /** one framebuffer for two maps at once */
  both(a, b) {
    const { gl } = this, fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    [a, b].forEach((m, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, m.tex, 0));
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return fb;
  }

  /** one pass into the other half of a map, or of two */
  pass(name, into, f, set, and) {
    const { gl, paint } = this, keys = and ? [into, and] : [into], maps = keys.map(key => this.maps[key]), [to, two] = maps.map(m => m[1] ?? m[0]), u = paint.use(name, f);
    gl.uniform4fv(u.uPlot, FOG.plot);
    set?.(u);
    gl.bindFramebuffer(gl.FRAMEBUFFER, two ? this.frames[`${to.id} ${two.id}`] ??= this.both(to, two) : to.fb);
    gl.viewport(0, 0, to.w, to.h);
    paint.quad();
    for (const map of maps) map.reverse();
    this.bind(keys);
  }

  bind(keys = Object.keys(MAPS)) {
    const { gl } = this;
    for (const key of keys) {
      if (!MAPS[key]) continue;
      gl.activeTexture(gl.TEXTURE0 + UNITS[MAPS[key]]);
      gl.bindTexture(gl.TEXTURE_2D, this.maps[key][0].tex);
    }
  }

  /** the place on the ground at a distance along the ray of a css px */
  place({ cam }, { x, y }, far) {
    const p = transform(cam.inv, (x / cam.vw) * 2 - 1, 1 - (y / cam.vh) * 2, 1);
    const ray = cam.eye.map((v, i) => p[i] / p[3] - v), l = far / Math.hypot(...ray);
    return [cam.eye[0] + ray[0] * l, cam.eye[2] + ray[2] * l];
  }

  /** asks the gpu how far the fog under the pointer is. the answer is read at the next look */
  pick(f, at, dt) {
    const { gl } = this;
    if ((this.wait -= dt) > 0) return;
    this.wait = LOOK;
    if (this.asked) {
      const state = gl.clientWaitSync(this.asked, 0, 0);
      if (state === gl.TIMEOUT_EXPIRED) return;
      const got = new Float32Array(4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.back);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, got);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteSync(this.asked);
      this.asked = null;
      // clear air holds no hand
      this.found = got[1] > 0.12 ? got[0] : 0;
    }
    if (!at || this.near === `${at.x} ${at.y}`) return;
    this.near = `${at.x} ${at.y}`;
    this.pass("fluidPick", "pick", f, u => gl.uniform2f(u.uAim, (at.x / f.vw) * 2 - 1, 1 - (at.y / f.vh) * 2));
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.back);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.asked = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }

  /** the hand is gone. the next one may stand anywhere, so nothing of this one is kept */
  forget() {
    if (this.asked) this.gl.deleteSync(this.asked);
    this.at = this.asked = this.near = null;
    this.found = this.wait = this.lost = 0;
  }

  /** where the hand was and where it is, both seen by the camera of this frame: its lean is no wind */
  hand(f, goal, dt) {
    const last = this.at, ease = 1 - Math.exp(-24 * dt), { radius: r } = FOG;
    if (!goal) return;
    const at = this.at = last ? { ...last, x: last.x + (goal[0] - last.x) * ease, y: last.y + (goal[1] - last.y) * ease } : { x: goal[0], y: goal[1] };
    this.pick(f, at, dt);
    // a fir or a small rock in front hides the hand for a moment, and it goes on behind it
    this.lost = this.found ? 0 : this.lost + dt;
    const found = this.found || (this.lost < 0.25 ? at.far : 0);
    if (!found) return void (at.far = 0);
    // from a rock to the fog behind it the hand is lifted and set down again
    const jump = !at.far || Math.abs(found - at.far) > 5 * r, before = jump ? found : at.far;
    at.far = jump ? found : before + Math.max(-14 * r * dt, Math.min(14 * r * dt, (found - before) * (1 - Math.exp(-9 * dt))));
    const b = this.place(f, at, at.far), [x, z, w, d] = FOG.plot;
    if (b[0] < x || b[1] < z || b[0] > x + w || b[1] > z + d) return void (at.far = 0);
    return [...(jump || !last ? b : this.place(f, last, before)), ...b];
  }

  /** one frame. `goal` is the css px of the pointer or null. gives the uniforms of the march */
  step(paint, f, goal) {
    const { gl } = this, { radius: r } = FOG;
    this.paint = paint;
    // a page that comes back from the background has a new hand, and so has every new touch
    if (!f.dt || !goal) this.forget();
    this.left += f.dt;
    if (this.left < (this.small || this.quiet > CALM ? 0.026 : STEP)) return this.bind(), this.shown;
    // two frames of 45 hz are longer than a step under the hand may be. calm air has no trouble with that
    const dt = Math.min(this.left, this.quiet > CALM ? 0.052 : 1 / 30), asleep = this.quiet >= LIFE;
    this.left = 0;
    if (asleep && !goal) return this.bind(), this.shown;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    const layer = f.mood.uLayer.slice(0, 2).join();
    // land that was away when it was drawn is drawn once more when it is back
    // while it flies its place is a mask with a soft edge, and every other step is enough
    const flies = f.uniforms.uFlown > 0;
    this.bind();
    if (layer !== this.layer || (flies ? this.odd = !this.odd : this.holed)) {
      this.pass("fluidBed", "bed", f);
      this.holed = flies;
    }
    this.layer = layer;
    const path = this.hand(f, goal, dt), move = path ? [path[2] - path[0], path[3] - path[1]] : [0, 0], far = Math.hypot(...move);
    if (far > 0.007 * r) {
      if (asleep) this.clear();
      this.quiet = 0;
    } else this.quiet += dt;
    this.shown = this.quiet < LIFE ? this.flow(f, dt, path, move, far) : STILL;
    this.bind();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.BLEND);
    return this.shown;
  }

  flow(f, dt, path, move, far) {
    const { gl } = this, { radius: r, weight, high, box } = FOG;
    // what a body sheds goes left and right by turns, once in about five widths of it
    this.way += far / r * 0.62;
    const speed = far / dt, k = speed > 1e-3 ? Math.min(speed, CAP * r) / speed / dt : 0, sway = 0.34 * Math.sin(this.way);
    // a swing tears a wider strip out of the fog than a slow hand, and right before the eye a
    // whole hand would cover the page
    const wide = r * Math.min(1, (this.at?.far || 1) / 0.75) * (1 + 0.5 * Math.min(1, Math.max(0, speed / r - 6) / 10));
    const drive = [(move[0] - move[1] * sway) * k, (move[1] + move[0] * sway) * k];
    // a hand that has stopped lets go, or the pair that it threw would be held back by it
    this.grip = Math.max(speed > 0.6 * r ? 1 : 0.04, this.grip * Math.exp(-7 * dt));
    // and what it pushed before it goes on a little without it, whatever the pace of the frames
    const push = this.push = this.push.map((v, i) => v + (drive[i] - v) * (1 - Math.exp(-dt / LAG)));
    const lost = Math.max(0, 1 - (Math.hypot(...drive) + 0.5 * r) / (Math.hypot(...push) + 0.025 * r)) * dt / LAG;
    const thrown = path ? push.map(v => v * lost / 3.5) : [0, 0];
    // the noise of the fog drifts, and the wake goes with it
    const clock = f.uniforms.uCloud[1], drift = -0.3 - 0.7 * Math.min(2, Math.max(0, (clock - (this.clock ?? clock)) / dt));
    this.clock = clock;
    const run = (name, into, and, time = dt, last = 1) => this.pass(name, into, f, u => {
      gl.uniform4f(u.uPath, ...(path ?? [0, 0, 0, 0]));
      gl.uniform4f(u.uDrive, ...drive, path ? wide : 0, time);
      gl.uniform4f(u.uGrip, this.grip, ...thrown, this.way);
      if (u.uLast) gl.uniform1f(u.uLast, last);
      gl.uniform4f(u.uHeavy, weight, high, 0.0044 * drift, -0.0052 * drift);
    }, and);
    run("fluidMove", "flow");
    for (let i = 0; i < 2; i++) run("fluidPress", "press");
    run("fluidFree", "flow", "wisp");
    const shoves = Math.min(SHOVES, Math.ceil(Math.hypot(...drive) * TAKEN * dt / FOG.plot[2] * this.maps.wisp[0].w * 1.5) || 1);
    for (let i = 0; i < shoves; i++) run("fluidHeap", "wisp", "wake", dt / shoves, i === shoves - 1 ? 1 : 0);
    // shorter steps of the march follow the hand. they come and go slowly, so that no tone jumps
    const c = this.centre ??= path?.slice(2) ?? [0, 0], lag = 1 - Math.exp(-3 * dt);
    if (path) this.centre = c.map((v, i) => v + (path[2 + i] - v) * lag);
    const life = Math.min(1, (LIFE - this.quiet) / 5.6);
    this.close = Math.min(life, this.close + dt / 0.4);
    return { uSeen: life, uNear: [...this.centre, box, this.close], uPlot: FOG.plot };
  }

  clear() {
    const { gl, maps } = this;
    this.centre = null;
    this.close = 0;
    for (const { fb } of [...maps.flow, ...maps.press, ...maps.wisp]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    }
  }

  dispose() {
    const { gl } = this;
    for (const { tex, fb } of Object.values(this.maps).flat()) {
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fb);
    }
    for (const fb of Object.values(this.frames)) gl.deleteFramebuffer(fb);
    gl.deleteBuffer(this.back);
    if (this.asked) gl.deleteSync(this.asked);
  }
}
