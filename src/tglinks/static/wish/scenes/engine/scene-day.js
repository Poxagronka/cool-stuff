// the light goes round a circle: dawn 0, day 1/6, overcast 2/6, sunset 3/6, moon 4/6,
// night 5/6. sun, moon and stars never light the coast at once: the key is out while it
// passes from one to the other.
export const HOURS = ["dawn", "day", "overcast", "sunset", "moon", "night"];

// dusk and the hour before dawn are no choices, they only bend the way between them.
// `pale` is the share of a night without a moon, `cold` that of the vapour of the morning
const AT = [0, 1 / 6, 2 / 6, 3 / 6, 0.572, 4 / 6, 5 / 6, 0.94];
const LIGHT = {
  //         dawn  day   cloud sunset dusk  moon  night before
  power:   [0.39, 1.12, 1.05, 1.08, 0.40, 0.44, 0.16, 0.20],
  sky:     [0.31, 0.38, 0.26, 0.19, 0.12, 0.06, 0.05, 0.11],
  horizon: [0.60, 0.25, 0.06, 0.56, 0.34, 0.04, 0.06, 0.40],
  rim:     [0.73, 0.11, 0.12, 0.42, 0.40, 0.37, 0.37, 0.50],
  high:    [0,    1,    0,    0,    0,    0,    0,    0],
  low:     [0.80, 0,    0,    1,    0.90, 0,    0,    0.50],
  path:    [0.52, 0.28, 0.09, 1.05, 0.90, 0,    0,    0.40],
  stars:   [0,    0,    0,    0,    0.06, 0.22, 1,    0.45],
  cover:   [0.33, 0.02, 0.91, 0.36, 0.30, 0.24, 0.08, 0.20],
  cold:    [1,    0,    0,    0,    0,    0,    0,    0.60],
  pale:    [0,    0,    0,    0,    0,    0,    1,    0.75],
};
const RISE = -0.055, SET = 0.565, MOON = [0.685, 0.103], STARS = [0.795, 0.938];
const SECONDS = 1.5;
export const FIRST = 4 * RISE - 1; // the hour of the sunrise

const ease = (t) => t * t * (3 - 2 * t);
const ramp = (t) => ease(Math.min(1, Math.max(0, t)));
const turn = (p) => p - Math.floor(p);

// a smooth closed curve through the points. it is flat at each summit, so nothing overshoots
function curve(v) {
  const n = v.length, step = AT.map((a, i) => turn(AT[(i + 1) % n] - a));
  const rise = v.map((a, i) => (v[(i + 1) % n] - a) / step[i]);
  const slope = v.map((_, i) => {
    const j = (i + n - 1) % n, a = rise[j], b = rise[i], u = 2 * step[i] + step[j], w = step[i] + 2 * step[j];
    return a * b > 0 ? (u + w) / (u / a + w / b) : 0;
  });
  return (p) => {
    let i = n - 1;
    while (i && AT[i] > p) i--;
    const h = step[i], t = (p - AT[i]) / h, k = ease(t), s = 1 - t, j = (i + 1) % n;
    return v[i] * (1 - k) + v[j] * k + h * t * s * (s * slope[i] - t * slope[j]);
  };
}
const CURVES = Object.entries(LIGHT).map(([key, v]) => [key, curve(v)]);

// a direction out of degrees: to the left of straight ahead, and above the horizon.
// a source on the horizon still shines a little downwards
function towards(left, up) {
  const a = left * Math.PI / 180, b = up * Math.PI / 180, y = (Math.sin(b) + Math.hypot(Math.sin(b), 0.12)) / 2;
  const flat = Math.sqrt(1 - y * y);
  return [-Math.sin(a) * flat, y, -Math.cos(a) * flat];
}
const STARLIGHT = [-0.48, 0.40, -0.78].map((v, _, all) => v / Math.hypot(...all));

