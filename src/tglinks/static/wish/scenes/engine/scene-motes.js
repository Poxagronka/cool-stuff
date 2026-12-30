// slow voxels that hang in the air of the whole viewport. each one is a real
// spring and damper on the cpu: the pointer hits it, it swings, it settles.

const STIFF = 9;
const DAMP = 2.1;
const REACH = 130; // css px

export class Motes {
  constructor(count, rnd) {
    this.count = count;
    this.home = new Float32Array(count * 2); // 0..1 of the viewport
    this.push = new Float32Array(count * 4); // offset and velocity, css px
    this.look = new Float32Array(count * 3); // depth, phase, size
    this.out = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const depth = rnd() ** 2.2; // few near ones, many far ones
      this.home.set([rnd(), rnd()], i * 2);
      this.look.set([depth, rnd() * 6.28, 1.6 + 6.4 * depth], i * 3);
    }
  }

  /** `ptr` is {x, y, vx, vy} in css px and px/s, or null when nothing moves */
  step(dt, time, vw, vh, scroll, ptr) {
    const { home, push, look, out } = this;
    const span = vh + 40;
    for (let i = 0; i < this.count; i++) {
      const h = i * 2, p = i * 4, depth = look[i * 3], ph = look[i * 3 + 1];
      let ox = push[p], oy = push[p + 1], vx = push[p + 2], vy = push[p + 3];
      const x0 = home[h] * vw + 26 * Math.sin(time * 0.11 + ph) * (0.4 + depth);
      const rise = home[h + 1] * span - time * (3 + 7 * depth) - scroll * (0.06 + 0.3 * depth);
      const y0 = (((rise % span) + span) % span) - 20;
      if (ptr) {
        const dx = x0 + ox - ptr.x, dy = y0 + oy - ptr.y, d = Math.hypot(dx, dy) + 1;
        if (d < REACH) {
          const f = (1 - d / REACH) ** 2 * (0.3 + 0.7 * depth);
          const speed = Math.min(1600, Math.hypot(ptr.vx, ptr.vy));
          vx += (ptr.vx * 5 + (dx / d) * speed * 4) * f * dt;
          vy += (ptr.vy * 5 + (dy / d) * speed * 4) * f * dt;
        }
      }
      vx += (-STIFF * ox - DAMP * vx) * dt;
      vy += (-STIFF * oy - DAMP * vy) * dt;
      ox += vx * dt;
      oy += vy * dt;
      push[p] = ox; push[p + 1] = oy; push[p + 2] = vx; push[p + 3] = vy;
      out[p] = x0 + ox;
      out[p + 1] = y0 + oy;
      out[p + 2] = look[i * 3 + 2];
      const fade = Math.min(1, (y0 + 20) / 60, (vh + 20 - y0) / 60);
      out[p + 3] = (0.14 + 0.34 * depth) * (0.75 + 0.25 * Math.sin(time * 0.7 + ph * 3)) * Math.max(0, fade);
    }
    return out;
  }
}
