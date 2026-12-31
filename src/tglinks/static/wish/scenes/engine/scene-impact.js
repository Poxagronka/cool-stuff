import { ARCH, FIR, MOVE, PEAK, SAND, SEA, rngOf } from "./scene-coast.js";
import { LEADER } from "./scene-discharge.js";
import { TRUNK } from "./scene-wind.js";

export const CHIPS = 448;
export const STEAM = 8, FUME = 9, GRIT = 10, CLOD = 11;
// how long each kind of strike smokes. the traces in the shaders end with it.
export const HAZE = { [FIR]: 25, [PEAK]: 9.5, [ARCH]: 9, [SEA]: 5.5, [SAND]: 8 };
const SETTLE = 19;
const RUNOUT = 0.34;
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// one row per quad. keep the main column and the two lips of the split on every rung.
export class Sprites {
  data = new Float32Array(CHIPS * 12);
  count = 0;

  share(i, count) {
    return Math.min(1, Math.max(0, (this.extra * count - i) / (0.06 * count) + 1));
  }

  // 0 a solid chip, 1 the glow of the contact, 2 round smoke, 3 a flame,
  // 4 the halo of a fire, 5 a low bank of snow or spray, 6 a spark along its flight,
  // 7 a hot seam in the wood. from 8 on they have names, see above.
  add(x, y, z, alpha, width, height, turn, shape, tone, t, seed, pin = 0) {
    if (alpha <= 0 || this.count >= CHIPS) return;
    const d = this.data, i = this.count++ * 12;
    d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = Math.min(1, alpha * this.power);
    d[i + 4] = width; d[i + 5] = height; d[i + 6] = turn; d[i + 7] = shape;
    d[i + 8] = tone; d[i + 9] = t; d[i + 10] = seed; d[i + 11] = pin;
  }
}

// the clock starts at contact. save the wind's travel and the place of birth,
// so neither a change of wind nor a swaying tip moves the whole trail.
export class Impact {
  constructor(target, power, seed) {
    this.target = target;
    this.power = power;
    this.kind = target.kind;
    this.tree = this.kind === FIR ? target.i / 4 : -1;
    this.age = -LEADER;
    this.haze = HAZE[this.kind];
    this.life = this.kind === SEA ? this.haze : Math.max(SETTLE, this.haze);
    this.rnd = rngOf(seed);
    this.phase = this.rnd() * 6.28;
    this.damp = this.next = this.serial = this.light = this.heat = this.ember = 0;
    this.cloud = [];
    this.pieces = [];
  }

  // the hinges and the bow follow the same cut as the crown in the fir shader
  wood(t, right) {
    const hinge = this.h * (t - TRUNK.split) * this.open;
    return [
      this.x + t * (this.lean + t * this.bow) + (right ? TRUNK.right : TRUNK.left) * hinge,
      this.y + this.h * t - (right ? TRUNK.drop * hinge : 0),
      this.z - TRUNK.back * t * t * this.bow + (right ? TRUNK.out * hinge : 0),
    ];
  }

  burn(dt, speed, rain, tip, { roots, forms }) {
    const i = this.target.i, t = this.age;
    this.x = roots[i]; this.y = roots[i + 1]; this.z = roots[i + 2];
    this.h = roots[i + 3]; this.lean = forms[i + 2]; this.bow = tip[0] - this.x - this.lean;
    this.open = this.split ? 1 : smooth(0.12, 0.73, t) * smooth(0, 0.42, this.power);
    this.wound = this.wood(0.55, false);
    // rain spends the fuel sooner. a clearing sky cannot light a dead fire again.
    this.damp += Math.min(dt, t) * rain;
    const spent = t + 0.3 * this.damp, p = this.phase;
    const flicker = 0.84 + 0.11 * Math.sin(14.7 * t + p) + 0.07 * Math.sin(23.1 * t + 2 * p);
    // a short tongue still has a white root. lose height first, light last.
    this.flame = smooth(0, 0.23, t) * (1 - smooth(10, 11.5, spent));
    this.fuel = (1 - 0.19 * rain) * (1 - 0.59 * smooth(4.8, 11.5, spent));
    this.light = this.flame * this.fuel * flicker;
    this.heat = this.power * (0.29 * this.light + 0.74 * smooth(0, 0.08, t) * Math.exp(-1.6 * t));
    this.coal = smooth(0, 0.35, t) * (1 - smooth(16, 24, t))
      * (0.72 + 0.1 * speed + 0.12 * Math.sin(2.7 * t + p));
    this.ember = this.power * this.coal;
  }

