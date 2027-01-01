// the diorama behind a wishlist: a stormy coast under a high range, made of
// points. a reservation is answered by the weather.
import { BOX, Camera, CELL, heroHeight, MOVE, RIDGE, rngOf, sky } from "./scene-coast.js";
import { aim, lane } from "./scene-day.js";
import { Moods } from "./scene-moods.js";
import { stepWeather } from "./scene-weather.js";
import { Motes } from "./scene-motes.js";
import { Pace, REST } from "./scene-pace.js";
import { programs } from "./scene-gl.js";
import { Stir } from "./scene-scatter.js";
import { Gather, raise, release, STRIKE } from "./scene-gather.js";
import { hire } from "./scene-hire.js";

const PIXELS = 1440 * 900 * 4; // a big screen is drawn softer than a small one
// all that the sky asks of the land. the eddy turns in this light before the land is there
const DRAFT = { shore: { arch: { x: -0.09, z: 0.2, crown: 0.22 } } };
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// set({ light, day, weather, fog, wind, seconds, hand }) retimes only the supplied tracks.
// light is a name or a place from 0 to 1 on the circle of the day, and `day` the seconds of
// one whole round. a name without it stops the clock. reduced motion has no clock at all.
// omitting seconds keeps the fog slider immediate and gives the others 1.5 s.
// wind goes from 0 to 1, null leaves it to the weather. a storm blows as it likes.
// hand is what the pointer moves: "all" is the land and the fog, "fog" the fog only. it
// changes at once, and pieces that fly come home.
// release() turns the land back into dust, destroys the scene and resolves to what the
// next createScene() takes as `from`, so that one eddy lives through a change of coast.
// `crew` are the workers of this coast, if the page has already put them to work.
// `drawn` is called once, with the first frame. an `owner` may take the fog away, a guest cannot.
/** resolves to the scene when it is built, or to null when this browser cannot draw it */
export function createScene(canvas, options) {
  let scene;
  const built = new Promise(resolve => {
    scene = new Scene(canvas, options ?? {});
    scene.ready = resolve;
    scene.listen();
    scene.resize();
    raise(scene);
  }).catch(err => {
    console.warn("wishlist scene:", err);
    scene?.destroy();
    options?.crew?.dismiss();
    return null;
  });
  // both also work before the coast is there, the promise then gives null
  built.destroy = () => scene?.destroy();
  built.release = async () => scene?.release();
  return built;
}

class Scene {
  constructor(canvas, options) {
    const { seed, reduced } = options;
    const gl = canvas.getContext("webgl2", {
      alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: "high-performance",
      failIfMajorPerformanceCaveat: true,
    });
    // without a gpu a frame takes seconds, and firefox gives the context all the same
    const card = gl?.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl?.RENDERER;
    if (!gl || SOFTWARE.test(gl.getParameter(card))) throw new Error("no webgl2 on a gpu");
    const { drawn, failed, owner, hand = "all" } = options;
    Object.assign(this, { canvas, gl, seed, reduced: !!reduced, owner, hand, drawn, failed });
    const rnd = rngOf(`${seed}/air`);
    this.crew = options.crew ?? hire(options);
    this.small = this.crew.request.small;
    this.cam = new Camera();
    this.moods = new Moods(options);
    this.air = new Motes(this.small ? 110 : 260, rnd);
    this.time = 40; // the noise starts well inside its field
    this.pointer = { x: 0, y: 0, seen: false, moved: false };
    this.mouse = { x: innerWidth / 2, y: innerHeight / 2, vx: 0, vy: 0 };
    this.wind = { x: 0, z: 0, vx: 0, vz: 0, force: 0 };
    this.stir = new Stir(MOVE);
    this.pace = new Pace();
    this.dead = true; // until there is something to draw
    this.events = [];
    this.squall = 99; // seconds since the last reservation
    this.clear = 99;  // and since the last one that was undone
    if (this.reduced) return;
    this.gather = new Gather(seed, this.small);
    const { from } = options;
    if (!from) return;
    this.still = from.still;
    this.cam.tilt = from.tilt;
    Object.assign(this.gather, from.dust);
    for (const key of ["time", "mouse", "wind", "pointer", "pace"]) this[key] = from[key];
  }

  activate(paint) {
    this.paint = paint;
    this.dead = false;
    this.resize();
    if (!this.frame) this.tick(performance.now());
    this.ready({
      gust: on => this.gust(on), landing: () => this.landing(), set: changes => this.set(changes),
      destroy: () => this.destroy(), release: () => this.release(),
    });
  }

