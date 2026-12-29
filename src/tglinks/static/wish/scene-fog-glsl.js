// the vapour, marched through a noise volume: clouds over the range, a belt that
// the peaks stand out of, fog in the valley that drains to the sea, and the bank
// the whole slab floats on.
import { PLACE } from "./scene-glsl.js";

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
// plain white noise: an ordered pattern shows as ripples once the buffer is scaled up
float dither(vec2 f) {
  vec3 p = fract(vec3(f.xyx) * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;

const FBM = `
float fbm(vec3 p) {
  vec3 r = p * 2.03 + (nz(p * 1.3 + 0.5).g - 0.5) * 0.5;
  return nz(p).r * 0.56 + nz(r).r * 0.29 + nz(r * 2.07 + 0.67).r * 0.15;
}
`;

export const FOG_FS = `${HEAD}${PLACE}${FBM}
uniform sampler2D uDepth;
uniform mat4 uInv;
uniform vec2 uRes;
uniform vec3 uEye, uCell;
uniform float uSteps, uGrow;
uniform vec4 uPtr; // x, z, strength, the lowest row that is painted
out vec4 o;
const vec3 SUN = vec3(-0.62, 0.70, 0.35);

vec3 unproject(vec2 ndc, float z) {
  vec4 p = uInv * vec4(ndc, z, 1.0);
  return p.xyz / p.w;
}
float push(vec2 p) {
  vec2 d = p - uPtr.xy;
  return uPtr.z * exp(-dot(d, d) * 14.0);
}

// each layer: density at p, 'cheap' for the light probe
float deck(vec3 p, bool cheap) {
  vec2 c = (p.xz - vec2(0.25, -0.62)) / vec2(1.75, 0.62);
  if (dot(c, c) > 1.7) return 0.0;
  float t = uTime * 0.012;
  vec2 big = nz(vec3(p.x * 0.30 - t * 0.5, 0.3 + t * 0.2, p.z * 0.42));
  // the noise bites into the outline and the base, or the layer reads as a lid
  float rim = (1.0 - smoothstep(0.25, 0.95, dot(c, c) + (big.g - 0.5) * 1.5))
    * smoothstep(-1.45, -0.7, p.z + (big.r - 0.5) * 1.6);
  // stretched along the wind, so the edges tear into streaks
  vec3 q = vec3(p.x * 0.40 - t, p.y * 1.05, p.z * 0.62) + (big.g - 0.5) * 0.30;
  float n = cheap ? nz(q).r : fbm(q);
  float base = 0.76 + 0.24 * (big.g - 0.35);
  float lid = smoothstep(base, base + 0.09, p.y) * (1.0 - smoothstep(0.84, 1.08, p.y - (n - 0.5) * 0.45 - (big.r - 0.5) * 0.35));
  lid *= 1.0 - smoothstep(1.0, 1.2, p.y);
  float d = smoothstep(0.47, 0.70, n * 0.72 + big.r * 0.34 - 0.10 * uSquall.w) * lid * rim;
  // the cell that the voxels feed: it heaps up while a squall lasts
  vec3 e = (p - uCell) / vec3(0.34, 0.15, 0.24) / (1.0 + 0.35 * uSquall.x);
  float body = 1.0 - length(e) + (n - 0.5) * 2.4;
  return max(d * (1.0 - 0.8 * uSquall.w), smoothstep(0.05, 0.6, body) * (0.85 + 0.5 * uSquall.x) * (1.0 - 0.9 * uSquall.w));
}
float belt(vec3 p, bool cheap) {
  if (p.z > 0.0) return 0.0;
  float t = uTime * 0.010;
  vec2 big = nz(vec3(p.x * 0.36 - t, 0.71, p.z * 0.36 + t * 0.4));
  vec2 c = p.xz + (big.gr - 0.5) * vec2(1.1, 0.5);
  float rim = smoothstep(-1.5, -1.15, c.y) * (1.0 - smoothstep(-0.52, -0.18, c.y)) * smoothstep(-1.3, -0.7, c.x) * (1.0 - smoothstep(1.35, 1.8, c.x));
  if (rim <= 0.0) return 0.0;
  vec3 q = vec3(p.x * 0.62 - t * 1.6, p.y * 1.3 - t * 0.3, p.z * 0.62) + (big.g - 0.5) * 0.3;
  float n = cheap ? nz(q).r : fbm(q);
  float mid = 0.43 + 0.12 * (big.r - 0.5);
  float lid = 1.0 - smoothstep(0.02, 0.115, abs(p.y - mid) + (0.5 - n) * 0.10);
  return smoothstep(0.42, 0.62, n * 0.7 + big.r * 0.34) * lid * rim * 0.8;
}
float valley(vec3 p, bool cheap) {
  vec4 m = land(p.xz);
  if (m.b < 0.02) return 0.0;
  // it drains towards the mouth of the valley and out over the water
  vec3 q = p + vec3(0.030, 0.0, -0.012) * uTime;
  float k = push(p.xz);
  q.xz -= (p.xz - uPtr.xy) * k * 0.9;
  float w = nz(vec3(q.x * 0.5, uTime * 0.008, q.z * 0.5)).r;
  // the map ends with the slab, the fog must end before it
  m.b *= smoothstep(-1.5, -0.95, p.x + (w - 0.5) * 0.7) * (1.0 - smoothstep(1.4, 1.8, p.x));
  float n = cheap ? nz(q * vec3(0.7, 1.4, 0.7)).r : fbm(q * vec3(0.7, 1.4, 0.7) + (w - 0.5) * 0.3);
  float top = 0.075 + 0.28 * w * m.b;
  return smoothstep(0.0, 0.09, top - p.y + (n - 0.5) * 0.20) * m.b * smoothstep(0.26, 0.6, n) * 1.5 * max(0.0, 1.0 - 1.4 * k);
}
float bank(vec3 p, bool cheap) {
  float r = length((p.xz - vec2(0.15, 0.0)) * vec2(0.72, 0.9));
  vec2 big = nz(vec3(p.x * 0.33 + uTime * 0.006, uTime * 0.007, p.z * 0.33));
  float rim = 1.0 - smoothstep(0.95, 1.75, r + (big.g - 0.5) * 1.0);
  if (rim <= 0.0) return 0.0;
  vec3 q = p + vec3(uTime * 0.020, -uTime * 0.004, uTime * 0.012);
  float n = cheap ? nz(q * vec3(0.5, 1.1, 0.5)).r : fbm(q * vec3(0.5, 1.1, 0.5) + (big.g - 0.5) * 0.35);
  float rel = (-0.36 + 0.30 * (big.r - 0.4) - p.y) / 0.17 + (n - 0.5) * 2.6;
  return smoothstep(0.0, 1.0, rel) * smoothstep(0.32, 0.64, n) * rim * rim * max(0.0, 1.0 - 1.2 * push(p.xz));
}

float density(int k, vec3 p, bool cheap) {
  return k == 0 ? deck(p, cheap) : k == 1 ? belt(p, cheap) : k == 2 ? valley(p, cheap) : bank(p, cheap);
}

const vec4 LO = vec4(0.66, 0.22, -0.03, -0.80), HI = vec4(1.20, 0.60, 0.32, -0.18);
const vec4 THICK = vec4(7.5, 8.0, 10.0, 4.6), DARK = vec4(0.10, 0.12, 0.11, 0.07), LIT = vec4(1.0, 0.62, 0.50, 0.34);

void main() {
  vec2 ndc = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  vec3 rd = normalize(unproject(ndc, 1.0) - uEye);
  // the layers are taken from the top down, so the ray must go down
  rd.y = min(rd.y, -0.015);
  float z = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  float wall = z >= 1.0 ? 1e3 : distance(uEye, unproject(ndc, z * 2.0 - 1.0));
  // the part of the ray over the slab and a little around it
  vec2 lo = (vec2(-2.0, -1.55) - uEye.xz) / rd.xz, hi = (vec2(2.4, 1.6) - uEye.xz) / rd.xz;
  vec2 mn = min(lo, hi), mx = max(lo, hi);
  float near = max(max(mn.x, mn.y), 0.0), far = min(min(mx.x, mx.y), wall);
  float j = dither(gl_FragCoord.xy), T = 1.0, L = 0.0;
  vec3 sun = normalize(SUN);
  for (int k = 0; k < 4; k++) {
    float a = max(near, (HI[k] - uEye.y) / rd.y), b = min(far, (LO[k] - uEye.y) / rd.y);
    if (b <= a) continue;
    float n = uSteps * (k == 3 ? 0.8 : 1.0), dt = (b - a) / n;
    for (int i = 0; i < 24; i++) {
      if (float(i) >= n || T < 0.04) break;
      vec3 p = uEye + rd * (a + (float(i) + j) * dt);
      // melts before the end of the box, which would show as a straight cut
      float d = density(k, p, false) * smoothstep(-1.54, -1.2, p.z);
      if (d < 0.004) continue;
      float al = 1.0 - exp(-d * THICK[k] * dt);
      float lit = exp(-density(k, p + sun * 0.075, true) * 2.1);
      float v = DARK[k] + LIT[k] * lit * mix(0.75, 1.15, uSquall.w);
      if (k == 0) {
        // dark bases under lit tops, and one soft flash from inside the cell
        v *= mix(0.5, 1.0, smoothstep(0.76, 0.98, p.y)) * (1.0 - 0.25 * uSquall.x);
        vec3 e = p - uCell;
        v += uSquall.z * 0.7 * exp(-dot(e, e) * 14.0);
      } else v += uSquall.z * 0.12;
      L += T * al * v;
      T *= 1.0 - al;
    }
  }
  o = vec4(vec3(min(L, 1.0 - T)), 1.0 - T) * 0.94 * smoothstep(0.1, 0.9, uGrow)
    * smoothstep(uPtr.w, uPtr.w + 0.14 * uRes.y, gl_FragCoord.y);
}`;

export const COMPOSITE_FS = `${HEAD}
uniform sampler2D uFog;
in vec2 vUv;
out vec4 o;
void main() {
  vec4 c = texture(uFog, vUv);
  if (c.a < 0.002) discard;
  // half a grey level of noise hides the banding of a dark 8 bit gradient
  o = c + (dither(gl_FragCoord.xy) - 0.5) / 255.0;
}`;

// along the bottom of the viewport. very quiet, because text is read over it.
export const BANK_FS = `${HEAD}${PLACE}${FBM}
uniform float uAspect, uScroll, uAmount;
uniform vec4 uStir; // pointer in uv, strength
in vec2 vUv;
out vec4 o;
void main() {
  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  vec2 d = p - vec2(uStir.x * uAspect, uStir.y);
  float push = uStir.z * exp(-dot(d, d) * 22.0);
  p -= d * push * 0.7;
  vec3 q = vec3(p.x * 0.17 + uTime * 0.0035, p.y * 0.30 - uScroll * 0.05, uTime * 0.0045);
  float n = fbm(q + (nz(q * 0.6).g - 0.5) * 0.2);
  float h = 1.0 - smoothstep(0.0, 0.62, vUv.y);
  float a = smoothstep(0.34, 0.72, n + 0.16 * h) * h * uAmount * (1.0 - 0.75 * push);
  a += (dither(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(vec3(0.86), 1.0) * max(a, 0.0);
}`;