  step(dt, time, wind, rain, targets) {
    this.age += dt;
    if (this.age < 0) return;
    const tip = targets.point(this.target, time, wind[0]);
    if (this.kind === FIR) this.burn(dt, wind[0], rain, tip, targets.trees);
    if (!this.hit) {
      this.hit = tip;
      this.scale = this.h ? Math.min(1, this.h / 0.29) : MOVE.scale * 0.5;
      this.scatter(targets);
    }
    const fir = this.kind === FIR;
    while (this.next <= this.age && this.next < this.haze - (fir ? 3.8 : this.kind === SEA ? 2.7 : 4.5)) {
      const i = this.serial++, burst = i < 4, a = this.rnd(), b = this.rnd();
      // the first roll comes off the tip. the source retreats down the split.
      const height = burst ? 1 - 0.088 * i : 0.67 - 0.09 * smooth(4, 17, this.age);
      const [x, y, z] = fir && i ? this.wood(height, false) : this.hit;
      const travel = wind[1] - (this.age - this.next) * wind[0];
      const life = burst ? 2.8 + a : fir ? 5.2 + a : this.kind === SEA ? 3.4 : 5.5 + a;
      this.cloud.push({ x, y, z, travel, i, a, b, life, birth: this.next, seed: this.rnd(), burst });
      this.next += burst ? 0.05 + 0.045 * b : (fir ? 0.4 : 0.3) + 0.09 * a;
    }
    while (this.cloud.length && this.age - this.cloud[0].birth >= this.cloud[0].life) this.cloud.shift();
  }

  scatter(targets) {
    const { kind, scale: s, rnd } = this, [x, y, z] = this.hit;
    const water = kind === SEA, slide = kind === PEAK;
    this.chute = 0;
    if (slide) {
      // send the snow and dust around a spur only if the side is appreciably lower
      const path = dx => targets.floor(x + dx, z + RUNOUT) + targets.floor(x + dx * 0.5, z + RUNOUT * 0.5);
      let lowest = path(0);
      for (const dx of [-0.16, 0.16]) {
        const height = path(dx) + 0.08;
        if (height < lowest) { this.chute = dx; lowest = height; }
      }
    }
    for (let i = 0; i < (water ? 64 : 20); i++) {
      const a = rnd(), b = rnd(), c = rnd(), angle = i * 2.4 + 0.37 * b;
      const range = s * (water ? 0.14 + 0.09 * b : 0.035 + (kind === ARCH ? 0.12 : 0.16) * b);
      const dz = slide ? 0.19 + 0.28 * b : Math.sin(angle) * range;
      const dx = Math.cos(angle) * range + this.chute * dz / RUNOUT;
      const floor = water ? 0 : targets.floor(x + dx, z + dz);
      const up = s * (water ? 0.49 + 0.57 * a : kind === SAND ? 0.42 + 0.35 * a : 0.17 + 0.46 * a);
      const gravity = 0.96 * s;
      const flight = slide ? 1.7 + 0.9 * b : (up + Math.sqrt(up * up + 4 * gravity * Math.abs(y - floor))) / (2 * gravity);
      this.pieces.push({ a, b, c, dx, dz, floor, gravity, flight, end: SETTLE - 4 * (1 - c) });
    }
    if (kind === FIR || kind === ARCH) {
      const count = kind === FIR ? 156 : 94;
      this.filings = new Float32Array(6 * count);
      for (let i = 0; i < count; i++) {
        const k = i * 6, angle = 2.4 * i, speed = 0.18 + 0.48 * rnd();
        this.filings[k] = speed * Math.cos(angle);
        this.filings[k + 1] = 0.31 + 0.46 * rnd() - 0.39 * rnd() ** 3;
        this.filings[k + 2] = speed * Math.sin(angle) * 0.57;
        this.filings[k + 3] = 0.34 * rnd() ** 2;
        this.filings[k + 4] = 0.83 + rnd();
        this.filings[k + 5] = rnd();
      }
    }
  }

