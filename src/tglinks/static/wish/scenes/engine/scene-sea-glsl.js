import { HEAD, PLACE, SPRITE, VIEW } from "./scene-glsl.js";
import { SHAPE, SHORE } from "./scene-coast.js";
import { RIPPLES } from "./scene-rain-glsl.js";
import { TRACES } from "./scene-weather-glsl.js";
import { POINT_LIGHT, RECEIVE, worldPass } from "./scene-light-glsl.js";
import { WAVES } from "./scene-waves.js";
import { GRAINS, SHARDS } from "./scene-landing-glsl.js";
import { DUST, FLY } from "./scene-scatter.js";

const SURFACE = `
float pathLight(vec2 p) {
  if (uLight.z == 0.0) return 0.0;
  vec2 q = p - uArch.xy;
  q.x += 0.19 * uLight.y + 0.11 * uLight.x;
  float x = (q.x - q.y * (0.19 - 0.29 * uLight.y)) / (uArch.z * 0.79 + 0.24 * max(0.0, q.y));
  return uLight.z * exp(-1.57 * x * x - 0.42 * q.y * q.y);
}
// warp the moving surface in both directions before breaking the reflection
// into separate pieces. the axes of the two scales don't line up.
vec2 glints(vec2 p, vec3 n, float y, float sheet) {
  float t = uTime;
  vec2 q = p + vec2(0.019, 0.082) * t + n.xz * vec2(0.018, 0.012) + vec2(0.0, y * 0.26);
  vec2 drift = nz(vec3(q * vec2(0.83, 1.24), t * 0.043)) - 0.5;
  q += vec2(0.051, 0.081) * drift;
  vec2 a = nz(vec3(2.4 * q.x + 0.66 * q.y, 4.57 * q.y - 0.83 * q.x, 1.17 * q.x + 0.064 * t));
  vec2 b = nz(vec3(4.83 * q.x - 2.4 * q.y, 8.3 * q.y + 1.13 * q.x, 1.93 * q.y - 0.061 * t));
  float sky = a.r * 0.52 + b.g * 0.34 + 0.14 * a.g + drift.r * 0.21;
  float broken = smoothstep(0.46, 0.79, sky) * smoothstep(0.14, 0.64, a.g + 0.19 * b.r);
  float far = 0.37 + 0.63 * smoothstep(-0.15, 0.52, p.y);
  return vec2(broken * far, a.g * b.r) * (1.0 - 0.34 * sheet);
}
// narrow specular peaks on small, wind-aligned facets. the half vector
// selects which faces can catch the sun as each swell turns.
float sparks(vec2 p, vec3 n, vec3 e, vec2 c, float path) {
  vec2 q = vec2(p.x + p.y * 0.21, p.y - p.x * 0.12) + 0.008 * c;
  vec2 facet = nz(vec3(q * vec2(8.7, 23.0), 0.23 * uTime)) - 0.5;
  vec2 slope = n.xz + facet * vec2(0.94, 1.23) + 0.31 * c;
  vec2 error = slope - normalize(e + uKey.xyz).xz;
  float focus = exp(-dot(error, error) * mix(245.0, 94.0, path));
  return focus * (0.32 + 1.17 * path) * smoothstep(0.03, 0.56, dot(n, e));
}
float lace(vec2 p, float foam) {
  if (foam < 0.026) return 0.0;
  vec2 q = vec2(p.x - 0.027 * uTime, p.y + 0.23 * p.x + 0.087 * uTime);
  vec2 eddy = nz(vec3(q * vec2(1.37, 2.85), uTime * 0.046));
  q += 0.039 * (eddy - 0.5);
  vec2 tuft = nz(vec3(q.x * 5.2 + q.y, q.y * 7.6, uTime * 0.068 + q.x));
  float froth = min(foam, 1.26) + (eddy.g - 0.51) * 0.86 + (tuft.r - 0.48) * 0.64;
  float holes = smoothstep(0.35, 0.79, tuft.g * 0.66 + eddy.r * 0.52);
  return smoothstep(0.05, 0.35, foam) * smoothstep(0.23, 0.87, froth)
    * (0.53 + 0.48 * holes) * (0.67 + 0.33 * tuft.r);
}
float fringe(vec2 p, float back) {
  vec2 v = nz(vec3(p.x * 5.2 + 1.9 * p.y, back * 5.1, uTime * 0.047));
  float edge = 1.0 - smoothstep(0.001, 0.007 + 0.006 * v.r, back);
  float veil = exp(-back * 38.0) * smoothstep(0.49, 0.8, v.g);
  float thread = smoothstep(0.61, 0.88, v.r + 0.19 * v.g) * exp(-back * 19.0);
  return min(1.0, 0.47 + uSea.y) * (edge * (0.65 + 0.34 * v.g) + 0.46 * veil + 0.33 * uSea.z * thread);
}
`;

const SURF = `${HEAD}${PLACE}${SHORE}${WAVES.glsl}`;
export const WORLD_FS = worldPass(SURF);

