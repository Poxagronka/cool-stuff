import { HEAD, NOISE } from "./scene-glsl.js";
import { FLASH, PIN, SCREEN } from "./scene-weather-glsl.js";
import { LEADER } from "./scene-discharge.js";
import { CLOD, FUME, GRIT, STEAM } from "./scene-impact.js";
import { TITLE } from "./scene-coast.js";

export const ARC_VS = `${HEAD}${SCREEN}${PIN}
layout(location = 0) in vec4 aPoint;
layout(location = 1) in vec4 aTangent;
layout(location = 2) in vec4 aPhase;
uniform mat4 uVP;
uniform vec2 uView;
uniform vec4 uImpact, uMotion;
out vec3 vArc;
void main() {
  vec3 p = aPoint.xyz + aPhase.z * (uMotion.xyz + pin(uPins.z, uImpact.xyz));
  vec4 c = uVP * vec4(p, 1.0), d = uVP * vec4(aTangent.xyz, 0.0);
  vec2 slope = (d.xy * c.w - c.xy * d.w) * uView;
  vec2 side = vec2(-slope.y, slope.x) / max(length(slope), 0.00001);
  float charge = aTangent.w;
  float span = (1.39 + 12.3 * charge) * mix(0.69, 1.0, smoothstep(410.0, 960.0, uView.x));
  float t = uImpact.w;
  float front = floor(19.0 * aPhase.x) * (${LEADER} / 19.0);
  float leader = 0.105 * smoothstep(front, front + 0.082, t);
  float back = t - ${LEADER} - 0.057 * aPhase.y;
  float stroke = smoothstep(0.0, 0.093, back);
  float life = (aPhase.w < 0.5 ? 0.79 : 0.19 + 0.42 * charge);
  float cool = 1.0 - smoothstep(0.097, life, back);
  float light = mix(leader, 1.0, stroke) * cool * cool;
  float show = room(c) * smoothstep(0.0, 0.105, aPhase.z);
  c.xy += 2.0 * side * span * aPoint.w * c.w / uView;
  c.z -= 0.0016 * c.w;
  gl_Position = c;
  vArc = vec3(aPoint.w, charge, uMotion.w * light * show);
}`;

export const ARC_FS = `${HEAD}
in vec3 vArc;
out vec4 o;
void main() {
  float r = abs(vArc.x);
  float aa = clamp(fwidth(vArc.x) * 0.5, 0.012, 0.22);
  float width = mix(0.061, 0.147, smoothstep(0.21, 0.97, vArc.y));
  float core = 1.0 - smoothstep(width - aa, width + aa, r);
  float halo = exp(-4.3 * r * r) * (1.0 - r);
  float v = min(1.0, (core * 1.31 + 0.52 * halo) * vArc.y * 1.32) * vArc.z;
  o = vec4(v);
}`;

export const CHIP_VS = `${HEAD}${FLASH}${SCREEN}${PIN}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPlace;
layout(location = 2) in vec4 aShape;
layout(location = 3) in vec4 aLife;
uniform mat4 uVP;
uniform float uFocal, uDpr, uCoarse;
out vec2 vUv, vRoll;
flat out vec4 vChip, vLight;
flat out vec3 vLife;
void main() {
  float shape = aShape.w, turn = aShape.z, t = aLife.y;
  vec3 p = aPlace.xyz;
  bool rising = shape == ${STEAM}.0 || shape == ${FUME}.0;
  float held = rising || shape == 3.0 || shape == 4.0 || shape == 7.0 ? 1.0 : 1.0 - smoothstep(0.0, 0.32, t);
  if (held > 0.0) p += held * pin(aLife.w, p);
  vec4 c = uVP * vec4(p, 1.0);
  if (c.w <= 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float alpha = aPlace.w * room(c);
  // keep the full shade under the words, with a shorter falloff towards the first fir
  if (uHero.x >= 760.0) {
    vec2 uv = 0.5 + 0.5 * c.xy / c.w;
    float down = ((1.0 - uv.y) * uHero.y + uHero.w) / uHero.z;
    float page = 1.0 - smoothstep(${TITLE[0]}, ${TITLE[0]} + 0.08, uv.x);
    alpha *= 1.0 - 0.88 * page * smoothstep(${TITLE[2]}, ${TITLE[3]}, down);
  }
  vec2 size = aShape.xy * uFocal / c.w;
  vec2 d = aCorner * size;
  mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
  vUv = aCorner;
  vRoll = spin * aCorner;
  vLife = aLife.xyz;
  vLight = vec4(0.0);
  float flash = electric(p);
  if (shape == 0.0 || shape == 6.0 || shape == ${CLOD}.0) {
    if (shape == 6.0) {
      // project the velocity as well as the position. even a falling speck can fly towards the eye.
      vec4 v = uVP * vec4(aShape.yz, aLife.z, 0.0);
      vec2 trail = (v.xy - c.xy * (v.w / c.w)) * (0.5 * uHero.xy / c.w);
      float span = length(trail);
      vec2 axis = span > 0.001 ? trail / span : vec2(0.0, 1.0);
      spin = mat2(axis.y, -axis.x, axis);
      size.y = size.x + span;
    }
    // keep the light of a subpixel spark as it dies
    size *= uCoarse * uDpr;
    alpha *= min(1.0, size.x + 0.12);
    d = spin * (aCorner * max(vec2(1.0), size)) / uDpr;
    if (shape == 0.0) vLife.x = expose(vLife.x * (0.32 + 0.68 * uExposure), flash);
  } else if (shape == 7.0) {
    // a seam runs between two places on the same half of the split
    c += (0.5 + 0.5 * aCorner.y) * (uVP * vec4(aShape.yz, aLife.x, 0.0));
    d = vec2(aCorner.x * max(4.0 / uDpr, size.x), 0.0);
  } else if (shape == 3.0) {
    // shear about the root, so the flame cannot slip off the wood
    d.y += size.y;
    d.x += turn * d.y;
  } else {
    // a close beach can fill the frame. keep the drifting haze off the title.
    float limit = (rising ? 0.20 : shape == 2.0 || shape == 4.0 ? 0.23 : 0.14) * uHero.z;
    if (rising) d.y += 0.90 * size.y;
    d *= min(1.0, limit / max(0.001, max(size.x, size.y)));
    if (rising || shape == 2.0) d.x += turn * d.y;
    vec3 front = vec3(uVP[0].w, uVP[1].w, uVP[2].w);
    vec3 right = vec3(-front.z, 0.0, front.x);
    right /= max(length(right), 0.001);
    vec3 up = cross(right, front), bolt = uFlash.xyz - p;
    bolt /= max(length(bolt), 0.001);
    vLight = vec4(dot(right, uKey.xyz), dot(up, uKey.xyz), dot(right, bolt), dot(up, bolt));
    flash += 0.28 * uFlash.w;
  }
  c.xy += d * c.w / uHero.xy;
  float bias = shape == 3.0 || shape == 7.0 ? 0.005 : shape == 0.0 || shape == ${CLOD}.0 ? 0.0009 : 0.002;
  c.z -= bias * c.w;
  gl_Position = c;
  vChip = vec4(shape, alpha, flash, max(0.001, aShape.x * 0.056));
}`;

