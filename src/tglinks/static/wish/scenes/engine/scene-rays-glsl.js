import { PIN } from "./scene-weather-glsl.js";
import { VAULT } from "./scene-coast.js";
import { AWAY } from "./scene-away.js";

export const SHADOW = `
uniform sampler2D uWorld;
uniform float uQuality;
${AWAY}

vec4 readWorld(vec2 p) {
  vec4 v = textureLod(uWorld, (p - uBox.xy) * uBox.zw, 0.0);
  return vec4(uHeights.x + v.r * uHeights.y, v.g * uHeights.z, v.ba);
}

${VAULT}
// a broken number of steps gives the last one that much weight
float visibility(vec3 p, vec3 delta, float softness, float steps) {
  float len = length(delta);
  vec3 dir = delta / max(len, 0.0001);
  float span = min(1.46, len * 0.974);
  float at = crossing(p, dir), vis = 1.0;
  if (at > 0.015 && at < span) {
    float w = 0.008 + softness * at;
    vis = smoothstep(-w, w, vault(p + dir * at) + 0.004);
    if (vis < 1.0) vis = max(flown(uArch.xy), vis);
  }
  for (int i = 0; i < 9; i++) {
    float part = steps - float(i);
    if (part <= 0.0 || vis < 0.022) break;
    float t = min(1.0, (float(i) + 0.71) / steps);
    float s = span * t * (0.18 + 0.82 * t);
    vec3 q = p + s * dir;
    if (q.y > uCell.y + 0.07 && dir.y > 0.0) break;
    vec2 grid = (q.xz - uBox.xy) * uBox.zw;
    if (any(greaterThan(abs(grid - 0.5), vec2(0.5)))) break;
    vec4 h = readWorld(q.xz);
    float w = 0.006 + s * softness;
    float y = q.y + 0.011;
    float low = min(vis, smoothstep(-w, w, y - h.r));
    // the ray starts above the ground, so the ground does not shade itself. a canopy counts from the ground
    low = min(low, 1.0 - 0.81 * smoothstep(0.004, 0.02, h.g) * smoothstep(-w, w, h.g - y + 0.026));
    vis = mix(vis, low, min(1.0, part));
  }
  return vis;
}
float keyShadow(vec3 p, float steps) {
  if (uKey.w <= 0.0) return 1.0;
  float vis = visibility(p, uKey.xyz * 1.39, mix(0.015, 0.104, uCloud.x), steps);
  return mix(1.0, vis, uKey.w / uExposure);
}
// air uses one occlusion ray to the lower channel and one to the sky
// at each occupied layer, never one march per density sample.
vec2 airShadow(vec3 p) {
  float n = 3.0 + 3.0 * uQuality;
  float lamp = 1.0;
  if (uFlash.w > 0.0)
    lamp = visibility(p, mix(uLine[0].xyz, uLine[1].xyz, 0.59) - p, 0.07, n);
  return vec2(0.39 + 0.61 * keyShadow(p, n), 0.14 + 0.86 * lamp);
}
`;

const STROKE = `${PIN}
vec3 shift;
vec3 conductor(int i) {
  return uLine[i].xyz + shift * (1.0 - float(i) / 3.0);
}

float lightning(vec3 p, vec3 n) {
  if (uFlash.w <= 0.0) return 0.0;
  float total = 0.0;
  float count = 2.0 + uQuality * 2.0;
  for (int i = 0; i < 4; i++) {
    float part = min(1.0, count - float(i));
    if (part <= 0.0) break;
    vec3 d = conductor(i) - p;
    float lambert = max(0.0, dot(n, d) * inversesqrt(dot(d, d) + 0.0004));
    float steps = 4.0 + 5.0 * uQuality - float(i);
    float light = visibility(p, d, 0.036 + 0.021 * float(i), steps);
    total += part * energy(d, i) * (0.067 + (0.22 + 0.79 * lambert) * light);
  }
  return total * uFlash.w;
}

// distance to the finite reflected ray measured in the plane
// perpendicular to it. each segment joins two actual channel samples.
float silver(vec3 p, vec3 rd, float stop) {
  if (uFlash.w <= 0.0) return 0.0;
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    vec3 a = conductor(i) - p, b = conductor(i + 1) - conductor(i);
    vec3 u = a - rd * dot(a, rd), v = b - rd * dot(b, rd);
    float t = clamp(-dot(u, v) / max(0.00001, dot(v, v)), 0.0, 1.0);
    float s = dot(a + b * t, rd);
    float w = 0.015 + 0.061 * max(0.0, s);
    float mask = smoothstep(0.0, 0.03, s) * (1.0 - smoothstep(stop - 0.08, stop + 0.04, s));
    vec3 gap = u + v * t;
    sum += mask * exp(-dot(gap, gap) / (w * w)) * (2.1 - 0.32 * float(i));
  }
  return sum * uFlash.w;
}
`;