  release() { return this.leaving ??= release(this); }

  lost() {
    this.controller.abort();
    this.gather?.resume();
    cancelAnimationFrame(this.frame);
    this.frame = this.last = 0;
    this.dead = true;
    this.paint = null;
    this.doubt();
  }

  // the browser may give the context back, and to a hidden page only when it is seen again.
  // if it does not, the guest gets the still picture. only a page that is seen may wait: webkit
  // runs a late timer of a hidden one before it says that the page is back
  doubt() {
    clearTimeout(this.doubts);
    if (document.hidden) return;
    this.doubts = setTimeout(() => {
      if (this.gone || !this.gl.isContextLost()) return;
      this.destroy();
      this.failed?.();
    }, 5000);
  }

  listen() {
    const passive = { passive: true };
    this.events = [
      [window, "resize", () => { this.resize(); this.wake(); }],
      [window, "scroll", () => this.wake(), passive],
      [document, "visibilitychange", () => {
        if (document.hidden) this.gather?.resume();
        else this.settle();
        this.last = 0;
        if (this.gl.isContextLost()) this.doubt();
        this.wake();
      }],
      // without preventDefault the browser never gives the context back
      [this.canvas, "webglcontextlost", (e) => { e.preventDefault(); this.lost(); }],
      [this.canvas, "webglcontextrestored", () => raise(this)],
    ];
    if (!this.reduced) {
      this.events.push([window, "pointermove", (e) => {
        Object.assign(this.pointer, { x: e.clientX, y: e.clientY, moved: true });
      }, passive], ...this.stir.events);
    }
    for (const [on, name, fn, opt] of this.events) on.addEventListener(name, fn, opt);
  }

