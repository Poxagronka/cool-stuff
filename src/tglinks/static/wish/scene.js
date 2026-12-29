// the diorama behind a wishlist: a stormy coast under a high range, made of
// points. a reservation is answered by the weather.
import { buildLand, rngOf } from "./scene-land.js";
import { buildMesh } from "./scene-mesh.js";
import { Camera, heroHeight } from "./scene-camera.js";
import { Motes } from "./scene-motes.js";
import { Painter } from "./scene-draw.js";
import { WAKES } from "./scene-glsl.js";

// a slow machine walks down this ladder: share of the points, fog steps, fog
// resolution, and the most device pixels per css pixel.
const LADDER = [
  { share: 1, steps: 18, fog: 0.5, dpr: 2 },
  { share: 0.85, steps: 14, fog: 0.4, dpr: 1.5 },
  { share: 0.65, steps: 11, fog: 0.34, dpr: 1.25 },
  { share: 0.5, steps: 8, fog: 0.3, dpr: 1 },
];
const SLOW = 1 / 42; // seconds a frame may take before the scene gives something up
const FALL = 1.9;    // seconds the land takes to rise
const CELL = [0.05, 0.88, -0.5]; // the cloud the voxels of a card fly to

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const pulse = (at, wide, x) => Math.exp(-(((x - at) / wide) ** 2));

export function createScene(canvas, options) {
  try {
    return new Scene(canvas, options).api();
  } catch (err) {
    console.warn("wishlist scene:", err);
    return null;
  }
}

class Scene {
  constructor(canvas, { seed, reduced }) {
    const gl = canvas.getContext("webgl2", {
      alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: "high-performance",
    });
    if (!gl) throw new Error("no webgl2");
    Object.assign(this, { canvas, gl, reduced: !!reduced });
    const rnd = rngOf(`${seed}/air`);
    this.small = Math.min(innerWidth, innerHeight) < 700;
    this.cam = new Camera();
    this.air = new Motes(this.small ? 110 : 260, rnd);
    const land = buildLand(seed, this.small ? 0.0085 : 0.0055);
    const budget = this.small ? { land: 26000, sea: 13000, side: 2500 } : { land: 60000, sea: 36000, side: 6000 };
    this.paint = new Painter(gl, land, buildMesh(land, budget, !this.small), this.air.count);
    this.level = 0;
    this.time = 40; // the noise starts well inside its field
    this.born = 0;
    this.grow = this.reduced ? 1 : 0;
    this.pointer = { x: 0, y: 0, seen: false, moved: false };
    this.mouse = { x: innerWidth / 2, y: innerHeight / 2, vx: 0, vy: 0 };
    this.wind = { x: 0, z: 0, vx: 0, vz: 0, force: 0 };
    this.wakes = [];
    this.pace = { frames: 0, sum: 0, before: 0 };
    this.squall = 99; // seconds since the last reservation
    this.clear = 99;  // and since the last one that was undone
    this.listen();
    this.resize();
    this.wake();
  }

  listen() {
    const passive = { passive: true };
    this.events = [
      [window, "resize", () => { this.resize(); this.wake(); }],
      [window, "scroll", () => this.wake(), passive],
      [document, "visibilitychange", () => { this.last = 0; this.wake(); }],
      [this.canvas, "webglcontextlost", () => { this.dead = true; }],
    ];
    if (!this.reduced) {
      this.events.push([window, "pointermove", (e) => {
        Object.assign(this.pointer, { x: e.clientX, y: e.clientY, moved: true });
      }, passive]);
    }
    for (const [on, name, fn, opt] of this.events) on.addEventListener(name, fn, opt);
  }

