import { CELL, FIR, canStrike, origin, rngOf } from "./scene-coast.js";
import { Targets } from "./scene-targets.js";
import { Discharge, LEADER } from "./scene-discharge.js";
import { pause } from "./scene-gl.js";
import { windAt } from "./scene-wind.js";

export { ARC_VERTICES } from "./scene-discharge.js";
export const CHIPS = 384;
const ramp = (t) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

export class Storm {
  constructor(seed, mesh, land, sea, reduced, mood, worker) {
    this.reduced = reduced;
    this.seed = seed;
    this.light = [...CELL, 0];
    this.impact = [0, 0, 0, -1];
    this.motion = [0, 0, 0, 0];
    this.traces = new Float32Array(8);
    this.kinds = new Float32Array([-1, -1]);
    this.strength = new Float32Array(2);
    this.events = [null, null];
    this.wind = windAt(40);
    this.controls(mood);
    this.lastTravel = this.wind[1];
    // the split firs stand until the storm is over: tree, seconds, how split, strength
    this.cuts = new Float32Array(16).fill(-1);
    this.stumps = [];
    this.mend = 1;
    this.smoke = [0, 0, 0, -1]; // the wound of one of them and its age
    this.arc = null;
    if (reduced) return;
    this.targets = new Targets(mesh, land, sea);
    this.targets.stumps = this.stumps;
    this.model = new Discharge();
    this.number = 0;
    this.previous = -1;
    this.requested = this.amount === 1;
    this.waitForCue = this.requested;
    this.due = 0;
    this.age = 99;
    this.hire(worker);
  }

  controls({ uFall, uSea }) {
    this.amount = uFall[3];
    this.gain = uSea[3];
    this.rain = Math.min(1, uFall[1] + this.amount);
    if (this.reduced || this.lastTravel == null) this.wind[0] = this.speed(40);
  }

  speed(t) { return windAt(t)[0] * this.gain; }

  // the reveal releases only the initial storm. later entries have their
  // own clock, independent of the last strike and of repeated slider events.
  request(on, remaining) {
    if (this.reduced) return;
    if (this.requested !== on) {
      this.waitForCue = false;
      this.requested = this.arriving = on;
    }
    // solve against the landing time, including on a slow frame where
    // the weather clock advances farther than the physics step.
    if (this.arriving) {
      this.due = remaining + 0.18;
      this.arriving = remaining > 0;
    }
  }

  uniforms() {
    return {
      uFlash: this.light, uImpact: this.impact, uWind: this.wind, uRain: this.rain,
      uMotion: this.motion, uTrace: this.traces, uKinds: this.kinds, uCuts: this.cuts, uStrength: this.strength, uSmoke: this.smoke,
    };
  }

  // the worker that built the coast still holds its surface. without one the
  // same solver runs here in small slices.
  hire(worker) {
    if (!worker) return;
    this.worker = worker;
    worker.onerror = worker.onmessageerror = (event) => {
      event.preventDefault();
      this.stopWorker();
    };
    worker.onmessage = ({ data }) => {
      if (worker !== this.worker || !this.waiting) return;
      this.waiting = false;
      if (data.failed) this.pending = null;
      else {
        this.pending.source = data.source;
        Object.assign(this.model, data);
      }
    };
  }

  stopWorker() {
    if (this.idle != null) cancelIdleCallback(this.idle);
    this.idle = null;
    this.worker?.terminate();
    this.worker = null;
    this.waiting = false;
  }

  prepare(cam, count, time, squall) {
    const rnd = rngOf(this.seed + "/charge/" + this.number + "/" + Math.random());
    const ahead = Math.max(0, this.due) + LEADER, t = time + ahead;
    const wind = this.speed(t), target = this.targets.choose(this.previous, cam, count, t, wind, squall + ahead, rnd);
    if (!target) return;
    const hit = this.targets.point(target, t, wind);
    const source = origin(target.kind, hit, rnd);
    this.pending = { target, source, power: this.number ? 0.46 + 0.42 * rnd() ** 1.4 : 1 };
    const seed = this.seed + "/growth/" + this.number + "/" + rnd();
    this.model.start(source, hit, rngOf(seed));
    if (this.worker && this.due > 0.8) {
      this.waiting = true;
      this.timeout = Math.min(1.12, this.due - 0.72);
      try {
        this.worker.postMessage({ source, hit, seed, eye: cam.eye });
      } catch {
        this.stopWorker();
      }
    }
  }

  advance(cam) {
    this.model.advance((x, y, z) => this.targets.clear(cam, x, y, z));
    if (this.model.failed) this.pending = null;
  }

  // when a page blocks workers, keep even the short slices out of the
  // render callback where the browser offers an idle queue.
  localSlice(cam) {
    if (this.idle != null) return;
    if (typeof requestIdleCallback !== "function") return this.advance(cam);
    this.idle = requestIdleCallback(() => {
      this.idle = null;
      if (this.pending && !this.model.ready) this.advance(cam);
    }, { timeout: 16 });
  }