  // air resistance shortens the streak. gravity turns it back towards the ground.
  sparks(batch) {
    const { age, filings: f, scale: s } = this, [x, y, z] = this.hit;
    for (let k = 0; k < f.length; k += 6) {
      const t = age - f[k + 3], life = f[k + 4], seed = f[k + 5];
      if (t <= 0 || t >= life) continue;
      const alpha = smooth(0, 0.036, t) * (1 - smooth(0.7 * life, life, t)) * batch.share(k, f.length);
      if (!alpha) continue;
      const drag = 1.98 - 0.86 * seed, slow = Math.exp(-drag * t), run = (1 - slow) / drag;
      const vx = f[k] * slow, vy = (f[k + 1] + 0.68) * slow - 0.68, vz = f[k + 2] * slow;
      const size = s * (0.004 + 0.0058 * seed), streak = s * 0.032;
      batch.add(x + s * f[k] * run, y + s * ((f[k + 1] + 0.68) * run - 0.68 * t), z + s * f[k + 2] * run,
        alpha, size, streak * vx, streak * vy, 6, 1 - 0.62 * smooth(0.26, 1, t / life), t, streak * vz, this.pin);
    }
  }

  debris(batch, targets) {
    const { age, kind, scale: s, pieces } = this, [x, y, z] = this.hit;
    const slide = kind === PEAK, water = kind === SEA, wood = kind === FIR, sand = kind === SAND;
    for (let i = 0; i < pieces.length; i++) {
      const { a, b, c, dx, dz, floor, gravity, flight, end } = pieces[i];
      const t = age - c * c * (slide ? 1.1 : water ? 0.33 : 0.13);
      if (t <= 0 || (water ? t >= flight : age >= end)) continue;
      const sink = smooth(end - 3.5, end, age), f = Math.min(1, t / flight);
      const run = slide ? smooth(0, 1, f) : water ? 0.16 + 0.84 * f : f;
      const px = x + dx * run, pz = z + dz * run;
      // the far lip can be higher than the launch. land on it from above.
      let h = y + f * (floor - y) + gravity * flight * flight * f * (1 - f);
      if (slide) h = f === 1 ? floor : targets.floor(px, pz) + s * 0.026 * Math.abs(Math.sin(12 * f)) * (1 - f);
      else if (t >= flight) {
        const bounce = Math.min(1, (t - flight) / (0.14 + 0.13 * a));
        h = floor + s * 0.06 * a * bounce * (1 - bounce);
      }
      const size = s * (0.005 + 0.007 * c) * (water ? 0.5 : sand ? 1.29 - 0.49 * smooth(0.5, 1, f) : 1);
      const turn = water ? dx * (2 * f - 1) : (wood ? 0.87 + c * 1.4 : 5 * c) + 6 * (f - 1);
      let alpha = batch.share(i, pieces.length) * smooth(0, 0.04, t) * (1 - sink);
      if (water) alpha *= 1 - smooth(0.66, 1, f);
      const tone = water ? 0.94 : slide ? 0.74 + 0.25 * a : sand ? 0.03 + 0.07 * a
        : a < 0.37 ? 0.06 : (wood ? 0.38 : 0.21) + 0.42 * a;
      batch.add(px, h + size * (0.22 - sink), pz, alpha, size * (wood ? 0.66 : 1), size * (wood ? 2.8 : 1.45),
        turn, sand ? CLOD : 0, tone, t, b, this.pin);
    }
    if (this.filings && age < 2.17) this.sparks(batch);
  }

