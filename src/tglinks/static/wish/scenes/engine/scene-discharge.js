// grid-free dielectric breakdown with a finite charge budget per streamer.
// the grounded electrode keeps a conducting tip alive. the others exhaust
// their space charge and stop offering growth sites.
const LIMIT = 768, FAN = 7, SITES = 48 * FAN;
export const ARC_VERTICES = (LIMIT - 1) * 6;
export const LEADER = 0.11;
const array = (n = LIMIT) => new Float32Array(n);

export class Discharge {
  constructor() {
    this.x = array(); this.y = array(); this.z = array();
    this.parent = new Uint16Array(LIMIT);
    this.next = new Uint16Array(LIMIT);
    this.order = new Uint8Array(LIMIT);
    this.length = array(); this.current = array(); this.root = new Uint16Array(LIMIT);
    this.sx = array(SITES); this.sy = array(SITES); this.sz = array(SITES);
    this.phi = array(SITES); this.cdf = array(SITES);
    this.tips = [];
    this.at = array(ARC_VERTICES * 4);
    this.tangent = array(ARC_VERTICES * 4);
    this.phase = array(ARC_VERTICES * 4);
  }

  start(source, goal, rnd) {
    this.source = source;
    this.goal = goal;
    this.rnd = rnd;
    this.eta = 2.45 + 1.15 * rnd();
    this.field = 0.61 + 0.28 * rnd();
    const [x, y, z] = source;
    this.span = Math.hypot(goal[0] - x, goal[1] - y, goal[2] - z);
    this.step = this.span / (43 + 10 * rnd());
    this.radius = 0.19 * this.step;
    this.x[0] = x; this.y[0] = y; this.z[0] = z;
    this.count = 1;
    this.current[0] = this.next[0] = this.end = this.written = 0;
    this.tips.length = 0;
    this.ready = this.failed = false;
    this.forks = 10 + Math.floor(rnd() * 5);
    this.buds = 0;
    this.side = rnd() < 0.5 ? -1 : 1;
    this.bud = 0.05 + rnd() * 0.035;
    this.offer({ node: 0, order: 0, dx: 0, dy: -1, dz: 0 });
  }

  // sample a new frontier on the tip's sphere. the axial cone narrows
  // inside the capture radius. no vertices are interpolated into the path.
  offer(tip) {
    const { node: i, order } = tip;
    const { x, y, z, goal, rnd, span, step } = this;
    const gx = goal[0] - x[i], gy = goal[1] - y[i], gz = goal[2] - z[i];
    const dist = Math.sqrt(gx * gx + gy * gy + gz * gz);
    const close = !order && dist <= step * 1.12;
    const size = order ? tip.size : step;
    const inertia = order ? 0.72 : 0.44 * Math.min(1, dist / (step * 5));
    const dx = tip.dx * inertia + (order ? tip.bias * 0.41 : gx / dist);
    const dy = tip.dy * inertia + (order ? -0.07 : gy / dist);
    const dz = tip.dz * inertia + (order ? 0.065 : gz / dist);
    const base = this.tips.length * FAN;
    this.tips.push(tip);
    tip.contact = close;
    for (let k = base; k < base + FAN; k++) {
      let a, b, c, scale;
      // one pole and six solid-angle samples. reject sites pointing back
      // into the leader or below the ground plane.
      const spread = k === base ? 0 : (order ? 0.83 : 1.03 * Math.min(1, dist / (3 * step)));
      for (let j = 0; ; j++) {
        a = dx + (2 * rnd() - 1) * spread;
        b = dy + (2 * rnd() - 1) * spread;
        c = dz + (2 * rnd() - 1) * spread;
        if (j === 6) { a = gx; b = gy; c = gz; }
        if (order) {
          if (y[i] < 0.16 && b < 0) b *= -0.35;
          // the whole fork inherits one outward cone, even across splits.
          // bounding turns against the last segment alone permits loops.
          a = Math.sign(tip.bias) * Math.max(Math.abs(a), 0.48 * Math.hypot(b, c));
        }
        scale = size / Math.sqrt(a * a + b * b + c * c);
        if (order || (a * gx + b * gy + c * gz) * scale > 0.39 * dist * size) break;
      }
      const px = this.sx[k] = close ? goal[0] : x[i] + a * scale;
      const py = this.sy[k] = close ? goal[1] : y[i] + b * scale;
      const pz = this.sz[k] = close ? goal[2] : z[i] + c * scale;
      const r = Math.hypot(goal[0] - px, goal[1] - py, goal[2] - pz);
      // superpose ground field, point electrode and the Kim et al. sphere
      // kernel 1 - R/r. omit the common constant before normalization.
      let potential = this.field * (this.source[1] - py) / span + 0.37 * span / (r + 0.13 * span);
      for (let n = 0; n < this.count; n++) {
        const u = x[n] - px, v = y[n] - py, w = z[n] - pz;
        potential -= this.radius / Math.sqrt(u * u + v * v + w * w + 1e-12);
      }
      this.phi[k] = potential;
    }
  }

