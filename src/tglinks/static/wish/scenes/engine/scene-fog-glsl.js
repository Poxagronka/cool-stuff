// depth-limited volume under the trees and the slab. upper clouds are
// independent. the lamp owns depth and clear air skips the march.
import { HEAD, AIR } from "./scene-glsl.js";
import { FLY } from "./scene-scatter.js";
import { FLOOR } from "./scene-coast.js";
import { SHADOW } from "./scene-rays-glsl.js";

export const FOG_FS = `${HEAD}${FLY}${AIR}${FLOOR}${SHADOW}
uniform sampler2D uDepth;
uniform mat4 uInv;
uniform vec2 uRes;
uniform vec3 uEye;
uniform float uSteps, uVeil;
uniform vec4 uPtr;
out vec4 o;

vec3 unproject(vec2 ndc, float z) {
  vec4 p = uInv * vec4(ndc, z, 1.0);
  return p.xyz / p.w;
}
float push(vec2 p) {
  vec2 d = p - uPtr.xy;
  return uPtr.z * exp(-dot(d, d) * 14.0);
}

vec2 valley(vec3 p, float gate) {
  if (outsideBasin(p.xz)) return vec2(0.0);
  float k = push(p.xz);
  vec2 drift = p.xz + vec2(0.0044, -0.0052) * uTime - (p.xz - uPtr.xy) * k * 0.25;
  vec2 roll = nz(turned(vec3(drift.x * 0.35, uTime * 0.0021, drift.y * 0.48)));
  vec3 pool = floorAt(p.xz, roll, uLayer.y);
  float h = pool.x - p.y;
  if (pool.y <= 0.0 || h < -0.045) return vec2(0.0);
  float ripple = nz(turned(vec3(drift.x * 0.65, p.y * 1.16, drift.y * 0.83)) + (roll.g - 0.5) * 0.24).r;
  h += (ripple - 0.5) * mix(0.047, 0.009, uLayer.y);
  float d = smoothstep(-0.016, 0.036 + 0.022 * uLayer.y, h) * pool.y * (1.42 + 0.48 * ripple) * (1.0 - 0.48 * k);
  if (d <= 0.0) return vec2(0.0);
  vec2 q = p.xz - uArch.xy;
  float throat = inlet(q - vec2(0.0, 0.17 * uLayer.y));
  d *= 1.0 - 0.64 * (1.0 - uLayer.y) * gate * throat;
  float lit = 1.0 - smoothstep(-0.009, 0.094 + 0.046 * uLayer.y, h - 0.041 * uKey.y);
  float v = (0.19 + 0.31 * lit + 0.143 * roll.g) * uExposure;
  if (uSky.w > 0.0) {
    float x = moonLane(p.xz);
    v *= mix(1.0, 0.29 + 0.94 * exp(-10.2 * x * x), uSky.w);
  }
  v *= 1.0 + 0.44 * pool.z;
  v *= 1.0 - 0.44 * throat * (1.0 - gate);
  float glow = (0.6 + uExposure) * (1.0 - 0.41 * uLayer.y * uExposure);
  v += throat * gate * (0.13 + 0.43 * lit) * glow * (1.0 + 0.38 * pool.z);
  return vec2(19.5 * uLayer.x * d, v);
}
vec2 bank(vec3 p) {
  float r = bankRadius(p.xz);
  vec3 low = turned(vec3(p.x * 0.33 + uTime * 0.006, uTime * 0.007, p.z * 0.33));
  vec2 big = mix(nz(low), nz(low * 2.3 + 0.37), 0.36);
  float rim = 1.0 - smoothstep(0.95, 1.75, r + big.g - 0.5);
  if (rim <= 0.0) return vec2(0.0);
  vec3 q = p + vec3(uTime * 0.020, -uTime * 0.004, uTime * 0.012);
  float n = nz(turned(q * vec3(0.42, 0.64, 0.35)) + (big.g - 0.5) * 0.117).r;
  float rel = (-0.31 + 0.30 * (big.r - 0.4) - p.y) / 0.3 + (n - 0.5) * 1.6;
  float d = smoothstep(-0.19, 1.08, rel) * smoothstep(0.19, 0.81, n - 0.16 * (1.0 - rim)) * rim;
  d *= max(0.0, 1.0 - 1.2 * push(p.xz));
  return vec2(2.5 * uLayer.z * d, (0.063 + 0.153 * (1.0 - n)) * uExposure);
}

void main() {
  vec2 ndc = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  vec3 rd = normalize(unproject(ndc, 1.0) - uEye);
  float dy = abs(rd.y) < 1e-6 ? 1e-6 : rd.y;
  float z = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  vec3 hit = unproject(ndc, z * 2.0 - 1.0);
  float wall = z >= 1.0 ? 1e3 : distance(uEye, hit);
  // let the bank show through the dissolving skirt without punching
  // random holes in the depth buffer at a different pixel scale
  if (z < 1.0) {
    float gap = 1.0 - fade(hit.xz) * (1.0 - smoothstep(0.04, 0.30, -hit.y));
    wall += 2.6 * gap * sqrt(gap);
  }
  // the part of the ray over the slab and a little around it
  vec2 dir = mix(rd.xz, vec2(1e-6), lessThan(abs(rd.xz), vec2(1e-6)));
  vec2 lo = (BOX_MIN - uEye.xz) / dir, hi = (BOX_MAX - uEye.xz) / dir;
  vec3 mouth = uEye + rd * ((uArch.y - uEye.z) / dir.y);
  float gate = (1.0 - smoothstep(uArch.w - 0.006, uArch.w + 0.025, mouth.y))
    * (1.0 - smoothstep(0.77 - 0.74 * uLayer.y, 1.17 + 0.31 * uLayer.y, abs(mouth.x - uArch.x) / uArch.z));
  if (gate > 0.0 && uBase >= 0) {
    float open;
    burst(0, vec3(0.0), open);
    gate *= 1.0 - open;
  }
  vec2 mn = min(lo, hi), mx = max(lo, hi);
  float near = max(max(mn.x, mn.y), 0.0), far = min(min(mx.x, mx.y), wall);
  float j = mix(grain(gl_FragCoord.xy), 0.5, 0.32 * uLayer.y), T = 1.0, L = 0.0;
  vec2 top = (HI - uEye.y) / dy, bottom = (LO - uEye.y) / dy;
  vec2 start = max(vec2(near), min(top, bottom)), end = min(vec2(far), max(top, bottom));
  if (end.x > start.x) {
    float mass = 0.0, moment = 0.0, radiance = 0.0;
    float n = uSteps - ceil(0.25 * uSteps), dt = (end.x - start.x) / n;
    for (int i = 0; i < int(n); i++) {
      if (T < 0.022) break;
      vec3 p = uEye + rd * (start.x + (float(i) + j) * dt);
      vec2 fog = valley(p, gate);
      float al = 1.0 - exp(-fog.x * dt);
      mass += T * al;
      moment += T * al * (float(i) + j);
      radiance += T * al * fog.y;
      T *= 1.0 - al;
    }
    // one shadow and one strike probe at the optical centre of the sheet
    if (mass > 0.0001) {
      vec3 probe = uEye + rd * (start.x + dt * moment / mass);
      vec2 pass = airShadow(probe);
      float hard = min(1.0, uLight.x + uLight.y);
      float exposure = mix(1.0, 0.15 + 0.96 * pass.x, 0.14 + 0.86 * hard);
      radiance *= mix(exposure, 0.94, 0.64 * uLayer.y);
      if (uFlash.w > 0.0) radiance = mass * expose(radiance / mass, pass.y * 0.51 * electric(probe));
      L += radiance;
    }
  }
  // the lower bank is always behind the water for an eye above sea level
  if (end.y > start.y && T > 0.022) {
    float n = ceil(0.25 * uSteps), dt = (end.y - start.y) / n;
    for (int i = 0; i < int(n); i++) {
      vec3 p = uEye + rd * (start.y + (float(i) + mix(0.5, j, 0.21)) * dt);
      vec2 fog = bank(p);
      float rim = smoothstep(BOX_MIN.y, BOX_MIN.y + 0.35, p.z) * (1.0 - smoothstep(BOX_MAX.y - 0.38, BOX_MAX.y, p.z));
      float al = 1.0 - exp(-fog.x * dt * rim);
      L += T * al * fog.y;
      T *= 1.0 - al;
    }
  }
  o = vec4(vec3(min(L, 1.0 - T)), 1.0 - T) * (0.94 + 0.06 * uLayer.y) * uVeil
    * smoothstep(uPtr.w, uPtr.w + 0.14 * uRes.y, gl_FragCoord.y);
}`;

export const COMPOSITE_FS = `${HEAD}
uniform sampler2D uFog;
uniform vec4 uTitle;
in vec2 vUv;
out vec4 o;
void main() {
  // the last pass protects the title, even during the return stroke
  if (uTitle.y > 0.0) {
    vec2 uv = vUv * vec2(min(1.0, uTitle.y), 1.0 - max(0.0, uTitle.z));
    float a = (1.0 - smoothstep(uTitle.x, uTitle.y, uv.x)) * smoothstep(uTitle.z, uTitle.w, 1.0 - uv.y);
    o = vec4(0.88 * a);
    return;
  }
  vec4 c = texture(uFog, vUv);
  if (c.a < 0.002) discard;
  // half a grey level of noise hides the banding of a dark 8 bit gradient
  o = c + (grain(gl_FragCoord.xy) - 0.5) / 255.0;
}`;