  // pay the cold costs of growth and ribbon construction while the
  // driver links. keep the clock stopped until the first visible frame.
  async prime(cam, time) {
    if (!this.requested || !canStrike(cam)) return;
    for (let tries = 0; tries < 4 && !this.pending; tries++) {
      this.prepare(cam, this.targets.trees.count, time, 99);
      while (this.pending && !this.model.ready) {
        await pause();
        this.advance(cam);
      }
    }
  }

  start() {
    const { target, source } = this.pending;
    // latch the strength so editing the mood cannot add a pulse
    const power = this.pending.power * this.amount;
    this.light = [...source, 0];
    this.motion[3] = power;
    this.arc = this.model;
    this.target = target;
    this.previous = target.kind;
    this.pending = null;
    this.age = 0;
    this.due = 3.06 + Math.random() * 3.83;
    this.strength[this.number % 2] = power;
    this.events[this.number++ % 2] = { target, age: -LEADER };
    const tree = target.kind === FIR ? target.i / 4 : -1;
    if (tree >= 0 && !this.stumps.some(s => s.tree === tree)) this.stumps.push({ tree, age: -LEADER, power });
  }

  step(dt, squall, cam, count, time, ready) {
    const visible = canStrike(cam);
    const [gust, travel] = windAt(time), gain = this.gain;
    const speed = this.wind[0] = gust * gain;
    this.wind[1] += (travel - this.lastTravel) * gain;
    this.lastTravel = travel;
    const enabled = visible && this.requested;
    this.age += dt;
    if (enabled && !this.waitForCue) this.due = Math.max(0, this.due - dt);
    for (let i = 0; i < 2; i++) {
      const e = this.events[i];
      if (!e) continue;
      e.age += dt;
      if (e.age > 5.65) {
        this.events[i] = null;
        this.kinds[i] = -1;
        continue;
      }
      const point = this.targets.point(e.target, time, speed);
      this.traces.set(point, 4 * i);
      this.traces[4 * i + 3] = e.age;
      this.kinds[i] = e.age < 0 ? -1 : e.target.kind;
    }
    // in another weather they melt into the mist and come out of it whole
    this.mend = Math.min(1, Math.max(0, this.mend + (this.requested ? dt : -dt) / 3));
    if (!this.mend) this.stumps.length = 0;
    this.cuts.fill(-1);
    this.stumps.forEach((s, i) => this.cuts.set([s.tree, s.age += dt, this.mend, s.power], 4 * i));
    // one wound smokes at a time, to its end
    if (this.smoke[3] >= 0 && this.mend) this.smoke[3] += dt;
    if (this.smoke[3] > 15 || !this.mend) this.smoke[3] = -1;
    const fresh = this.stumps.at(-1);
    if (this.smoke[3] < 0 && fresh?.age > 0 && fresh.age < 1) {
      const { roots, forms } = this.targets.trees, k = 4 * fresh.tree, h = roots[k + 3];
      this.smoke = [roots[k] + 0.44 * forms[k + 2], roots[k + 1] + 0.44 * h, roots[k + 2] + 0.05 * h, fresh.age];
    }
    if (this.arc && this.age >= 1.02) {
      this.arc = null;
      this.impact[3] = -1;
      this.motion.fill(0);
    }
    if (!this.arc && enabled) {
      if (!this.pending) this.prepare(cam, count, time, squall);
      else if (!this.model.ready) {
        if (this.waiting && this.due < this.timeout) this.stopWorker();
        if (!this.waiting) this.localSlice(cam);
      } else if (!this.waitForCue && this.due <= 0.68) {
        const ahead = Math.max(0, this.due) + LEADER;
        if (!this.targets.safe(this.pending.target, cam, count, time + ahead, this.speed(time + ahead), squall + ahead))
          this.pending = null;
        else if (ready && this.due === 0 && this.age >= 1.1) this.start();
      }
    }
    // one envelope owns all flash energy. a reservation adds wind and
    // breaking water but cannot retrigger or stack a second light.
    const t = this.age - LEADER;
    this.light[3] = this.motion[3] * ramp(t / 0.135) * (1 - ramp((t - 0.135) / 0.72)) ** 1.65;
    if (this.arc) {
      const point = this.targets.point(this.target, time, speed);
      for (let i = 0; i < 3; i++) {
        this.impact[i] = point[i];
        this.motion[i] = point[i] - this.arc.goal[i];
      }
      this.impact[3] = this.age;
    }
  }

  // a quality change must not remove a split tree
  retain(count) {
    for (const { tree } of this.stumps) count = Math.max(count, 1 + tree);
    return count;
  }
}
