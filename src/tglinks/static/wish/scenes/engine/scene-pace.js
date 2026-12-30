// how much of the scene this machine can carry. the rung is decided by the time between
// frames alone, and what is drawn glides to it, so that nobody sees the change.

// share of the points and of the rest, fog steps over the valley and under it, fog pixels
// and the most device pixels per css pixel. the last two cannot glide: see Scene.settle
const LADDER = [
  { share: 1, extra: 1, valley: 13, bank: 5, fog: 0.9, dpr: 2 },
  { share: 0.95, extra: 0.65, valley: 11, bank: 4, fog: 0.74, dpr: 2 },
  { share: 0.68, extra: 0.46, valley: 9, bank: 3, fog: 0.58, dpr: 2 },
  { share: 0.46, extra: 0.32, valley: 7, bank: 3, fog: 0.48, dpr: 2 },
  { share: 0.34, extra: 0.24, valley: 6, bank: 2, fog: 0.43, dpr: 1.5 },
  { share: 0.2, extra: 0.16, valley: 4, bank: 2, fog: 0.38, dpr: 1.25 },
];
const LAST = LADDER.length - 1;
const SLOW = 1 / 50; // seconds a frame may take before the scene gives something up
const HOLD = 4;      // that many slow seconds in a row are no accident
const CALM = 180;    // good seconds before a try upwards: every weather has had its turn
const GLIDE = 6;     // seconds from one rung to the next
export const REST = 0.5; // after a change of size or a busy time the first frames are late

export class Pace {
  level = 0;   // the rung that was decided
  shown = 0;   // the one that is drawn, with everything in between
  fast = 1;    // the shortest frame of this visit. a mac that saves power has no other
  wait = REST;
  frames = 0;
  sum = 0;
  slow = 0;
  calm = 0;

  /** the rung for all that can only jump */
  get rung() { return LADDER[this.level]; }

  /** and for the rest */
  get look() {
    const i = Math.floor(this.shown), a = LADDER[i], b = LADDER[Math.min(i + 1, LAST)];
    const at = key => a[key] + (b[key] - a[key]) * (this.shown - i);
    return { share: at("share"), extra: at("extra"), steps: [at("valley"), at("bank")] };
  }

  mean(real, full) {
    this.sum += Math.min(real, 0.25);
    this.frames++;
    if (!full()) return 0;
    const mean = this.sum / this.frames;
    this.sum = this.frames = 0;
    this.fast = Math.min(this.fast, mean);
    return mean;
  }

  /** the opening eddy costs next to nothing: its best frames show what the screen can do */
  probe(real) { if (real) this.mean(real, () => this.frames === 5); }

  /**
   * `busy` frames say nothing about the steady cost of the scene. `sized`: the targets have
   * the size of the rung. true when they must get it now, seen or not
   */
  step(real, busy, sized = true) {
    const gap = this.level - this.shown, move = this.speed * Math.min(real, 0.05);
    if (gap) this.shown = Math.abs(gap) <= move ? this.level : this.shown + Math.sign(gap) * move;
    if (gap || busy) this.wait = REST;
    else this.wait -= real;
    if (this.wait > 0 || !real) return;
    const mean = this.mean(real, () => this.sum >= 1);
    if (!mean) return;
    if (mean < Math.max(SLOW, this.fast * 1.2)) {
      this.slow = 0;
      this.first = null;
      if (++this.calm < CALM) return;
      this.tried = false; // the last climb has lasted
      if (!this.level || this.failed) return;
      this.tried = true;
      return this.go(this.level - 1);
    }
    if (++this.slow < HOLD) return;
    this.slow = 0;
    this.failed ||= this.tried; // one climb that did not last is enough for a visit
    this.first ??= { mean, level: this.level };
    if (this.level < LAST) this.go(Math.min(LAST, this.level + (mean > 2 * SLOW ? 2 : 1)));
    else if (!sized) return true;
    else if (mean > this.first.mean * 0.92) {
      // nothing helped, so it is the screen that is slow
      this.fast = mean;
      this.go(this.first.level);
    }
  }

  go(level) {
    this.speed = Math.abs(level - this.shown) / GLIDE;
    this.level = level;
    this.slow = this.calm = 0;
  }

  /** nobody is looking: be there at once */
  jump() { this.shown = this.level; }
}