export const CHIP_FS = `${HEAD}${NOISE}${FLASH}
uniform sampler2D uDepth, uFog;
uniform mat4 uInv;
uniform vec4 uHero;
uniform float uDpr, uVeil;
in vec2 vUv, vRoll;
flat in vec4 vChip, vLight;
flat in vec3 vLife;
out vec4 o;

// the coarse folds roll with each expanding parcel. their slope lights the
// smaller curls from either sky, without another probe along each light.
vec2 smoke(vec2 d, float r) {
  float shape = vChip.x, lift = vLife.y, seed = vLife.z;
  bool rising = shape == ${STEAM}.0 || shape == ${FUME}.0;
  vec3 q = vec3(0.25 * vRoll, 0.073 * lift) + seed;
  if (rising) q.y += 0.23 * d.y - 0.32 * lift;
  vec2 fold = nz(q) - 0.5;
  vec2 fray = nz(2.81 * q + vec3(0.12 * fold, 0.093 * lift)) - 0.5;
  float h, body;
  if (rising) {
    // a narrow foot feeds the rolls. let the wind tear holes in the widening top.
    float up = 0.5 + 0.5 * d.y, fan = smoothstep(0.04, 0.73, up);
    float x = abs(d.x + (0.17 + 1.06 * up) * fold.r + 0.56 * up * fray.g);
    float neck = mix(0.34, 0.14, smoothstep(0.18, 1.62, lift));
    h = 1.0 - x / mix(neck, 0.84, fan) + (0.39 + 1.5 * fan) * fold.g + 0.91 * up * fray.r;
    body = smoothstep(-0.17, 0.81, h) * smoothstep(0.0, 0.09, up)
      * (1.0 - smoothstep(0.52 + 0.29 * fold.r, 1.0, up)) * (1.0 - smoothstep(0.68, 1.0, abs(d.x)));
  } else if (shape == 5.0 || shape == ${GRIT}.0) {
    // the ground shears dust into a low bank with soft ends, even in the last thin folds
    h = 0.82 - abs(d.y + 0.87 * fold.g + 0.43 * fray.r) + 0.93 * fold.r + 0.57 * fray.g;
    body = smoothstep(-0.16, 0.77, h) * (1.0 - smoothstep(0.24, 1.0, abs(d.x)))
      * (1.0 - smoothstep(0.58, 1.0, abs(d.y)));
  } else {
    vec2 edge = d + 0.39 * fold + 0.17 * fray;
    h = 1.0 - dot(edge, edge) + 0.46 * fold.g + 0.31 * fray.r;
    body = smoothstep(-0.02, 0.79, h) * (1.0 - smoothstep(0.54, 1.0, r));
  }
  body *= 0.84 + 0.53 * fold.r + 0.32 * fray.g;
  vec2 slope = vec2(dFdx(h), dFdy(h)) / max(0.0001, fwidth(d.x));
  vec2 n = -slope * inversesqrt(2.0 + dot(slope, slope));
  float lit = clamp(0.5 + 0.76 * dot(n, vLight.xy), 0.0, 1.0);
  float flash = vChip.z * (0.58 + 0.48 * dot(n, vLight.zw));
  // soot is dark against the bank. sky catches its folds above the trees.
  float high = smoothstep(0.22, 0.84, lift + 0.39 * d.y + 0.22 * fold.g);
  float rim = 1.0 - smoothstep(0.38, 0.88, h);
  float sky = shape == 5.0 || shape == ${STEAM}.0 ? 0.66 : mix(0.025, 0.63, high);
  if (shape == ${FUME}.0) sky *= 0.29;
  float v = (sky + 0.21 * fold.r + 0.13 * fray.g) * uExposure;
  v += (0.041 + 0.22 * high + 0.76 * rim) * lit * uKey.w;
  float below = vLife.x * (0.12 + 0.61 * rim - 0.11 * d.y);
  if (shape == ${GRIT}.0) return vec2(0.029 + 0.14 * max(0.0, v) + 0.041 * min(1.0, flash), body);
  return vec2(expose(max(0.024, v), below + flash), body);
}

// two streams rise at different speeds. a thin neck tears before the tip goes dark.
vec2 flame(vec2 d) {
  float y = d.y * 0.5 + 0.5, t = vLife.y, seed = vLife.z;
  vec3 q = vec3(0.21 * d.x, 0.33 * y - 0.52 * t, 0.077 * t) + seed;
  vec2 fold = nz(q) - 0.5, tear = nz(q * 2.71 + vec3(0.16 * fold, 0.21 * t)) - 0.5;
  float x = abs(d.x + (0.23 + y) * fold.r + 0.49 * y * tear.r);
  float width = 0.59 - 0.61 * y + (0.13 + 0.61 * y) * (fold.g + 0.62 * tear.g);
  float edge = width - x;
  float cover = smoothstep(-0.23, 0.13, edge) * smoothstep(0.0, 0.083, y)
    * (1.0 - smoothstep(0.63, 1.0, max(y, abs(d.x))));
  float core = smoothstep(-0.21, 0.29, edge + 0.13 - 0.59 * y);
  return vec2(0.38 + 0.62 * core, cover);
}

void main() {
  float shape = vChip.x, a = vChip.y, v = vLife.x;
  vec2 d = vUv;
  float r = dot(d, d);
  if (shape == 0.0 || shape == 6.0 || shape == ${CLOD}.0) {
    float side = abs(d.x) + 0.24 * d.y;
    if (shape == ${CLOD}.0) side = abs(d.x + 0.23 * d.y) + (0.43 + 0.31 * vLife.z) * abs(d.y);
    a *= 1.0 - smoothstep(0.57, 1.0, max(abs(d.y), side));
    if (shape != 6.0) v *= mix(0.52, 1.18, smoothstep(-0.3, 0.05, d.x + 0.31 * d.y));
    else a *= 0.34 + 0.66 * smoothstep(-1.0, 0.18, d.y);
  } else if (shape == 3.0) {
    vec2 fire = flame(d);
    v = fire.x;
    a *= fire.y;
  } else if (shape == 7.0) {
    vec2 chip = nz(vec3(d.y * 0.56, vLife.z, 0.38)) - 0.5;
    float line = abs(d.x + 0.64 * chip.x);
    float pulse = 0.77 + 0.19 * sin(3.1 * vLife.y + 9.0 * d.y + vLife.z);
    a *= (1.0 - smoothstep(0.8, 1.0, abs(d.y))) * smoothstep(-0.41, 0.08, chip.y);
    a *= (1.0 - smoothstep(0.12, 0.42, line)) * pulse + 0.31 * exp(-4.5 * line * line);
    v = 1.0;
  } else {
    vec2 uv = gl_FragCoord.xy / (uHero.xy * uDpr);
    // the lamp already sees the ground, the waves and the trees. convert a
    // small difference in device depth to distance at the sprite.
    float wall = textureLod(uDepth, uv, 0.0).r;
    float gap = 2.0 * (gl_FragCoord.z - wall) * uInv[2].w / (gl_FragCoord.w * gl_FragCoord.w);
    a *= smoothstep(0.0, vChip.w, gap);
    if (shape == 1.0) {
      a *= min(1.0, exp(-94.0 * r) + 0.64 * exp(-6.0 * r));
    } else if (shape == 4.0) {
      float fog = uLayer.x > 0.0 && uVeil > 0.0 ? textureLod(uFog, uv, 0.0).a : 0.0;
      a *= (0.63 + 0.64 * fog) * exp(-3.2 * r) * (1.0 - smoothstep(0.61, 1.0, r));
    } else {
      vec2 layer = smoke(d, r);
      v = layer.x;
      a *= layer.y;
    }
  }
  o = vec4(vec3(clamp(v, 0.0, 1.0)), 1.0) * clamp(a, 0.0, 1.0);
}`;
