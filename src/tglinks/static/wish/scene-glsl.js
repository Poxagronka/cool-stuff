// shaders of the land and the sea, with the wind, the pointer and the squall
// that move them. one light colour, every output is premultiplied.

export const WAKES = 8;

// the start of every shader, with plain white noise per pixel: an ordered
// pattern shows as ripples once the fog buffer is scaled up.
export const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
float grain(vec2 f) {
  vec3 p = fract(vec3(f.xyx) * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;

// what every part of the landscape shares.
export const PLACE = `
uniform sampler2D uMap;   // height, distance to the shore (sea +), valley, tone
uniform sampler3D uNoise;
uniform vec4 uBox;        // x0, z0, 1/w, 1/d
uniform float uTime;
uniform vec4 uSquall;     // wind 0..1, seconds since the big wave set out, flash, opening
vec2 nz(vec3 p) { return textureLod(uNoise, p, 0.0).rg; }
// the sides of the slab melt into the page, only its front is cut
float fade(vec2 p) {
  // the near corners go first, and the noise keeps the shore of the dark uneven
  float x = p.x + (nz(vec3(p * 0.8, 0.6)).r - 0.5) * 0.5, near = 0.35 * max(p.y, 0.0);
  return smoothstep(-1.3, -0.6, x - near) * (1.0 - smoothstep(1.1, 1.62, x + near));
}
vec4 land(vec2 p) { return textureLod(uMap, (p - uBox.xy) * uBox.zw, 0.0); }
// slow gaps of light between the shadows of the clouds
float shade(vec2 p) {
  float c = nz(vec3(p.x * 0.26 - uTime * 0.0045, uTime * 0.003, p.y * 0.34 + 0.4)).r;
  return mix(1.0 - 0.62 * smoothstep(0.42, 0.62, c), 1.15, uSquall.w) * (1.0 - 0.25 * uSquall.x) + uSquall.z * 0.7;
}
`;

const STIR = `
uniform vec4 uWake[${WAKES}];   // x, z, age, strength
uniform vec2 uWakeDir[${WAKES}];
`;

const VIEW = `
uniform mat4 uVP;
uniform float uGrow, uUnit, uDpr;
float grow(vec2 xz) { return smoothstep(0.0, 1.0, uGrow * 1.9 - length(xz - vec2(0.2, 0.0)) * 0.55); }
void sprite(float size, inout float a) {
  float s = size * uUnit * 0.0050 * 3.6 / gl_Position.w;
  // below one css pixel a point loses light and not size, or it would shimmer
  float px = max(s, uDpr);
  a *= min(1.0, s / px + 0.15);
  gl_PointSize = px;
}
`;

// crossing swells with sharp crests, a surf that follows the shore, the one big
// wave of a squall, and the rings the pointer leaves.
const SEA = `
${STIR}
const vec4 SWELL[6] = vec4[6](  // direction, wave number, amplitude
  vec4(-0.18, -0.98, 14.0, 0.0250), vec4(0.22, -0.97, 20.0, 0.0150), vec4(-0.45, -0.89, 31.0, 0.0070),
  vec4(0.44, -0.90, 47.0, 0.0036), vec4(-0.68, -0.73, 73.0, 0.0020), vec4(0.80, -0.60, 101.0, 0.0012));
vec3 swell(vec2 p, out float foam, out vec3 n, out float d) {
  d = max(land(p).g, 0.0);
  float wind = 1.0 + 0.5 * uSquall.x, open = smoothstep(0.0, 0.2, d);
  vec2 big = nz(vec3(p.x * 0.31 + uTime * 0.012, uTime * 0.010, p.y * 0.31 + uTime * 0.02));
  float set = (0.75 + 1.35 * smoothstep(0.3, 0.7, big.r)) * mix(0.3, 1.0, open) * wind;
  vec3 o = vec3(0.0);
  // how far a crest leans forward. more than this and the sheet cuts itself
  float fold = 0.0, lean = min(0.8, 0.85 / (1.47 * set + 0.01));
  n = vec3(0.0, 1.0, 0.0);
  for (int i = 0; i < 6; i++) {
    vec4 w = SWELL[i];
    float k = w.z, a = w.w * set;
    float ph = dot(w.xy, p) * k - sqrt(0.24 * k) * uTime + float(i) * 1.7 + (big.g - 0.5) * 3.2;
    float s = sin(ph), c = cos(ph);
    o += vec3(w.x * a * lean * c, a * s, w.y * a * lean * c);
    n.xz -= w.xy * k * a * c;
    n.y -= lean * k * a * s;
    fold += 0.85 * k * a * s;
  }
  // surf: the phase is the distance to the rock, so its lines bend with the coast
  float along = nz(vec3(p.x * 0.6, 0.2, p.y * 0.6 + uTime * 0.01)).r;
  float surf = pow(0.5 + 0.5 * sin(d * 34.0 + uTime * 2.1 + along * 9.0), 4.0) * exp(-d * 6.5);
  o.y += 0.032 * surf * wind * smoothstep(0.0, 0.03, d);
  foam = smoothstep(0.20, 0.80, fold) + surf * 1.1 + 0.75 * exp(-d * 34.0);
  // the big wave climbs as it nears, and is gone after it broke
  float at = 0.95 - uSquall.y * 0.52, r = (d - at) / (d > at ? 0.085 : 0.04);
  float mass = exp(-r * r) * step(0.0, uSquall.y) * smoothstep(-0.12, 0.1, at) * smoothstep(1.0, 0.55, at)
    * smoothstep(-0.75, -0.2, p.x);
  o.y += mass * (0.05 + 0.065 * (1.0 - clamp(at, 0.0, 1.0))) * (0.55 + 0.9 * big.r);
  foam += mass * smoothstep(0.55, 1.0, mass) * 0.85 + 0.35 * mass * step(0.0, r);
  for (int i = 0; i < ${WAKES}; i++) {
    vec4 w = uWake[i];
    if (w.w == 0.0) continue;
    float q = length(p - w.xy), front = (q - w.z * 0.24) / 0.07;
    float ring = exp(-front * front - 1.5 * w.z) * w.w;
    o.y += ring * 0.030 * sin(q * 60.0 - w.z * 14.0);
    foam += ring * 0.75;
  }
  n = normalize(n);
  return o;
}
// foam is torn by the noise into lace and long streaks down the wind
float lace(vec2 p, float foam) {
  float t = nz(vec3(p.x * 1.9, uTime * 0.03, p.y * 1.1 + uTime * 0.02)).r * 0.6 + nz(vec3(p * 4.7, uTime * 0.05)).g * 0.4;
  return clamp(foam * 1.15 - smoothstep(0.28, 0.72, t) * 0.66, 0.0, 1.0) + 0.24 * smoothstep(0.55, 0.70, t);
}
const vec3 SUN = vec3(-0.72, 0.5, 0.48);
`;

export const LAND_VS = `${HEAD}${VIEW}
layout(location = 0) in vec4 aPos; // place, 1 at the hem of the skirt
out vec3 vPos;
out float vHem;
void main() {
  vec3 p = aPos.xyz;
  float g = grow(p.xz);
  p.y = p.y * g - (1.0 - g) * 0.5 - aPos.w * 0.42;
  vPos = p;
  vHem = aPos.w;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const LAND_FS = `${HEAD}${PLACE}
in vec3 vPos;
in float vHem;
out vec4 o;
void main() {
  vec4 m = land(vPos.xz);
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  float steep = 1.0 - abs(n.y);
  // beds of rock that dip a little, and only show where the wall is bare
  float bed = sin((vPos.y + 0.06 * vPos.x + 0.05 * nz(vPos * 0.9).r) * 150.0) * 0.7 + 1.2 * (nz(vPos * vec3(6.0, 1.6, 6.0)).g - 0.5) * 2.0;
  float v = 0.022 + (0.46 + 0.22 * steep * (1.0 - smoothstep(0.3, 0.4, vPos.y))) * m.a * shade(vPos.xz);
  v *= 1.0 - 0.36 * smoothstep(0.4, 0.75, steep) * smoothstep(-0.2, 0.9, bed);
  // cracks and broken faces, or the wall hangs in smooth folds like a curtain
  vec2 b1 = nz(vPos * vec3(5.0, 3.1, 5.0) + 0.3), b2 = nz(vPos * vec3(11.0, 5.0, 11.0));
  float crack = smoothstep(0.0, 0.05, abs(b1.g - 0.5)) * smoothstep(0.0, 0.035, abs(b2.g - 0.5));
  v *= mix(1.0, (0.35 + 0.65 * crack) * (0.55 + 0.9 * b2.r), smoothstep(0.3, 0.6, steep));
  // wet and dark at the foot
  v *= 0.45 + 0.55 * smoothstep(0.0, 0.05, vPos.y);
  float hem = 1.0 - smoothstep(0.0, 1.0, vHem);
  v = mix(v, 0.03, step(0.001, vHem));
  // crumbles into grain. a see-through solid would still hold the fog back
  if (hem * fade(vPos.xz) <= grain(gl_FragCoord.xy)) discard;
  o = vec4(vec3(v), 1.0);
}`;

export const WATER_VS = `${HEAD}${VIEW}${PLACE}${SEA}
layout(location = 0) in vec4 aPos;
out vec2 vAt;
out vec3 vN;
out float vFoam, vHem, vY;
void main() {
  float foam, d;
  vec3 n, o = swell(aPos.xz, foam, n, d), p = aPos.xyz + o;
  float g = grow(aPos.xz);
  p.y = p.y * g - (1.0 - g) * 0.5 - aPos.w * 0.42;
  vAt = aPos.xz;
  vN = n;
  vFoam = foam;
  vHem = aPos.w;
  vY = o.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const WATER_FS = `${HEAD}${PLACE}${SEA}
uniform vec3 uEye;
in vec2 vAt;
in vec3 vN;
in float vFoam, vHem, vY;
out vec4 o;
void main() {
  // small chop the mesh is too coarse for
  vec2 c = nz(vec3(vAt * 3.1, uTime * 0.05)).rg - 0.5;
  vec3 n = normalize(vN + vec3(c.x, 0.0, c.y) * 0.55), s = normalize(SUN);
  vec3 e = normalize(uEye - vec3(vAt.x, vY, vAt.y));
  float sheen = pow(1.0 - max(dot(n, e), 0.0), 4.0), glint = pow(max(dot(reflect(-s, n), e), 0.0), 22.0);
  float light = shade(vAt);
  float spot = uSquall.w * exp(-dot(vAt - vec2(-0.05, 0.62), vAt - vec2(-0.05, 0.62)) * 7.0);
  float v = 0.022 + (0.30 * pow(max(dot(n, s), 0.0), 2.0) + 0.26 * sheen + 0.30 * glint) * light;
  v *= 0.35 + 0.75 * smoothstep(-0.035, 0.04, vY);
  v += 0.62 * lace(vAt, vFoam) * (0.45 + 0.55 * light) + spot * (0.20 + 0.9 * glint);
  float hem = 1.0 - smoothstep(0.0, 1.0, vHem);
  v = mix(v, 0.035, step(0.001, vHem) * 0.8);
  if (hem * fade(vAt) <= grain(gl_FragCoord.xy)) discard;
  o = vec4(vec3(min(v, 0.95)), 1.0);
}`;

export const ROCK_VS = `${HEAD}${VIEW}${PLACE}${STIR}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aMeta; // tone, random, size, depth on a cut side
out float vA;
void main() {
  float rnd = aMeta.y, hang = aMeta.w * 0.6375, g = grow(aPos.xz);
  vec3 p = aPos, o = vec3(0.0);
  p.y = p.y * g - (1.0 - g) * (0.5 - 1.1 * rnd) - hang;
  // the air answers the pointer like a damped spring: each wake is one push,
  // and a grain swings back through its impulse response
  for (int i = 0; i < ${WAKES}; i++) {
    vec4 w = uWake[i];
    if (w.w == 0.0) continue;
    vec2 d = p.xz - w.xy;
    float f = w.w * exp(-dot(d, d) * 34.0);
    if (f < 0.004) continue;
    float s = exp(-2.7 * w.z) * sin((5.0 + 2.5 * rnd) * w.z);
    o.xz += (d * 2.0 + uWakeDir[i] * 0.5) * f * s;
    o.y += f * abs(s) * 0.26;
  }
  // a squall lifts dust and snow off the crests
  o += vec3(0.10, 0.035, 0.02) * uSquall.x * step(0.93, rnd) * smoothstep(0.1, 0.5, p.y)
    * fract(uTime * 0.7 + rnd * 91.0);
  p += o * (0.1 + 0.9 * rnd * rnd);
  gl_Position = uVP * vec4(p, 1.0);
  // the solid is a little coarser than the points, so they stand off it
  gl_Position.z -= 0.0035 * gl_Position.w;
  float a = aMeta.x * mix(shade(aPos.xz), 1.0, step(0.001, hang)) * 1.5 * fade(aPos.xz);
  a *= mix(1.1, 0.72, clamp((gl_Position.w - 3.0) / 2.2, 0.0, 1.0));
  sprite(aMeta.z * 2.55 * 0.9, a);
  vA = min(1.0, a) * smoothstep(0.0, 0.25, g);
}`;

export const SEA_VS = `${HEAD}${VIEW}${PLACE}${SEA}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aMeta;
out float vA;
void main() {
  float foam, d, hang = aMeta.w * 0.6375, g = grow(aPos.xz);
  vec3 n, p = aPos + swell(aPos.xz, foam, n, d);
  p.y = p.y * g - (1.0 - g) * (0.5 - 1.1 * aMeta.y) - hang;
  float white = lace(aPos.xz, foam), light = shade(aPos.xz);
  // spindrift: the wind takes some of the foam off the crests
  p += vec3(0.012, 0.022, -0.02) * white * step(0.8, aMeta.y) * (0.4 + uSquall.x) * fract(uTime * 0.9 + aMeta.y * 57.0);
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.z -= 0.0035 * gl_Position.w;
  float slope = max(dot(n, normalize(SUN)), 0.0);
  vec2 q = aPos.xz - vec2(-0.05, 0.62);
  float a = (0.13 + 0.75 * slope * slope * slope) * (light + 1.6 * uSquall.w * exp(-dot(q, q) * 7.0)) + 0.95 * white * (0.5 + 0.5 * light);
  a *= (0.25 + 0.75 * smoothstep(-0.03, 0.035, p.y + hang)) * aMeta.x * 1.35;
  if (hang > 0.001) a = aMeta.x;
  a *= fade(aPos.xz);
  a *= mix(1.1, 0.7, clamp((gl_Position.w - 3.0) / 2.2, 0.0, 1.0));
  sprite((0.85 + 0.45 * white) * 1.0, a);
  vA = min(1.0, a) * smoothstep(0.0, 0.25, g);
}`;

export const POINT_FS = `${HEAD}
in float vA;
out vec4 o;
void main() { o = vec4(vA); }`;

// water thrown up where a wave meets the rock. every drop is a real shot: a
// speed at the start, then only gravity, and it is gone when it falls back.
export const SPRAY_VS = `${HEAD}${VIEW}${PLACE}
uniform vec4 uSpot[48];
uniform float uMist;
out float vA;
float h(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
void main() {
  float i = float(gl_VertexID), kind = mod(i, 48.0);
  vec4 s = uSpot[int(kind)];
  vec3 b = vec3(h(i), h(i + 311.7), h(i + 743.1));
  // the same beat as the surf, and every beat has its own strength
  float along = nz(vec3(s.x * 0.6, 0.2, s.y * 0.6 + uTime * 0.01)).r;
  float beat = (uTime * 2.1 + along * 9.0) / 6.2832 - 0.25 - b.x * 0.10;
  float age = fract(beat) / (2.1 / 6.2832), power = h(floor(beat) * 7.3 + kind);
  power = (0.25 + 0.75 * power * power) * (1.0 + 0.6 * uSquall.x);
  // drops of the big wave leave when it arrives, 1.75 s after it set out
  float hit = uSquall.y - 1.75 - 0.35 * b.x;
  if (hit > 0.0 && b.z > 0.25) { age = hit; power = 2.2 * smoothstep(-0.7, -0.1, s.x); }
  float up = (0.20 + 0.40 * b.y * b.y) * sqrt(power) * 1.25;
  vec2 side = vec2(-s.w, s.z) * (b.z - 0.5) * 0.24 + s.zw * (0.03 + 0.10 * b.x);
  s.xy += vec2(-s.w, s.z) * (h(i + 97.3) - 0.5) * 0.10;
  vec3 p = vec3(s.x, 0.03, s.y) + vec3(side.x, 0.0, side.y) * age * sqrt(power);
  p.y += up * age - 0.36 * age * age;
  p.x += 0.05 * age * age * (1.0 + 2.0 * uSquall.x);
  float life = up / 0.36;
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.z -= 0.004 * gl_Position.w;
  float a = step(age, life) * power * (1.0 - smoothstep(0.55, 1.0, age / life)) * step(0.5, abs(s.z) + abs(s.w)) * fade(s.xy);
  if (uMist > 0.5) {
    gl_PointSize = (0.05 + 0.11 * age) * uUnit * (0.7 + 0.6 * b.x) * 3.6 / gl_Position.w;
    vA = min(0.16, a * 0.12) * uGrow;
  } else {
    a *= 0.6;
    sprite(0.75 + 0.85 * b.x, a);
    vA = min(1.0, a) * uGrow;
  }
}`;

export const MIST_FS = `${HEAD}
in float vA;
out vec4 o;
void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  o = vec4(vA * (1.0 - smoothstep(0.0, 1.0, r)));
}`;

// motes come from the cpu in viewport pixels, each a little cube seen from its corner.
export const MOTE_VS = `${HEAD}
layout(location = 0) in vec4 aMote; // x, y, size, alpha
uniform vec2 uView;
uniform float uDpr;
out float vA;
void main() {
  gl_Position = vec4(aMote.x / uView.x * 2.0 - 1.0, 1.0 - aMote.y / uView.y * 2.0, 0.0, 1.0);
  gl_PointSize = aMote.z * uDpr;
  vA = aMote.w;
}`;

export const CUBE_FS = `${HEAD}
in float vA;
out vec4 o;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float x = abs(uv.x);
  if (max(x * 1.1547, abs(uv.y) + x * 0.57735) > 1.0) discard;
  o = vec4(vec3(uv.y < -x * 0.57735 ? 1.0 : uv.x < 0.0 ? 0.62 : 0.36), 1.0) * vA;
}`;
