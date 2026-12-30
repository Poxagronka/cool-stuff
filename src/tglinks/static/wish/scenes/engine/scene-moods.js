import { SHAPE } from "./scene-coast.js";

// daylight runs from -1 at first light through noon to 1 at sunset.
function rows(columns, data) {
  const keys = columns.split(" ");
  return Object.fromEntries(Object.entries(data).map(([name, values]) =>
    [name, Object.fromEntries(keys.map((key, i) => [key, values[i]]))]));
}

const LIGHT = rows("x y z power sky horizon rim high low moon stars path cover hour dark", {
  dawn:     [ 0.19, 0.16, -0.97, 0.39, 0.31, 0.81, 0.73, 0, 0, 0, 0,    0.14, 0.33, -1, 0],
  day:      [-0.29, 0.93, -0.23, 1.12, 0.38, 0.25, 0.11, 1, 0, 0, 0,    0.28, 0.02,  0, 0],
  overcast: [-0.79, 0.58,  0.21, 1.05, 0.26, 0.06, 0.12, 0, 0, 0, 0,    0.09, 0.91,  0.53, 0],
  sunset:   [-0.57, 0.448, -0.69, 1.08, 0.19, 0.56, 0.42, 0, 1, 0, 0,    1.05, 0.36,  1, 0],
  night:    [-0.48, 0.40, -0.78, 0.16, 0.05, 0.06, 0.37, 0, 0, 0, 1,    0,    0.08,  0, 1],
  moon:     [-0.31, 0.74, -0.596, 0.44, 0.06, 0.04, 0.37, 0, 0, 1, 0.22, 1,    0.24,  0, 1],
});

// swell is the height of the sea against that of a storm. nothing blows harder than a storm
const WEATHER = rows("cover speed tear lowCloud dim wind swell wash spray wet rain flakes storm", {
  calm:  [0.09, 0.24, 0,    0,    1,    0,    0.18, 0.21, 0,    0,    0, 0, 0],
  windy: [0.44, 2.45, 1,    0.12, 0.91, 1,    0.7,  1,    1,    0.13, 0, 0, 0],
  rain:  [0.84, 0.91, 0.32, 1,    0.62, 0.22, 0.24, 0.31, 0,    1,    0.58, 0, 0],
  storm: [0.74, 2.7,  1,    0.48, 0.79, 1.12, 1,    1,    1,    0.47, 0, 0, 1],
  snow:  [0.68, 0.43, 0.08, 0.74, 0.73, 0.08, 0.2,  0.22, 0,    0,    0, 1, 0],
});

for (const row of Object.values(WEATHER)) row.snow = row.flakes;

const direction = ({ x, y, z }) => [x, y, z].map(v => v / Math.hypot(x, y, z));
// retain the original sampling density and grain of the seeded mesh
export const RELIEF = direction(LIGHT.moon);
export const PARTICLES = { spray: 9000, mist: 260, rain: 6010, lightRain: 2850, splash: 600, lightSplash: 287, snow: 1900 };
const SECONDS = 1.5;
const BLOWN = ["speed", "tear", "wind", "swell", "wash", "spray"];

const ease = t => t * t * (3 - 2 * t);
const ramp = t => ease(Math.min(1, Math.max(0, t)));
const NORMAL_FOG = 40;
const level = fog => Number.isFinite(fog) ? Math.min(100, Math.max(0, fog)) : NORMAL_FOG;

class Track {
  constructor(name, table, fallback) {
    this.table = table;
    this.fallback = table?.[fallback];
    this.set(name, 0);
  }

  set(name, seconds) {
    const next = !this.table ? name
      : typeof name === "string" && Object.hasOwn(this.table, name) ? this.table[name] : this.fallback;
    if (seconds && (this.to === next || (!this.table && Object.keys(next).every(key => this.to[key] === next[key])))) return;
    this.from = this.value;
    this.to = next;
    this.duration = seconds;
    this.elapsed = 0;
    if (!seconds) {
      this.velocity = {};
      this.value = next;
      return;
    }
    this.slope = this.velocity;
    // let the old velocity coast to rest over a short handle. shorten
    // the whole handle if it would carry a channel outside its range.
    this.handle = Math.min(0.19, seconds / 3);
    for (const key in this.slope) {
      const v = this.slope[key];
      if (!v) continue;
      const range = this.table ? Object.values(this.table).map(row => row[key]) : [0, key === "fog" ? 100 : 1];
      const bound = v > 0 ? Math.max(...range) : Math.min(...range);
      this.handle = Math.min(this.handle, (bound - this.from[key]) / v);
    }
    this.value = { ...this.from };
    this.velocity = { ...this.slope };
  }

  get remaining() { return Math.max(0, this.duration - this.elapsed); }

  step(dt) {
    if (this.value === this.to) return;
    this.elapsed += dt;
    if (this.elapsed >= this.duration) {
      this.velocity = {};
      this.value = this.to;
      return;
    }
    const t = this.elapsed / this.duration, k = ease(t), speed = 6 * t * (1 - t) / this.duration;
    const h = this.handle, coast = h > 0 ? Math.max(0, 1 - this.elapsed / (2 * h)) : 0;
    for (const key in this.to) {
      const v = this.slope[key] || 0;
      const start = this.from[key] + v * h * (1 - coast * coast);
      // flakes precede the cover. the last water lingers after rain.
      const lag = key === "snow" || (key === "wet" && this.from.wet > this.to.wet);
      const mix = lag ? k * k : k, delta = this.to[key] - start;
      this.value[key] = start + delta * mix;
      this.velocity[key] = (1 - mix) * v * coast + delta * speed * (lag ? 2 * k : 1);
    }
  }
}