const MIRROR = `
float reflection(vec3 p, vec3 n, vec3 eye, float wet) {
  vec3 rd = reflect(-eye, n);
  float stop = 2.1, value = 0.0, cover = 0.0;
  float arch = crossing(p, rd);
  if (arch > 0.026 && arch < 1.45) {
    cover = 1.0 - smoothstep(-0.011, 0.013, vault(p + rd * arch));
    if (cover > 0.0) cover *= 1.0 - flown(uArch.xy);
    if (cover > 0.0) { stop = mix(stop, arch, cover); value = 0.049; }
  }
  float steps = 3.0 + 5.0 * uQuality;
  for (int i = 0; i < 8; i++) {
    float part = steps - float(i);
    if (part <= 0.0) break;
    float t = min(1.0, (float(i) + 0.97) / steps);
    float s = 1.34 * t * t + 0.019;
    vec3 q = p + rd * s;
    if (s >= stop || q.y > uCell.y + 0.07) break;
    vec4 h = readWorld(q.xz);
    float top = h.g > 0.01 ? max(h.r, h.g) : h.r;
    // the map keeps heights in steps of 5 mm: the first step must not hit the ground it left
    float hit = smoothstep(-0.002 - 0.012 * smoothstep(0.04, 0.16, s), 0.038 + 0.056 * s, top - q.y);
    vec2 uv = (q.xz - uBox.xy) * uBox.zw;
    vec2 rim = min(uv, 1.0 - uv);
    hit *= min(1.0, part) * smoothstep(0.0, 0.063, min(rim.x, rim.y)) * (1.0 - smoothstep(1.02, 1.39, s));
    value = mix(value, 0.027 + 0.075 * h.b + 0.16 * h.a, hit);
    cover += hit * (1.0 - cover);
    stop = mix(stop, s, hit);
    if (hit > 0.95) break;
  }
  vec3 above = p + rd * clamp((uCell.y - p.y) / max(rd.y, 0.13), 0.0, 2.55);
  vec2 cloud = ceilingField(above);
  float horizon = 1.0 - smoothstep(0.0, 0.47, abs(rd.y));
  float sky = ambientSky() * (0.17 + uCloud.x * (0.26 * cloud.r + 0.21 * cloud.g));
  sky += 0.46 * horizon * uSky.y;
  sky += electric(above) * smoothstep(0.23, 0.7, cloud.r) * 0.87;
  float disk = pow(max(0.0, dot(rd, uKey.xyz)), 68.0);
  sky += disk * uKey.w * (0.96 + 2.26 * uLight.z);
  float env = mix(sky * smoothstep(-0.24, 0.45, rd.y), value * ambientSky(), cover);
  float fresnel = 0.15 + 0.69 * pow(1.0 - clamp(dot(eye, n), 0.0, 1.0), 4.0);
  return wet * fresnel * (env + silver(p, rd, stop));
}
`;

export const RAYS = `
uniform sampler2D uDepth, uNormal;
uniform mat4 uInv;
uniform vec3 uEye;
in vec2 vUv;
out vec4 o;
${SHADOW}${STROKE}${MIRROR}
void drawRays() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  float z = texelFetch(uDepth, pixel, 0).r;
  if (z >= 1.0) { o = vec4(0.0); return; }
  vec4 g = texelFetch(uNormal, pixel, 0);
  if (g.a <= 0.001) { o = vec4(0.0); return; }
  vec4 clip = uInv * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  vec3 p = clip.xyz / clip.w;
  vec3 n = normalize(2.0 * g.xyz - 1.0);
  vec3 eye = normalize(uEye - p);
  vec3 origin = p + 0.015 * n;
  vec4 world = readWorld(p.xz);
  float sky = mix(0.43, 1.0, world.b);
  sky = mix(sky, 0.96, smoothstep(0.056, 0.23, p.y - world.r));
  float open = smoothstep(0.0, 0.124, vault(p + vec3(0.0, 0.085, 0.0)));
  if (open < 1.0) open = max(flown(uArch.xy), open);
  sky *= 0.51 + 0.49 * open;
  float key = keyShadow(origin, 3.0 + 6.0 * uQuality);
  vec2 d = vec2(0.057, 0.031);
  float bounce = 0.5 * (readWorld(p.xz + d).a + readWorld(p.xz - d).a);
  // reserve crisp shadows for a visible sun. the same horizon still
  // occludes diffuse skylight under a closed ceiling.
  float hard = hardness();
  float direct = mix(1.0, key, 0.16 + 0.76 * hard) * mix(1.0, sky, 0.54);
  direct *= 1.0 + 0.038 * ambientSky();
  if (uFlash.w > 0.0) shift = pin(uPin, uImpact.xyz);
  float bolt = lightning(origin, n);
  float wetness = max(uFall.x, uRain);
  float wet = g.a > 0.8 ? 1.0 : g.a > 0.48 ? 0.44 + 0.30 * wetness : g.a > 0.2 ? 0.39 * wetness : 0.0;
  float mirror = wet > 0.0 ? reflection(origin, n, eye, wet) : 0.0;
  float fill = 0.067 * bounce * ambientSky() * (1.0 - 0.66 * direct);
  o = vec4(direct, bolt * 0.56, mirror + fill, (z - 0.49) * 2.0);
}`;
