// where the coast has flown apart. a small map of the ground runs the law of a grain
// (SIM_FS) once for a place, in lengths and not in vectors. so what does not fly itself,
// the shadows and the baked light, goes with the pieces and is back when they sit.
import { QUAD_VS, texture, UNITS } from "./scene-gl.js";

const AREA = [-2.2, -1.6, 4.6, 3.2]; // x, z, width and depth
const W = 192, H = 134;
const PLACE = `vec4(${AREA.map(v => v.toFixed(1)).join(", ")})`;

const AWAY_FS = `#version 300 es
precision highp float;
uniform sampler2D uAway, uMap; // offset, speed, unrest and what the look takes of it
uniform vec4 uBox;
uniform vec3 uRayO, uRayD;
uniform vec3 uBlow; // strength, radius, seconds of this frame
in vec2 vUv;
out vec4 o;
void main() {
  vec4 s = textureLod(uAway, vUv, 0.0);
  vec2 at = ${PLACE}.xy + vUv * ${PLACE}.zw, grid = (at - uBox.xy) * uBox.zw;
  float land = all(lessThan(abs(grid - 0.5), vec2(0.5))) ? textureLod(uMap, grid, 0.0).r : 0.0;
  vec3 rp = vec3(at.x, max(0.0, land), at.y) - uRayO;
  float along = dot(rp, uRayD), d = length(rp - along * uRayD), dt = uBlow.z;
  float hit = uBlow.x * exp(-d * d / (uBlow.y * uBlow.y)) * step(0.0, along);
  s.z = min(s.z * exp(-dt / 0.9) + hit * dt * 7.0, 1.6);
  float k = 6.5 * (1.0 - 0.8 * min(s.z, 1.0));
  s.y += dt * (hit * 34.0 + s.z * 4.5 - k * s.x - 2.0 * sqrt(k) * s.y);
  s.x = clamp(s.x + s.y * dt, 0.0, 4.0);
  // the light goes at once, and comes back slowly under the pieces that land
  float gone = smoothstep(0.02, 0.2, s.x);
  s.w += (gone - s.w) * (1.0 - exp(-dt * (gone > s.w ? 9.0 : 2.6)));
  o = s;
}`;

export const FLOWN = [QUAD_VS, AWAY_FS];

/** `flown(xz)`: 0 where all is at home, 1 where the ground has flown */
export const AWAY = `
uniform sampler2D uAway;
uniform float uFlown;
float flown(vec2 p) { return uFlown <= 0.0 ? 0.0 : uFlown * textureLod(uAway, (p - ${PLACE}.xy) / ${PLACE}.zw, 0.0).a; }
`;

export class Away {
  constructor(gl) {
    this.gl = gl;
    this.now = 0;
    // the frame has its maps bound already, and a new one would take the place of theirs
    gl.activeTexture(gl.TEXTURE0 + UNITS.uAway);
    this.maps = [0, 1].map(() => {
      const tex = texture(gl, gl.TEXTURE_2D), fb = gl.createFramebuffer();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, W, H, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb };
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** one frame of the map, with the push that the grains get. it leaves the new map on its unit */
  step(paint, f, unit) {
    const { gl } = this, push = f.push ?? { eye: [0, 0, 0], dir: [0, 0, 1], strength: 0, radius: 1 }, u = paint.use("flown", f);
    gl.uniform3fv(u.uRayO, push.eye);
    gl.uniform3fv(u.uRayD, push.dir);
    gl.uniform3f(u.uBlow, push.strength, push.radius * 1.17, f.dt);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.maps[this.now].tex);
    this.now = 1 - this.now;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.maps[this.now].fb);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    paint.quad();
    gl.bindTexture(gl.TEXTURE_2D, this.maps[this.now].tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose() {
    for (const { tex, fb } of this.maps) {
      this.gl.deleteTexture(tex);
      this.gl.deleteFramebuffer(fb);
    }
  }
}