  smoke(batch, wind, targets) {
    const { age, kind, scale: s } = this;
    const fir = kind === FIR, steam = kind === SEA;
    const unit = fir ? this.h : s * 0.29;
    // snow lifts from the moving front. a fresh fold must not start back at the summit.
    const run = kind === PEAK ? smooth(0, 2.45, age) : 0;
    const front = this.hit[2] + RUNOUT * run, side = this.chute * run;
    const floor = kind === PEAK ? targets.floor(this.hit[0] + side, front) : 0;
    const end = (fir ? 1 - 0.59 * smooth(9, 21, age) : 1) * (1 - smooth(fir ? 19 : this.haze * 0.53, this.haze, age));
    const detail = smooth(0.16, 0.86, batch.extra) * (fir ? 1 - smooth(12, 16, age) : 1);
    for (const p of this.cloud) {
      const { a, b, seed, burst, life, i } = p, t = age - p.birth;
      if (t >= life) continue;
      // as the older folds overlap, every other one can carry their weight
      const plume = fir && !burst;
      const thin = burst ? 1 - detail : 1 - detail * (1 - smooth(1.7, 2.85, t));
      const share = i % 2 ? 1 - thin : 1 + 0.64 * thin;
      if (!share) continue;
      const grow = Math.log1p(t * (burst ? 2.65 - 0.46 * i : 1.1)), cool = t / life;
      const travel = wind[1] - p.travel;
      const drift = travel * (plume ? 0.1 + 0.156 * cool : 0.061 + 0.13 * cool);
      const curl = 0.074 * Math.sin(1.9 * t + 6.28 * a) * cool;
      const fade = smooth(0, burst ? 0.16 : 0.19, t)
        * (1 - smooth(burst ? 0.45 : 0.58, 1, cool)) * (1 - 0.25 * cool) * end * share;
      if (steam || kind === ARCH) {
        // let the tips part in the wind while their feet stay together at the crack
        const height = (0.21 + (burst ? 0.78 : 0.51) * grow) * (steam ? 1 : 0.76);
        const width = (burst ? 0.25 + 0.24 * grow : 0.13 + 0.11 * grow) * (0.84 + 0.26 * b);
        const fan = Math.sin(i * 2.4 + this.phase) * (burst ? 0.16 : 0.11) * grow;
        batch.add(p.x, p.y, p.z, fade * (burst ? 0.35 : 0.13), unit * width, unit * height,
          (drift + curl + fan) / height, steam ? STEAM : FUME, steam ? 0 : 0.51 * Math.exp(-1.7 * t), grow, seed, this.pin);
        continue;
      }
      if (kind === PEAK) {
        const x = p.x + side + s * ((b - 0.5) * (0.04 + 0.15 * run) + 0.014 * travel);
        const w = s * (0.12 + 0.049 * run + 0.031 * grow);
        batch.add(x, floor + s * (0.022 + 0.036 * a), front, fade * (burst ? 0.25 : 0.12),
          w, w * (0.39 + 0.10 * a), curl, 5, 0, grow, seed, this.pin);
        continue;
      }
      if (kind === SAND) {
        const x = p.x + s * (0.04 * travel + (b - 0.5) * 0.15 * grow);
        const z = p.z + s * (0.023 - 0.045 * drift);
        const lift = burst ? 0.13 * grow * Math.exp(-1.45 * t) : 0;
        const y = Math.max(p.y, targets.ground(x, z, 0)) + s * (0.014 + lift);
        const w = s * (0.12 + 0.087 * grow);
        batch.add(x, y, z, fade * (burst ? 0.49 * Math.exp(-0.74 * t) : 0.078),
          w, s * (0.052 + 1.6 * lift), curl, GRIT, 0, grow, seed, this.pin);
        continue;
      }
      const x = p.x + unit * (drift + curl + (burst ? 0.28 : 0.078) * (b - 0.5) * grow);
      const z = p.z + unit * (0.059 - 0.22 * drift);
      const y = p.y + unit * grow * ((plume ? 1.04 : 0.34) + 0.08 * a);
      const width = burst ? 0.31 + 0.4 * grow : 0.33 + 0.152 * grow;
      const w = unit * width * (0.85 + 0.29 * b);
      const h = plume ? unit * (0.75 + 0.038 * grow) * (1 + 0.41 * thin / (1 + t)) : w * 1.07;
      const density = burst ? 0.29 : 0.195 + 0.33 * Math.exp(-1.35 * t);
      const heat = (this.light + 0.17 * this.ember) * Math.exp(-1.7 * t);
      const lift = (y - this.y) / unit - 0.83;
      const lean = plume ? (0.12 + 0.49 * cool) * travel / (0.08 + t) : (b - 0.5) * grow * 0.37;
      batch.add(x, y, z, fade * density, w, h, lean, 2, heat, lift, seed, this.pin);
      if (plume && t < 1.7) {
        const spark = smooth(0, 0.07, t) * (1 - smooth(0.31, 0.57 + a, t)) * (this.light + 0.47 * this.ember);
        batch.add(x + s * (seed - 0.31) * 0.062 * t, y + s * 0.061 * t, z, spark * Math.min(1, share),
          s * 0.0045, s * 0.003 * wind[0], s * 0.005, 6, 1, t, 0);
      }
    }
  }