export const WATER_VS = `${SURF}${VIEW}${FLY}${SHARDS}
layout(location = 0) in vec4 aPos;
out vec2 vAt;
out vec3 vN;
out float vFoam, vHem, vY, vGas;
void main() {
  float foam, back;
  vec3 n, o = swell(aPos.xz, foam, n, back), p = aPos.xyz + o;
  float g = edgeWeight(aPos.xz);
  p.y = p.y * g - (1.0 - g) * 0.5 - aPos.w * float(${SHAPE.hem});
  vAt = aPos.xz;
  vN = n;
  vFoam = foam;
  vHem = aPos.w;
  vY = o.y;
  vec3 home = vec3(aPos.x, -aPos.w * float(${SHAPE.hem}), aPos.z);
  vec3 at = p + burst(gl_VertexID / 3, home, vGas);
  gl_Position = uVP * vec4(at, 1.0);
  if (uFlight >= 0.0) landShard(at, home, true, vGas);
}`;

export const WATER_FS = `${HEAD}${DUST}${PLACE}${SHORE}${SURFACE}${RIPPLES}${RECEIVE}${TRACES}
uniform vec3 uEye;
uniform bool uDepthOnly;
in vec2 vAt;
in vec3 vN;
in float vFoam, vHem, vY;
out vec4 o;
void main() {
  vec2 p = vAt;
  float rag = vHem > 0.0 ? nz(vec3(p.x * 0.72, vHem * 0.69, p.y)).g : 0.5;
  float hem = 1.0 - smoothstep(0.0, 0.53 + 0.44 * rag, vHem);
  float cover = hem * fade(p);
  if (cover < 0.004 || (vGas > 0.0 && crumbled())) discard;
  float sand = sandy(p), sheet = 0.0, back = 1.0;
  float g = sand > 0.0 ? land(p).g : 1.0;
  vec4 f = vec4(0.0);
  if (g < 0.24) {
    f = reef(p);
    back = wash(p, -g, sand, f.r).x + g;
    if (back < 0.0) discard;
    sheet = smoothstep(0.11, 0.62, sand) * (1.0 - smoothstep(0.007, 0.14, g));
  }
  if (uDepthOnly) { o = vec4(0.5 + 0.5 * normalize(vN), vHem > 0.0 ? 0.0 : 1.0); return; }
  vec3 ray = incoming();
  vec3 pos = vec3(p.x, vY, p.y);
  if (vGas > 0.6) {
    o = vec4(vec3(dusty(0.02 + 0.2 * shade(pos) * ray.r * (1.0 - 0.55 * uFall.z) + ray.g)), 1.0) * cover;
    return;
  }
  vec3 e = normalize(uEye - pos);
  vec2 c = nz(vec3(p.x * 1.4 - uTime * 0.027, (p.y + 0.19 * p.x) * 5.7 + uTime * 0.19, uTime * 0.044)) - 0.5;
  vec3 n = normalize(vN + (0.24 + 0.76 * uSea.x) * vec3(c.x * 0.31, 0.0, c.y * 0.58));
  float mirror = clamp(reflect(-e, n).y, 0.0, 1.0);
  float sheen = pow(1.0 - clamp(dot(n, e), 0.0, 1.0), 4.0);
  float glint = pow(max(dot(reflect(-uKey.xyz, n), e), 0.0), 38.0);
  float light = shade(pos) * mix(0.44, 1.0, ray.r);
  float v = 0.012 + (0.17 * mirror * mirror + 0.13 * sheen + (0.52 - 0.43 * uLight.x) * glint) * light;
  v *= 0.51 + 0.60 * smoothstep(-0.04, 0.034, vY);
  vec2 glitter = glints(p, n, vY, sheet);
  float streak = glitter.x * smoothstep(0.05, 0.67, mirror);
  if (uLight.z > 0.0) {
    float slit = smoothstep(0.31, 0.87, dot(n, normalize(e + uKey.xyz)) + (glitter.y - 0.44) * 0.37);
    float silver = (0.029 + 0.29 * glitter.y + 1.08 * glitter.x) * slit;
    float path = pathLight(p + c * 0.092);
    v += path * (silver + 0.45 * glint) * (1.0 - 0.71 * uLight.x);
    if (uLight.x > 0.0) v += uLight.x * sparks(p, n, e, c, min(1.0, path * 3.8));
  }
  vec2 bay = p - uArch.xy;
  if (bay.y < 0.0) {
    float cove = (1.0 - smoothstep(0.62, 1.04, abs(acrossArch(bay)))) * smoothstep(0.0, 0.09, -bay.y);
    v += cove * (light * (0.18 + 0.23 * glitter.y + 0.36 * streak) + 0.32 * uLift);
  }
  float still = 1.0 - smoothstep(0.1, 0.48, uSea.x);
  v += still * (0.012 + 0.035 * glitter.y + 0.062 * glitter.x);
  v *= 1.0 - 0.55 * uFall.z;
  if (uRain > 0.0 && vHem == 0.0) v += uRain * (1.0 - 0.79 * uFall.w) * (0.23 + 0.38 * light) * rings(p);
  float line = sheet > 0.0 ? fringe(p, back) * sheet : 0.0;
  float froth = max(lace(p, vFoam), max(line, f.g * (0.34 + 0.55 * glitter.y)));
  float depth = smoothstep(0.0, 0.136, back);
  float glass = (0.053 + 0.33 * light + 0.18 * glitter.y + 0.39 * glitter.x);
  v = mix(v, glass, sheet);
  // premultiplied water over the actual damp sand. bubbles stay opaque.
  float transmission = sheet * (0.84 - 0.15 * uSea.z - 0.25 * depth - 0.29 * glitter.x);
  float alpha = 1.0 - transmission * (1.0 - smoothstep(0.0, 0.72, froth));
  v += 0.78 * froth * (0.53 + 0.51 * light + uLift);
  float flash = ray.g * (0.63 + 0.39 * streak + 0.42 * froth);
  float reflection = ray.b * (0.43 + 0.82 * glitter.y) * (1.0 - 0.68 * froth);
  for (int i = 0; i < 2; i++) {
    if (uKinds[i] != 3.0) continue;
    vec4 hit = uTrace[i];
    float r = length(p - hit.xz);
    float pulse = smoothstep(0.0, 0.135, hit.w);
    float ring = (r - 0.055 - hit.w * 0.25) / (0.011 + 0.016 * hit.w);
    float glow = exp(-31.0 * r * r - 2.0 * hit.w);
    flash += uStrength[i] * pulse * (1.77 * glow + exp(-ring * ring - 1.04 * hit.w) * (0.42 + glitter.y));
  }
  v = expose(v + reflection * (0.21 + 0.44 * uRain + 0.35 * uFlash.w), flash);
  v += uSquall.z * exp(-dot(p, p) * 3.0) * (0.12 + glint);
  v = mix(v, 0.023 + 0.024 * rag, smoothstep(0.0, 0.092, vHem));
  o = vec4(vec3(min(dusty(v), 0.97)) * alpha, alpha) * cover;
}`;

