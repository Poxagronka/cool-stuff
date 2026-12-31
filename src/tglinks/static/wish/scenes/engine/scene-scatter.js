// the pointer scatters the landscape and it gathers again: the particle
// simulation, the gestures and the smoke of the meteoblend engine. each point,
// each piece of a solid and each branch of a fir owns one texel with its offset
// from home and its velocity. it knows nothing of the look it moves.
import { QUAD_VS, texture, transform } from "./scene-gl.js";

const WIDTH = 1024;
const TAIL = 5;       // seconds the simulation runs after the last stir

const TEXEL = `
ivec2 texel(int i) { return ivec2(i % ${WIDTH}, i / ${WIDTH}); }
`;

/** for the fragment shader of a solid: its pieces crumble into dust, and dust takes more light */
export const DUST = `
in float vGas;
bool crumbled() { return vGas * 0.42 > grain(floor(gl_FragCoord.xy * 0.5)); }
float dusty(float v) { return v + 0.2 * vGas; }
`;

/** for the vertex shaders of what flies */
export const FLY = `${TEXEL}
uniform highp sampler2D uOff, uHome;
uniform int uBase;        // the first texel of this cloud, -1 at rest
uniform float uScale;
// the offset of a point. \`gas\` grows as it leaves, and thins it out
vec3 fly(int i, out float gas) {
  gas = 0.0;
  if (uBase < 0) return vec3(0.0);
  vec4 o = texelFetch(uOff, texel(uBase + i), 0);
  gas = smoothstep(0.02, 0.35, o.w / uScale);
  return o.xyz;
}
// the same for the corner of a piece, that also shrinks to a grain around its home
vec3 burst(int i, vec3 corner, out float gas) {
  gas = 0.0;
  if (uBase < 0) return vec3(0.0);
  ivec2 c = texel(uBase + i);
  vec4 o = texelFetch(uOff, c, 0);
  gas = smoothstep(0.004, 0.11, o.w / uScale);
  // a crack shows on a solid long before a point seems to move, so it holds a little longer
  return o.xyz * smoothstep(0.002, 0.03, o.w / uScale) + (texelFetch(uHome, c, 0).xyz - corner) * 0.5 * gas;
}
`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${TEXEL}
float hash1(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
`;

const SIM_FS = `${HEAD}
uniform sampler2D uOff, uVel, uHome;
uniform vec3 uRayO, uRayD, uPtrVel;
uniform float uStr, uRad, uDt, uTime, uScale;
layout(location = 0) out vec4 oOff;
layout(location = 1) out vec4 oVel;
vec3 swirl(vec3 p, float t) {
  return vec3(
    sin(p.y * 2.7 + t * 0.9) + 0.6 * cos(p.z * 4.3 - t * 0.7) + 0.35 * sin(p.y * 9.1 + p.z * 7.3 + t * 1.3),
    0.7 * sin(p.z * 3.1 - t * 0.6) + 0.5 * cos(p.x * 3.9 + t * 0.8) + 0.3 * cos(p.z * 8.7 - p.x * 9.7 - t),
    cos(p.x * 2.9 - t * 0.8) + 0.6 * sin(p.y * 4.1 + t * 0.5) + 0.35 * sin(p.x * 8.3 - p.y * 9.9 + t * 1.1));
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 o = texelFetch(uOff, c, 0), v = texelFetch(uVel, c, 0);
  vec3 p = texelFetch(uHome, c, 0).xyz + o.xyz;
  // only what is near the ray of the pointer and in front of the eye reacts
  vec3 rp = p - uRayO;
  float along = dot(rp, uRayD);
  vec3 perp = rp - along * uRayD;
  float d = length(perp), r = uRad * (1.0 + 0.35 * hash1(float(c.x + c.y * ${WIDTH})));
  float hit = uStr * exp(-d * d / (r * r)) * step(0.0, along);
  if (max(hit, max(v.w, o.w)) < 1e-4) { oOff = oVel = vec4(0.0); return; } // most of the land is at home
  float agit = min(v.w * exp(-uDt / 0.9) + hit * uDt * 7.0, 1.6);
  // push away, carry along, swirl, lift
  vec3 acc = perp / max(d, 1e-4) * hit * 34.0 * uScale + uPtrVel * hit * 9.0;
  acc += swirl(p / uScale * 2.1, uTime * 0.6) * agit * 4.5 * uScale;
  acc.y += agit * 0.5 * uScale;
  // a critically damped spring back home, softer while the point drifts like gas
  float k = 6.5 * (1.0 - 0.8 * min(agit, 1.0));
  acc -= k * o.xyz + 2.0 * sqrt(k) * v.xyz;
  vec3 nv = v.xyz + acc * uDt;
  float speed = length(nv), most = 7.0 * uScale;
  if (speed > most) nv *= most / speed;
  vec3 no = o.xyz + nv * uDt;
  oOff = vec4(no, length(no));
  oVel = vec4(nv, agit);
}`;

const TRAIL_VS = `${HEAD}
uniform sampler2D uOff, uVel, uHome;
uniform mat4 uVP;
uniform float uGain, uScale;
out float vI;
void main() {
  ivec2 c = texel(gl_VertexID);
  gl_PointSize = 1.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vI = 0.0;
  if (hash1(float(gl_VertexID % 65536) + 0.5) > 0.6) return;
  vec4 o = texelFetch(uOff, c, 0), home = texelFetch(uHome, c, 0);
  float far = o.w / uScale;
  if (far < 0.02) return;
  gl_Position = uVP * vec4(home.xyz + o.xyz, 1.0);
  float speed = length(texelFetch(uVel, c, 0).xyz) / uScale;
  vI = smoothstep(0.02, 0.3, far) * (0.4 + 0.6 * smoothstep(0.05, 1.2, speed)) * uGain * home.w;
}`;

const FLAT_FS = `${HEAD}
in float vI;
out vec4 o;
void main() { o = vec4(vI); }`;

const FADE_FS = `${HEAD}
uniform float uDecay;
out vec4 o;
void main() { o = vec4(uDecay); }`;

const SMOKE_FS = `${HEAD}
uniform sampler2D uTrail;
in vec2 vUv;
out vec4 o;
void main() {
  float a = min(texture(uTrail, vUv).r, 0.5);
  if (a < 0.003) discard;
  o = vec4(vec3(0.89) * a, a);
}`;

export const SCATTER = {
  sim: [QUAD_VS, SIM_FS], trail: [TRAIL_VS, FLAT_FS], fade: [QUAD_VS, FADE_FS], smoke: [QUAD_VS, SMOKE_FS],
};

/**
 * reads the pointer off the window, so the page keeps its own clicks and scrolls.
 * `scale`: one length of meteoblend in ours, every length takes it and no time does.
 * `hand`: how much larger the scene stands on the screen. the same hand crosses it
 * that much slower and stays longer over a grain: less strength, more carry.
 * `hover` and `drag`: the radius of a free and of a pressed pointer, before the scale.
 */
export class Stir {
  constructor(reach) {
    Object.assign(this, { reach, x: 0, y: 0, vx: 0, vy: 0, burst: 0, inside: false, drag: false, tail: 0, prev: null });
    const passive = { passive: true };
    const mouse = (fn) => (e) => { if (e.pointerType !== "touch") fn(e); };
    const finger = (fn) => (e) => fn(e.changedTouches[0]);
    const up = () => { this.drag = false; }, off = () => { this.inside = this.drag = false; };
    // a browser takes the pointer events away when a finger scrolls, never the touches
    this.events = [
      [window, "pointermove", mouse((e) => { this.drag = !!(e.buttons & 1); this.move(e); }), passive],
      [window, "pointerdown", mouse((e) => { if (!e.button) this.press(e); }), passive],
      [window, "pointerup", mouse(up), passive],
      [document.documentElement, "pointerleave", mouse(off), passive],
      [window, "touchstart", finger((e) => this.press(e)), passive],
      [window, "touchmove", finger((e) => this.move(e)), passive],
      [window, "touchend", off, passive],
      [window, "touchcancel", off, passive],
    ];
  }

  press({ clientX: x, clientY: y }) {
    if (!this.inside) this.vx = this.vy = 0;
    Object.assign(this, { x, y, burst: 1, inside: true, drag: true, at: performance.now() });
  }

  move({ clientX: x, clientY: y }) {
    const now = performance.now();
    if (this.inside) {
      // css px a second, smoothed over a few events
      const dt = Math.max(4, now - this.at) / 1000;
      this.vx += ((x - this.x) / dt - this.vx) * 0.5;
      this.vy += ((y - this.y) / dt - this.vy) * 0.5;
    } else this.vx = this.vy = 0;
    Object.assign(this, { x, y, at: now, inside: true });
  }

  /** the push of this frame, or null once everything is home */
  step(dt, cam) {
    const { scale, hand, hover, drag } = this.reach;
    if (!dt) return null;
    const still = Math.exp(-dt / 0.09);
    this.vx *= still;
    this.vy *= still;
    this.burst *= Math.exp(-dt / 0.12);
    this.tail -= dt;
    const push = { hand: this.inside && [this.x, this.y], eye: cam.eye, dir: [0, 0, 1], vel: [0, 0, 0], strength: 0, radius: 1 };
    if (this.inside) {
      const p = transform(cam.inv, (this.x / cam.vw) * 2 - 1, 1 - (this.y / cam.vh) * 2, 1);
      const ray = cam.eye.map((v, i) => p[i] / p[3] - v), l = Math.hypot(...ray);
      push.dir = ray.map((v) => v / l);
      // where the pointer is at the distance of the origin, and how fast it goes there
      const far = Math.hypot(...cam.eye), at = push.dir.map((v, i) => cam.eye[i] + v * far);
      if (this.prev) {
        const vel = at.map((v, i) => (v - this.prev[i]) / dt * hand), fast = Math.hypot(...vel) / (6 * scale);
        push.vel = fast > 1 ? vel.map((v) => v / fast) : vel;
      }
      this.prev = at;
      const speed = Math.hypot(this.vx, this.vy);
      push.strength = (this.drag ? 0.3 + Math.min(speed / 700, 1.3) : Math.min(speed / 1500, 0.42)) / hand + this.burst * 1.1;
      push.radius = (this.drag ? drag : hover) * scale;
      if (push.strength > 0.02 / hand) this.tail = TAIL;
    } else this.prev = null;
    return this.tail > 0 ? push : null;
  }
}

export class Scatter {
  /** `progs` holds the linked programs of SCATTER, `homes` is what `loosen` returned, `scale` is that of Stir */
  constructor(gl, progs, homes, scale) {
    Object.assign(this, { gl, scale, clock: 0, p: progs, now: 0, quiet: 99, sets: {}, on: false });
    let rows = 0;
    for (const [name, data] of Object.entries(homes)) {
      const own = Math.ceil(data.length / 4 / WIDTH);
      this.sets[name] = { base: rows * WIDTH, row: rows, count: data.length / 4 };
      rows += own;
    }
    // the light in the gate goes out with this piece of its lintel, if there is a gate
    this.bases = { fog: homes.land.key ?? -1 };
    for (const [name, { base }] of Object.entries(this.sets)) this.bases[name] = base;
    this.rows = rows;
    const full = !!gl.getExtension("EXT_color_buffer_float");
    const make = (inner, type) => {
      const t = texture(gl, gl.TEXTURE_2D, { filter: gl.NEAREST });
      gl.texImage2D(gl.TEXTURE_2D, 0, inner, WIDTH, rows, 0, gl.RGBA, type, null);
      return t;
    };
    this.home = make(gl.RGBA32F, gl.FLOAT);
    for (const [name, data] of Object.entries(homes)) {
      const { row, count } = this.sets[name], own = Math.ceil(count / WIDTH), whole = new Float32Array(WIDTH * own * 4);
      whole.set(data);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, WIDTH, own, gl.RGBA, gl.FLOAT, whole);
    }
    // the driver fills a texture without data with zeros: everything starts at home
    const state = () => (full ? make(gl.RGBA32F, gl.FLOAT) : make(gl.RGBA16F, gl.HALF_FLOAT));
    this.states = [0, 1].map(() => {
      const tex = [state(), state()];
      return { tex, fb: this.target(tex) };
    });
    this.empty = gl.createVertexArray();
  }

  target(textures) {
    const { gl } = this, fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    textures.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return fb;
  }

  /** tells a program of the look where its texels are, or that all is at rest */
  bind(u, name) {
    if (!u.uBase) return;
    const { gl } = this;
    gl.uniform1i(u.uBase, this.on ? this.bases[name] : -1);
    gl.uniform1f(u.uScale, this.scale);
    this.put(u, 8);
  }

  put(u, unit) {
    const { gl } = this, [off, vel] = this.states[this.now].tex;
    for (const [key, tex] of [["uOff", off], ["uHome", this.home], ["uVel", vel]]) {
      if (!u[key]) continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(u[key], unit++);
    }
  }

  use(name) {
    this.gl.useProgram(this.p[name].prog);
    this.gl.bindVertexArray(this.empty);
    return this.p[name].u;
  }

  /** one step of all that is drawn: `drawn` has the number of texels by set, all if left out */
  step(dt, push, drawn) {
    const { gl } = this, u = this.use("sim"), next = 1 - this.now;
    for (const [name, set] of Object.entries(this.sets)) set.drawn = Math.min(set.count, drawn[name] ?? Infinity);
    this.put(u, 0);
    gl.uniform3fv(u.uRayO, push.eye);
    gl.uniform3fv(u.uRayD, push.dir);
    gl.uniform3fv(u.uPtrVel, push.vel);
    gl.uniform1f(u.uStr, push.strength);
    gl.uniform1f(u.uRad, push.radius);
    gl.uniform1f(u.uDt, dt);
    gl.uniform1f(u.uScale, this.scale);
    // a clock of its own: the look may jump to another hour or another wind
    gl.uniform1f(u.uTime, this.clock);
    this.clock += dt;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.states[next].fb);
    gl.viewport(0, 0, WIDTH, this.rows);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.SCISSOR_TEST);
    for (const { row, drawn: n } of Object.values(this.sets)) {
      gl.scissor(0, row, WIDTH, Math.ceil(n / WIDTH));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.now = next;
  }

  /** the smoke behind what flies: a buffer that fades, laid over the picture */
  prepareSmoke(dt, vp) {
    const { gl } = this, width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    this.quiet = this.on ? 0 : this.quiet + dt;
    if (this.quiet > 2.5) return;
    const w = Math.max(1, Math.round(width / 2)), h = Math.max(1, Math.round(height / 2));
    if (this.trail?.w !== w || this.trail.h !== h) {
      this.dropTrail();
      const tex = texture(gl, gl.TEXTURE_2D);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.HALF_FLOAT, null);
      this.trail = { w, h, tex, fb: this.target([tex]) };
    }
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.trail.fb);
    gl.viewport(0, 0, w, h);
    gl.uniform1f(this.use("fade").uDecay, Math.exp(-dt / 0.16));
    gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.on) {
      const u = this.use("trail"), sets = Object.values(this.sets);
      this.put(u, 0);
      gl.uniformMatrix4fv(u.uVP, false, vp);
      gl.uniform1f(u.uScale, this.scale);
      // the light of a splat follows the pixels per point: a phone and a desktop read the same
      const each = (w * h) / sets.reduce((sum, s) => sum + s.drawn, 0);
      gl.uniform1f(u.uGain, 0.045 * Math.min(2, Math.max(0.25, each / 1.8)));
      gl.blendFunc(gl.ONE, gl.ONE);
      for (const { base, drawn } of sets) gl.drawArrays(gl.POINTS, base, drawn);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  smoke() {
    if (this.quiet > 2.5) return;
    const { gl } = this, u = this.use("smoke");
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.trail.tex);
    gl.uniform1i(u.uTrail, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dropTrail() {
    if (!this.trail) return;
    this.gl.deleteTexture(this.trail.tex);
    this.gl.deleteFramebuffer(this.trail.fb);
  }

  dispose() {
    const { gl } = this;
    this.dropTrail();
    for (const { tex, fb } of this.states) {
      tex.forEach((t) => gl.deleteTexture(t));
      gl.deleteFramebuffer(fb);
    }
    gl.deleteTexture(this.home);
    gl.deleteVertexArray(this.empty);
  }
}