/** all of the light at a place of the circle */
export function lightAt(place) {
  const p = turn(place), day = p >= 1 + RISE ? p - 1 : p, l = Object.fromEntries(CURVES.map(([key, at]) => [key, at(p)]));
  // the hours of both arcs: -1 and 1 are the dawn and the sunset, and the rise and the set of the moon
  l.hour = 4 * Math.min(SET, Math.max(RISE, day)) - 1;
  l.lunar = Math.min(1, Math.max(-1, (p - MOON[0]) / MOON[1]));
  l.dusk = p > SET && p < 1 + RISE ? ease((p - SET) / (1 + RISE - SET)) : 0;
  l.sun = ramp((day - RISE) / 0.05) * ramp((SET - day) / 0.062);
  l.moon = ramp((1 - Math.abs(l.lunar)) / 0.5);
  // a disc keeps its light longer than the key it gives: the land hides it before it goes out
  l.shine = ramp(2.5 * l.sun);
  l.full = ramp(2.5 * l.moon);
  l.starlight = ramp((p - STARS[0]) / 0.036) * ramp((STARS[1] - p) / 0.05);
  // under the lid of the overcast hour no disc shows, and a light low from the side draws the rock
  const h = l.hour, u = l.lunar, lid = Math.max(0, 1 - (1.5 * h - 0.5) ** 2) ** 2;
  l.key = l.sun ? towards(21 + 19 * h + 41 * (1 - h * h) + 34 * lid, 70.8 + 8.8 * h - 53 * h * h + 26 * (h ** 3 - h) - 22 * lid)
    : l.moon ? towards(32 + 25 * u, 50 - 38 * u * u) : STARLIGHT;
  l.strength = l.sun + l.moon + l.starlight;
  return l;
}

/** the water under a disc: `[a, b]` of the line x = a + b z that the eye sees straight below it */
export function lane(vp, [x]) {
  const n = 2 * x - 1, [a, b, c] = [0, 8, 12].map((i) => vp[i] - n * vp[i + 3]);
  return [-c / a, -b / a];
}

/** a name or a place on the circle, and the clock that carries it on */
export class Daylight {
  constructor({ light, day }, still) {
    Object.assign(this, { still, asked: light, day: day > 0 ? day : 0, left: 0, pace: 0 });
    this.place = this.goal = this.find(light);
    this.value = lightAt(this.place);
  }

  find(light) {
    if (Number.isFinite(light)) return turn(light);
    const i = HOURS.indexOf(light);
    return (i < 0 ? HOURS.indexOf("overcast") : i) / HOURS.length;
  }

  get rate() { return this.day && !this.still ? 1 / this.day : 0; }

  // `day` is the seconds of the whole circle, 0 stops it, and so does a name without `day`.
  // what was already asked for changes nothing. the way leads over the nearer side of the circle
  set(changes, seconds = SECONDS) {
    const { light } = changes, day = changes.day > 0 ? changes.day : 0, before = this.rate;
    const moved = "light" in changes && light !== this.asked;
    const clock = "day" in changes ? day : moved && !Number.isFinite(light) ? 0 : this.day;
    if (!moved && clock === this.day) return;
    this.day = clock;
    if (moved) {
      this.asked = light;
      this.goal = this.find(light);
    } else this.goal = this.place;
    let away = turn(this.place - this.goal);
    if (away >= 0.5) away -= 1;
    this.from = { away: seconds ? away : 0, pace: seconds ? (this.pace || before) - this.rate : 0, seconds };
    this.left = seconds;
    if (seconds) return;
    this.pace = this.rate;
    this.value = lightAt(this.place = this.goal);
  }

  step(dt) {
    if (!dt || (!this.left && !this.rate)) return;
    this.goal += dt * this.rate;
    this.left = Math.max(0, this.left - dt);
    let away = 0, pace = 0;
    if (this.left) {
      // the goal walks on, the distance to it shrinks to nothing from the speed it has now
      const { away: d, pace: v, seconds: T } = this.from, t = 1 - this.left / T, s = 1 - t;
      away = d * (1 - ease(t)) + v * T * t * s * s;
      pace = -6 * d * t * s / T + v * s * (1 - 3 * t);
    }
    this.pace = this.rate + pace;
    this.place = turn(this.goal + away);
    this.value = lightAt(this.place);
  }
}