  resize() {
    // the box of the canvas and not the window's: a classic scrollbar takes 15px
    this.vw = this.canvas.clientWidth || innerWidth;
    this.vh = this.canvas.clientHeight || innerHeight;
    const q = this.rung = this.pace.rung;
    this.pace.wait = REST;
    this.dpr = Math.min(devicePixelRatio || 1, q.dpr, this.small ? 1.5 : 2, Math.max(1.25, Math.sqrt(PIXELS / (this.vw * this.vh))));
    const w = Math.round(this.vw * this.dpr), h = Math.round(this.vh * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h });
    this.paint?.size(w, h, Math.min(q.fog, Math.max(0.75, this.dpr / 2)) / this.dpr);
  }

  // the size of the targets cannot glide. it follows the pace when the page comes back, and
  // in the light of a stroke
  settle(hidden = true) {
    if (hidden) this.pace.jump();
    if (this.rung !== this.pace.rung) this.resize();
  }

  wake() {
    if (!this.frame && !this.dead && !document.hidden) this.frame = requestAnimationFrame((t) => this.tick(t));
  }

  tick(now) {
    this.frame = 0;
    if (this.dead || document.hidden) return;
    const scroll = Math.max(0, scrollY), away = scroll > heroHeight(this.vh) + 260;
    if (!this.reduced) this.wake();
    const real = this.last ? Math.max(0, now - this.last) / 1000 : 0;
    // behind the cards there is only slow air, and half the frames are enough for it
    if (away && !this.reduced && real > 0 && real < 0.03) return;
    this.last = now;
    const g = this.gather;
    g?.step(real, !!this.paint && !g.rehearsal?.queue.length);
    if (g?.done) {
      g.dispose(this.gl);
      this.gather = null;
    }
    // a frame that comes late must not make the dust jump, nor the light run ahead of the sea
    const dt = this.reduced ? 0 : g && real > 0.06 ? 1 / 60 : Math.min(real, 0.05);
    // an unusually early timed change waits at its first sample until
    // all weather programs have linked and had their first draw.
    const warm = this.linking || this.paint?.rehearsal;
    this.moods.step(warm ? 0 : dt, dt, this.storm?.wind[0]);
    this.step(dt, scroll, real, away || warm);
    if (this.gather?.flight < 0) this.gather.draw(this, scroll);
    else {
      this.render(scroll, !away, dt);
      if (this.deferred && !this.gather) this.later();
    }
    this.still?.remove();
    this.still = null;
    this.drawn?.();
    this.drawn = null;
  }

  // what neither the flight nor this weather needs is linked when the page is idle
  later() {
    const { signal } = this.controller;
    programs(this.gl, this.deferred, () => signal.throwIfAborted(), { background: true }).then(linked => {
      this.paint.learn(linked, this.owner);
    }).catch(error => {
      if (!signal.aborted) console.warn("wishlist scene:", error);
    }).finally(() => { if (!signal.aborted) this.linking = false; });
    this.deferred = null;
  }

  step(dt, scroll, real, busy) {
    this.time += dt;
    this.blow(dt);
    this.cam.update(this.vw, this.vh, scroll, this.time);
    const { value } = this.moods.light, place = this.sky = sky(this.cam, this.land ?? DRAFT, value);
    place.uLane = lane(this.cam.vp, value.moon ? place.uMoon : place.uBody);
    this.key = aim(value, place.uLane, BOX, RIDGE.plane);
    this.push = this.stir.step(dt, this.cam);
    if (this.gather?.flight < 0) return this.pace.probe(real);
    if (!this.reduced && !this.gather) {
      const cut = this.pace.step(real, busy || this.push || this.strike || this.moods.weather.remaining, this.rung === this.pace.rung);
      if (cut) this.settle(false);
    }
    this.squall += dt;
    this.clear += dt;
    this.trees = Math.floor(this.mesh.trees.count * this.pace.look.extra);
    this.mood = this.moods.frame(scroll, this.vw, this.key);
    const { weather } = this.moods;
    this.storm.request(!!weather.to.storm, weather.remaining);
    // the opening gives the first lightning its cue. until then none may strike
    if (this.gather?.strike) this.storm.waitForCue = false;
    const ready = !(this.gather?.flight < STRIKE) && this.paint.weather.ready(this.paint);
    this.strike = stepWeather(this.storm, this.mood, dt, this.squall, this.cam, this.trees, this.time, ready);
    if (this.storm.light[3] > 0.4) this.settle(false);
    this.trees = this.storm.retain(this.trees);
    const moving = Math.hypot(this.mouse.vx, this.mouse.vy) > 4 && this.pointer.seen;
    // two half steps keep the springs steady on a late frame
    for (let i = 0; i < 2; i++) {
      this.specks = this.air.step(dt / 2, this.time, this.vw, this.vh, scroll, moving ? this.mouse : null);
    }
  }

  /** the lagged eddy still parts the fog and moves the camera */
  blow(dt) {
    const { pointer: p, mouse: m, wind: w } = this;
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
    const lag = 1 - Math.exp(-5 * dt);
    w.x += (at[0] - w.x) * lag;
    w.z += (at[1] - w.z) * lag;
  }

  render(scroll, near, dt) {
    const { cam, vw, vh, dpr } = this, t = this.squall, c = this.clear;
    this.paint.draw({
      cam, vw, vh, dpr, scroll, near, dt,
      // without strength a push lifts nothing, and the fog still knows where the hand is
      push: this.push && this.hand === "fog" ? { ...this.push, strength: 0 } : this.push,
      trees: this.trees, storm: this.storm, ...this.pace.look,
      time: this.time, whole: this.reduced, air: this.wind, mouse: this.mouse, motes: this.specks,
      mood: this.mood, gather: this.gather?.frame(this, scroll, this.mood), sky: this.sky,
      squall: [
        smooth(0, 0.7, t) * (1 - smooth(2.1, 3.6, t)), t < 30 ? t : -1, // the sand dries that long
        smooth(0.1, 0.9, c) * (1 - smooth(1.7, 3.3, c)),
      ],
    });
  }

  set(changes) {
    if (this.gone) return;
    this.moods.set(changes);
    this.hand = changes.hand ?? this.hand;
    if (this.dead || document.hidden) return;
    if (!this.reduced) return this.wake();
    cancelAnimationFrame(this.frame);
    this.tick(performance.now());
  }

  gust(on) {
    if (this.reduced) return;
    if (on) this.squall = 0;
    else this.clear = 0;
    this.wake();
  }

  landing() {
    // the camera of this very moment: a scroll may not have had its frame yet
    this.cam.update(this.vw, this.vh, Math.max(0, scrollY), this.time);
    const { x, y } = this.cam.project(...CELL);
    return x < 0 || y < 0 || x > this.vw || y > this.vh ? null : { x, y };
  }

  destroy() {
    if (this.gone) return;
    this.gone = this.dead = true;
    this.controller?.abort();
    this.ready(null);
    this.crew.dismiss();
    this.gather?.dispose(this.gl);
    this.still?.remove();
    cancelAnimationFrame(this.frame);
    for (const [on, name, fn, opt] of this.events) on.removeEventListener(name, fn, opt);
    this.storm?.stopWorker();
    this.paint?.dispose();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