  fire(batch, speed) {
    const { age, h, phase, flame, coal } = this;
    if (!coal && !flame) return;
    // pin both ends of each hot seam to the bent wood
    const halo = h * (0.32 + 0.53 * flame * this.fuel);
    for (let side = 0; side < 2; side++) {
      batch.add(...this.wood(0.71, side), 0.25 * this.light + 0.039 * coal, halo, halo * 1.18,
        0, 4, 1, age, phase, this.pin);
      let p = this.wood(0.395, side);
      for (let j = 0; j < 2; j++) {
        const q = this.wood(0.67 + 0.26 * j, side);
        batch.add(...p, coal, h * 0.06, q[0] - p[0], q[1] - p[1], 7, q[2] - p[2], age, phase + side + 0.3 * j, this.pin);
        p = q;
      }
    }
    if (!flame) return;
    for (let i = 0; i < 14; i++) {
      const t = age - 0.038 * i, seed = phase + 1.47 * i;
      const flicker = 0.86 + 0.15 * Math.sin(12 * t + seed) + 0.1 * Math.sin(19.3 * t + 3 * seed);
      const length = h * (0.29 + 0.29 * this.pieces[i].a) * this.fuel * flicker;
      const alpha = smooth(0, 0.18, t) * flame * batch.share(Math.max(0, i - 6), 8);
      const lean = 0.31 * speed + 0.18 * Math.sin(7 * age + seed) + 0.32 * (this.pieces[i].b - 0.5);
      const root = 0.42 + 0.035 * ((i * 5) % 14) + 0.04 * this.pieces[i].b;
      batch.add(...this.wood(root, i % 2), alpha, 0.024 * h + length * 0.2, length, lean, 3, 1, t, seed, this.pin);
    }
  }

  draw(batch, wind, targets) {
    if (this.age <= 0) return;
    batch.power = Math.sqrt(this.power);
    const { age, scale: s, kind } = this, [x, y, z] = this.hit;
    if (age < 0.85) {
      const pulse = smooth(0, 0.04, age) * (1 - smooth(0.09, 0.85, age));
      const radius = s * 0.173 * (1 - Math.exp(-4.3 * age));
      for (let i = 0; i < 12; i++) {
        const a = i * 2.4, b = this.pieces[i].b, r = radius * (0.87 + 0.23 * b);
        const share = batch.share(Math.max(0, i - 6), 6);
        // spend alternate tufts of sand on hot grains as the glass forms
        if (kind === SAND && i % 2) {
          const vx = 0.31 * Math.sin(a), vy = 0.52 + 0.31 * b, vz = 0.19 * Math.cos(a);
          const streak = s * 0.042, hot = smooth(0, 0.04, age) * (1 - smooth(0.44, 0.85, age));
          batch.add(x + s * age * vx, y + s * age * (vy - 0.85 * age), z + s * age * vz,
            hot * share, s * 0.008, streak * vx, streak * (vy - 1.7 * age), 6, 1, age, streak * vz, this.pin);
          continue;
        }
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        const floor = kind === PEAK ? targets.floor(px, pz) : kind === SEA ? 0.02 : y;
        const w = s * 0.037 + 0.31 * radius;
        const alpha = (kind === FIR ? 0.12 : kind === SAND ? 0.41 : 0.21) * pulse * share;
        const shape = kind === SAND ? GRIT : kind === SEA || kind === PEAK ? 5 : 2;
        batch.add(px, floor + s * age * (0.026 + 0.059 * b), pz, alpha,
          w, 0.48 * w, 0.45 * Math.sin(a), shape, pulse, age, b, this.pin);
      }
      batch.add(x, y, z, smooth(0, 0.031, age) * (1 - smooth(0.075, 0.46, age)),
        s * 0.212, s * 0.212, 0, 1, 1, age, 0, this.pin);
    }
    if (age < this.haze) this.smoke(batch, wind, targets);
    if (kind === FIR) this.fire(batch, wind[0]);
    if (age < SETTLE) this.debris(batch, targets);
  }
}