  grow(clear) {
    const { tips, sx, sy, sz, phi, cdf, x, y, z, rnd, goal, parent, order } = this;
    const n = tips.length * FAN;
    let low = Infinity, high = -Infinity;
    for (let k = 0; k < n; k++) {
      if (phi[k] === -Infinity) continue;
      low = Math.min(low, phi[k]);
      high = Math.max(high, phi[k]);
    }
    const scale = 1 / Math.max(1e-7, high - low);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const weight = phi[k] === -Infinity ? 0 : high === low ? 1 : ((phi[k] - low) * scale) ** this.eta;
      cdf[k] = sum += weight;
    }
    const draw = rnd() * sum;
    let k = 0;
    while (k + 1 < n && cdf[k] <= draw) k++;
    const slot = Math.floor(k / FAN), tip = tips[slot], p = tip.node;
    // remove occluded axial sites from the frontier. if an entire cap
    // is screened the solver must restart with a new source.
    if (!tip.order && !clear(sx[k], sy[k], sz[k])) {
      phi[k] = -Infinity;
      tip.blocked = (tip.blocked || 0) + 1;
      this.failed = tip.blocked === FAN || tip.contact;
      return;
    }
    const i = this.count++;
    const a = x[i] = sx[k], b = y[i] = sy[k], c = z[i] = sz[k];
    parent[i] = p;
    order[i] = tip.order;
    this.root[i] = tip.order ? this.root[p] : i;
    this.next[i] = 0;
    if (tip.order === order[p]) this.next[p] = i;
    const len = Math.hypot(a - x[p], b - y[p], c - z[p]);
    this.length[i] = this.length[p] + len;
    this.current[i] = len / this.step;
    tip.blocked = 0;
    tip.node = i;
    tip.dx = (a - x[p]) / len; tip.dy = (b - y[p]) / len; tip.dz = (c - z[p]) / len;
    // a conducting tip screens its old cap. update every surviving site's
    // potential with just the newly deposited charge.
    tips[slot] = tips[tips.length - 1];
    tips.pop();
    if (slot < tips.length) {
      const offset = slot * FAN;
      sx.copyWithin(offset, n - FAN, n);
      sy.copyWithin(offset, n - FAN, n);
      sz.copyWithin(offset, n - FAN, n);
      phi.copyWithin(offset, n - FAN, n);
    }
    for (let j = 0; j < n - FAN; j++) {
      const u = a - sx[j], v = b - sy[j], w = c - sz[j];
      phi[j] -= this.radius / Math.sqrt(u * u + v * v + w * w + 1e-12);
    }
    if (tip.contact) {
      this.end = i;
      this.current[i] += 196;
    } else if (!tip.order) {
      this.offer(tip);
      const progress = 1 - Math.hypot(goal[0] - a, goal[1] - b, goal[2] - c) / this.span;
      if (progress >= this.bud && this.buds < this.forks) {
        this.buds++;
        this.bud = 0.054 + (this.buds + 0.45 * rnd()) * 0.84 / this.forks;
        const sign = this.side;
        if (rnd() < 0.83) this.side *= -1;
        const life = Math.round(7 + 19 * progress + 4 * rnd());
        this.offer({ node: i, order: 1, life, split: Math.floor(life * (0.32 + 0.38 * rnd())),
          size: this.step * (1.4 + 0.55 * rnd()), bias: sign, dx: sign, dy: -rnd() * 0.84, dz: rnd() - 0.43 });
      }
    } else if (--tip.life > 0) {
      this.offer(tip);
      if (tip.life === tip.split) {
        const life = Math.ceil(3 + 0.32 * tip.life + 4 * rnd());
        this.offer({ node: i, order: tip.order + 1, life,
          split: tip.order === 1 && rnd() < 0.35 ? Math.ceil(life * 0.43) : -1,
          size: tip.size * 0.78, bias: tip.bias * 0.48, dx: tip.dx * 0.34,
          dy: tip.dy < -0.32 ? 0.68 : -1, dz: rnd() * 1.5 - 0.58 });
      }
    }
    if (this.count >= LIMIT) this.failed = true;
    if (!tips.length) {
      if (!this.end) this.failed = true;
      for (let j = i; j > 0; j--) this.current[parent[j]] += this.current[j];
    }
  }

  // share tangents across joints, but let a side discharge leave at
  // its own angle. travel times follow distance along the conductor.
  ribbon(i) {
    const { x, y, z, parent, next, length, order, at, tangent, phase, current } = this;
    const p = parent[i], total = length[this.end], root = length[this.root[i]] / total;
    for (let j = 0; j < 6; j++) {
      const v = j === 0 || j === 1 || j === 4 ? p : i;
      const a = v && order[v] === order[i] ? parent[v] : v, b = v === p ? i : next[i] || i;
      const k = ((i - 1) * 6 + j) * 4;
      at[k] = x[v]; at[k + 1] = y[v]; at[k + 2] = z[v];
      at[k + 3] = j === 0 || j === 2 || j === 3 ? -1 : 1;
      tangent[k] = x[b] - x[a]; tangent[k + 1] = y[b] - y[a]; tangent[k + 2] = z[b] - z[a];
      const drain = current[order[v] === order[i] ? v : i];
      tangent[k + 3] = order[i] ? 0.16 + 0.54 * Math.sqrt(drain / (drain + 21)) : 0.94 + 0.12 * drain / current[0];
      const trunk = order[i] ? root : length[v] / total, side = Math.max(0, length[v] / total - trunk);
      phase[k] = Math.min(1, trunk + 0.29 * side);
      phase[k + 1] = 1 - trunk + side;
      phase[k + 2] = trunk;
      phase[k + 3] = order[i];
    }
  }

  advance(clear) {
    const until = performance.now() + 0.32;
    // bound work even under a coarsened browser clock
    for (let j = 0; j < 24 && !this.failed && !this.ready; j++) {
      if (this.tips.length) this.grow(clear);
      else {
        for (let k = 0; k < 8 && this.written < this.count - 1; k++) this.ribbon(++this.written);
        this.ready = this.written === this.count - 1;
      }
      if (performance.now() >= until) break;
    }
  }
}