export class Moods {
  constructor({ light, weather, fog, wind, reduced }) {
    this.light = new Track(light, LIGHT, "overcast");
    this.weather = new Track(weather, WEATHER, "storm");
    this.mist = new Track({ fog: level(fog) });
    this.gale = new Track(this.blowing(wind));
    this.still = reduced;
    this.flow = 40;
  }

  get fog() { return this.mist.value.fog; }

  // a wind of its own, from calm 0 to windy 1. null gives it back to the weather
  blowing(wind) {
    return Number.isFinite(wind) ? { own: 1, force: Math.min(1, Math.max(0, wind)) }
      : { own: 0, force: this.gale?.to.force ?? 0 };
  }

  // the weather with that wind in it. a storm keeps its own
  get air() {
    const w = this.weather.value, { own, force } = this.gale.value, share = own * (1 - w.storm);
    if (!share) return w;
    const air = { ...w }, { calm, windy } = WEATHER;
    for (const key of BLOWN) air[key] += (calm[key] + (windy[key] - calm[key]) * force - w[key]) * share;
    return air;
  }

  set(changes) {
    if (!changes) return;
    const timed = Number.isFinite(changes.seconds) && changes.seconds >= 0;
    const seconds = this.still ? 0 : timed ? changes.seconds : SECONDS;
    // a slider may send the other two controls unchanged on every input
    for (const key of ["light", "weather"]) {
      if (Object.hasOwn(changes, key)) this[key].set(changes[key], seconds);
    }
    if (Object.hasOwn(changes, "fog")) this.mist.set({ fog: level(changes.fog) }, timed ? seconds : 0);
    if (Object.hasOwn(changes, "wind")) {
      const next = this.blowing(changes.wind);
      // nobody has seen the old force while the weather had the wind
      if (!this.gale.value.own) this.gale.value = { own: 0, force: next.force };
      this.gale.set(next, seconds);
    }
  }

  step(real, dt, gust) {
    this.light.step(real);
    this.weather.step(real);
    this.mist.step(real);
    this.gale.step(real);
    // integrating speed keeps the clouds in place when the wind changes
    const { speed, storm, wind } = this.air, mean = 0.92 * wind;
    this.flow += dt * speed * (1 + 0.64 * storm * ((gust ?? mean) - mean));
  }

  frame(scroll, width = 760) {
    const l = this.light.value, w = this.air, f = this.fog;
    // a coast that is only a silhouette may ask for a paler sky in a night without a moon
    const pale = 1 + ((SHAPE.night ?? 1) - 1) * ramp(2 * l.dark - 1) * (1 - l.moon);
    const power = l.power * w.dim * pale, direct = w.dim * (1 - 0.67 * w.lowCloud);
    // keep the diffuse sky through twilight. only one source can cast
    // a shadow or leave a path on the sea at a time.
    const sun = ramp(1 - 2 * l.dark), night = ramp(2 * l.dark - 1);
    const moon = ramp(2 * l.moon - 1);
    const path = (l.path - l.moon) * sun + moon;
    const cover = l.cover + (1 - l.cover) * w.cover;
    const flood = Math.max(0, (f - NORMAL_FOG) / (100 - NORMAL_FOG));
    const depth = f / NORMAL_FOG, bank = Math.min(1, depth);
    const phone = Math.min(1, Math.max(0, (760 - width) / 320));
    const lift = phone * Math.max(0, l.stars - LIGHT.moon.stars) * 0.32;
    return {
      uLift: lift,
      uExposure: power,
      uKey: [...direction(l), power * (sun + night)],
      uSky: [l.sky * w.dim * pale, l.horizon * w.dim * pale, l.stars, moon],
      uLight: [l.high * direct * sun, l.low * direct * sun, path * direct, (l.rim + lift) * w.dim],
      uCloud: [cover, this.flow, w.tear, w.lowCloud],
      uSea: [w.swell, w.wash, w.spray, w.wind],
      uFlakes: w.flakes,
      uFall: [w.wet, w.rain, w.snow, w.storm],
      uLayer: [depth, flood, bank],
      uCold: 1 + 0.34 * Math.max(0, -l.hour) + 0.4 * w.rain - (0.78 - 0.334 * w.storm) * w.wind,
      uAmount: (0.096 + 0.078 * Math.min(1, scroll / 500)) * power * bank,
    };
  }
}

// shared by the land, sky and sea. the linker removes unused rows.
export const MOOD = `
uniform float uLift;  // night detail on small screens
uniform float uExposure; // diffuse sky
uniform vec4 uKey;    // direction, key strength
uniform vec4 uSky;    // sky, horizon, stars, moon
uniform vec4 uLight;  // overhead, raking, reflection, rim
uniform vec4 uCloud;  // cover, clock, shear, ceiling drop
uniform vec4 uSea;    // height against a storm, reach, spray, wind
uniform vec4 uFall;   // wetness, rain, snow, thunder
uniform vec3 uLayer;  // optical depth, flood, underbank
`;