  resize() {
    // the box of the canvas and not the window's: a classic scrollbar takes 15px
    this.vw = this.canvas.clientWidth || innerWidth;
    this.vh = this.canvas.clientHeight || innerHeight;
    const q = LADDER[this.level];
    this.dpr = Math.min(devicePixelRatio || 1, q.dpr, this.small ? 1.5 : 2);
    const w = Math.round(this.vw * this.dpr), h = Math.round(this.vh * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h });
    this.paint.size(w, h, Math.min(1, q.fog * (this.dpr < 1.5 ? 1.5 : 1)));
  }

  wake() {
    if (!this.frame && !this.dead && !document.hidden) this.frame = requestAnimationFrame((t) => this.tick(t));
  }

  tick(now) {
    this.frame = 0;
    if (this.dead || document.hidden) return;
    const scroll = Math.max(0, scrollY), away = scroll > heroHeight(this.vh) + 260;
    if (!this.reduced) this.wake();
    const real = this.last ? (now - this.last) / 1000 : 0;
    // behind the cards there is only slow air, and half the frames are enough for it
    if (away && real > 0 && real < 0.03) return;
    this.last = now;
    if (!away) this.measure(real);
    this.step(this.reduced ? 0 : Math.min(real, 0.05), scroll);
    this.render(scroll, !away);
  }

  /** steps the ladder down when frames are late, and back up if it did not help */
  measure(real) {
    const p = this.pace;
    if (this.settled || real <= 0 || real > 0.25 || this.born < FALL) return;
    p.sum += real;
    if (++p.frames < 50) return;
    const mean = p.sum / p.frames;
    Object.assign(p, { frames: 0, sum: 0 });
    if (p.before && mean > p.before * 0.92) {
      // not our weight: a throttled tab or a 30 hz screen
      this.settled = true;
      this.level--;
      this.resize();
    } else if (mean > SLOW && this.level < LADDER.length - 1) {
      // the first slow window may be half made of fast frames, the second is not
      p.before = p.slow ? mean : 0;
      if (p.slow) { this.level++; this.resize(); }
      p.slow = !p.slow;
    } else Object.assign(p, { before: 0, slow: false });
  }

  step(dt, scroll) {
    this.time += dt;
    this.born += dt;
    if (!this.reduced) this.grow = Math.min(1, this.born / FALL);
    this.blow(dt);
    this.cam.update(this.vw, this.vh, scroll, this.time);
    this.squall += dt;
    this.clear += dt;
    const moving = Math.hypot(this.mouse.vx, this.mouse.vy) > 4 && this.pointer.seen;
    // two half steps keep the springs steady on a late frame
    for (let i = 0; i < 2; i++) {
      this.specks = this.air.step(dt / 2, this.time, this.vw, this.vh, scroll, moving ? this.mouse : null);
    }
  }

  /** the pointer drags a lagged eddy behind it and leaves wakes on the water */
  blow(dt) {
    const { pointer: p, mouse: m, wind: w } = this;
    for (const k of this.wakes) k.t += dt;
    this.wakes = this.wakes.filter((k) => k.t < 2.2);
    if (!dt) return;
    if (p.moved && !p.seen) Object.assign(m, { x: p.x, y: p.y });
    if (p.moved) p.seen = true;
    if (!p.seen) return;
    const ease = 1 - Math.exp(-14 * dt), px = m.x, py = m.y;
    m.x += (p.x - m.x) * ease;
    m.y += (p.y - m.y) * ease;
    m.vx = (m.x - px) / dt;
    m.vy = (m.y - py) / dt;
    const tilt = this.cam.tilt, slow = 1 - Math.exp(-2.2 * dt);
    tilt[0] += ((p.x / this.vw) * 2 - 1 - tilt[0]) * slow;
    tilt[1] += (Math.min(1, p.y / this.vh) * 2 - 1 - tilt[1]) * slow;
    const speed = Math.hypot(m.vx, m.vy);
    w.force += (Math.min(1, speed / 420) - w.force) * (1 - Math.exp(-(speed > 60 ? 7 : 1.3) * dt));
    const at = this.cam.vp && p.y < this.cam.bottom && this.cam.ground(m.x, m.y);
    if (!at) return;
    const last = this.wakes[this.wakes.length - 1];
    const gap = last ? Math.hypot(at[0] - last.x, at[1] - last.z) : 1;
    if (speed > 50 && gap > 0.085) {
      const dx = last && last.t < 0.4 ? (at[0] - last.x) / gap : 0, dz = last && last.t < 0.4 ? (at[1] - last.z) / gap : 0;
      this.wakes.push({ x: at[0], z: at[1], t: 0, force: Math.min(1, speed / 700), dx: dx * 0.6, dz: dz * 0.6 });
      if (this.wakes.length > WAKES) this.wakes.shift();
    }
    const lag = 1 - Math.exp(-5 * dt);
    w.x += (at[0] - w.x) * lag;
    w.z += (at[1] - w.z) * lag;
  }

  render(scroll, near) {
    const { cam, vw, vh, dpr } = this, q = LADDER[this.level], t = this.squall, c = this.clear;
    const wakes = new Float32Array(WAKES * 4), wakeDirs = new Float32Array(WAKES * 2);
    this.wakes.forEach((k, i) => { wakes.set([k.x, k.z, k.t, k.force], i * 4); wakeDirs.set([k.dx, k.dz], i * 2); });
    this.paint.draw({
      cam, vw, vh, dpr, scroll, near, wakes, wakeDirs, cell: CELL,
      time: this.time, grow: this.grow, share: q.share, steps: q.steps, air: this.wind, mouse: this.mouse, motes: this.specks,
      bank: 0.1 + 0.08 * Math.min(1, scroll / 500),
      squall: [
        smooth(0, 0.7, t) * (1 - smooth(2.1, 3.6, t)), t < 3.6 ? t : -1,
        0.9 * pulse(1.5, 0.09, t) + 0.6 * pulse(1.78, 0.2, t), smooth(0.1, 0.9, c) * (1 - smooth(1.7, 3.3, c)),
      ],
    });
  }

  api() {
    const self = this;
    return {
      gust(on) {
        if (self.reduced) return;
        if (on) self.squall = 0;
        else self.clear = 0;
        self.wake();
      },
      landing() {
        // the camera of this very moment: a scroll may not have had its frame yet
        self.cam.update(self.vw, self.vh, Math.max(0, scrollY), self.time);
        const { x, y } = self.cam.project(...CELL);
        return x < 0 || y < 0 || x > self.vw || y > self.vh ? null : { x, y };
      },
      destroy() {
        if (self.gone) return;
        self.gone = self.dead = true;
        cancelAnimationFrame(self.frame);
        for (const [on, name, fn, opt] of self.events) on.removeEventListener(name, fn, opt);
        self.paint.dispose();
        self.gl.getExtension("WEBGL_lose_context")?.loseContext();
      },
    };
  }
}