export const SEA_VS = `${SURF}${VIEW}${SPRITE}${FLY}${SURFACE}${POINT_LIGHT}${GRAINS}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aMeta;
out float vA;
void main() {
  float left = 0.0; bool lead;
  if (uFlight >= 0.0 && airborne(aPos, aMeta.y, true, left, lead)) return;
  float foam, back, hang = aMeta.w * 0.6375, g = edgeWeight(aPos.xz);
  vec3 n, p = aPos + swell(aPos.xz, foam, n, back);
  p.y = p.y * g - (1.0 - g) * (0.5 - 1.1 * aMeta.y) - hang;
  float white = lace(aPos.xz, foam);
  if (back < 0.14 && back >= 0.0) white = max(white, fringe(aPos.xz, back));
  float lifted = step(0.76, aMeta.y) * white * smoothstep(0.21, 0.43, back);
  float t = fract(uTime * 0.87 + aMeta.y * 57.0);
  p += lifted * (0.63 + uSquall.x) * vec3(0.049 * t, 0.105 * t * (1.0 - t), -0.033 * t);
  if (hang > 0.001) {
    // a diffuse fringe stands clear of the coarser skirt, even as it folds
    vec2 drift = nz(vec3(aPos.x * 1.26, hang * 1.7, uTime * 0.018)) - 0.5;
    float f = smoothstep(0.0, 0.14, hang);
    p.x += (0.091 * drift.x + 0.044 * (aMeta.y - 0.5)) * f;
    p.z += (0.024 + 0.034 * drift.y) * f;
  }
  float gas, y = p.y + hang;
  p += fly(gl_VertexID, gas);
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.z -= 0.0027 * gl_Position.w;
  vec3 ray = pointLight(gl_Position);
  float light = shade(p) * mix(0.44, 1.0, ray.r);
  float slope = max(dot(n, uKey.xyz), 0.0);
  float a = (0.04 + 0.49 * slope * slope * slope) * light * (1.0 - 0.72 * uLight.x) + white * (0.52 + 0.41 * light + uLift);
  a += (0.57 * pathLight(aPos.xz) * aMeta.y + 0.86 * ray.g) * (0.13 + slope);
  a *= (0.25 + 0.75 * smoothstep(-0.03, 0.036, y)) * aMeta.x * 1.15;
  if (back < 0.28) a *= 0.33 + 0.67 * min(1.0, white);
  if (hang > 0.001) a = aMeta.x * (0.16 + 0.57 * uKey.w) * (1.0 - smoothstep(0.08, 0.44, hang));
  a *= fade(aPos.xz) * step(0.0, back) * (1.0 - 0.55 * uFall.z);
  if (uFlash.w > 0.0 && gas > 0.0) a += 0.38 * gas * electric(p);
  a *= 1.0 - 0.5 * gas;
  sprite((0.69 + 0.43 * white) * (1.0 - 0.2 * gas), a);
  vA = min(1.0, a) * smoothstep(0.0, 0.25, g);
  if (left > 0.0) landPoint(aPos, aMeta.y, left, lead, vA);
}`;
