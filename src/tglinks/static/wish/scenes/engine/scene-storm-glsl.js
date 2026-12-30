import { AIR, HEAD, SPRITE } from "./scene-glsl.js";
import { PIN, SCREEN, TRACES } from "./scene-weather-glsl.js";
import { LEADER } from "./scene-discharge.js";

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

export const CHIP_VS = `${HEAD}${SPRITE}${AIR}${TRACES}${SCREEN}${PIN}
uniform mat4 uVP;
uniform vec4 uSmoke;
flat out vec4 vChip;
// the wound of a split fir: thin smoke and a few sparks, each grain again and again
void smoulder() {
  float id = float(gl_VertexID), age = uSmoke.w;
  float a = grain(vec2(id, 5.31)), b = grain(vec2(3.9, id)), c = grain(vec2(id, 27.7));
  bool smoke = b < 0.17;
  float t = age - 3.7 * c, life = smoke ? 2.9 : 0.62 + 0.5 * a;
  if (b > 0.29 || t < 0.0) return;
  t = mod(t, 3.7);
  if (t >= life) return;
  float alpha = smoothstep(0.0, 0.16, t / life) * (1.0 - smoothstep(0.4, 1.0, t / life));
  alpha *= smoothstep(0.3, 2.6, age) * (1.0 - smoothstep(8.0, 14.0, age));
  vec3 p = uSmoke.xyz + 0.016 * vec3(a - 0.5, 1.4 * c, 0.0);
  if (smoke) {
    p.x += (0.021 + 0.055 * uWind.x) * t + 0.011 * t * sin(t * 3.7 + a * 6.0);
    p.y += t * (0.058 + 0.026 * a);
  } else p += vec3((a - 0.5) * 0.09 + 0.05 * uWind.x, 0.11 + 0.07 * c, 0.02) * t - vec3(0.0, 0.12 * t * t, 0.0);
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.z -= 0.0018 * gl_Position.w;
  alpha *= part(gl_VertexID) * room(gl_Position) * (smoke ? 0.15 : 0.8);
  if (smoke) gl_PointSize = (0.026 + 0.05 * t) * uUnit * 3.6 / gl_Position.w;
  else sprite(0.62 + 0.5 * c, alpha);
  vChip = vec4(smoke ? 0.72 : 1.0, min(1.0, alpha), smoke ? 2.0 : 0.0, 0.0);
}
void main() {
  int slot = gl_InstanceID;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 1.0;
  vChip = vec4(0.0);
  if (slot == 2) {
    if (uSmoke.w > 0.0) smoulder();
    return;
  }
  vec4 hit = uTrace[slot];
  float kind = uKinds[slot], age = hit.w;
  if (kind < 0.0 || age <= 0.0) return;
  float id = float(gl_VertexID);
  // a swaying tip must not reseed the particles in flight
  float seed = kind == 0.0 ? 73.1 * hit.y : dot(hit.xyz, vec3(93.7, 74.4, 17.1));
  float a = grain(vec2(id, seed + 3.57)), b = grain(vec2(8.7 + seed, id)), c = grain(vec2(id, 19.51));
  float angle = a * 6.2832;
  vec2 dir = vec2(cos(angle), sin(angle));
  vec3 p = hit.xyz + pin(uPins[slot], hit.xyz);
  float t = age - 0.16 * c, life = 0.69 + b * 0.42;
  float tone = 1.0, shape = 0.0, size = 0.72 + c, alpha = 1.0;
  float rise = smoothstep(0.0, 0.114, age);
  vec3 v = vec3(dir.x, 0.0, dir.y) * (0.068 + 0.32 * b);
  v.y = 0.11 + 0.53 * c;
  if (id == 0.0) {
    // one hot core, cooling continuously into the residual trace
    shape = 1.0;
    size = kind == 0.0 ? 0.232 : 0.193;
    life = kind == 0.0 ? 5.52 : 1.86;
    t = age;
    alpha = 0.83 * exp(-2.87 * t) + 0.47 * (1.0 - smoothstep(0.3, life, t));
  } else if (kind == 0.0) {
    if (b < 0.19) {
      // a thread of smoke drifts from the tip as the fir bows
      t = age - 4.12 * c;
      life = 1.56;
      p.x += (0.087 + 0.088 * uWind.x) * t + sin(t * 9.0 + a * 4.0) * 0.018 * t;
      p.z += 0.016 - 0.034 * t;
      p.y += t * (0.108 + 0.078 * a);
      shape = 2.0;
      alpha = 0.233 * (1.0 - smoothstep(2.0, 5.52, age));
      size = 0.037 + t * 0.088;
      tone = 0.75;
    } else {
      t = age - 1.79 * a * a * c;
      p.y -= 0.085 * b;
      p.x += smoothstep(0.12, 0.73, age) * 0.068 * step(0.55, a);
      if (c < 0.39) {
        shape = 3.0;
        size = 3.51 + a;
        v.y += 0.31;
        life += 0.33;
      }
    }
  } else if (kind == 1.0) {
    if (b < 0.68) {
      // samples of a widening avalanche follow the actual forward slope
      t = age - 1.31 * a;
      life = 1.15 + c * 1.98;
      float run = min(0.46, 0.104 * t * t + 0.047 * t);
      p.xz += vec2((b - 0.31) * 0.78, 1.0) * run;
      p.y = land(p.xz).r + 0.024 + 0.037 * c;
      shape = 2.0;
      alpha = 0.115;
      size = 0.038 + 0.17 * run;
      tone = 0.91;
    } else {
      tone = 0.081 + c * 0.28;
      size += 0.72;
      v.z = abs(v.z);
    }
  } else if (kind == 2.0) {
    // falling stone and sparks pass through the light in the vault
    t = age - 1.94 * c * c;
    v *= 0.39;
    v.z = 0.079 + a * 0.12;
    if (c > 0.32) {
      p.y -= 0.084;
      v.y = -0.024;
      v.x *= 0.59;
    }
    if (a < 0.21) { tone = 0.104; size *= 1.32; }
  } else if (kind == 3.0) {
    p.y = 0.035;
    p.xz += dir * 0.056;
    t = age - c * c * 0.68;
    if (b < 0.38) {
      t = age - c * 1.36;
      life = 1.46;
      p.xz += dir * 0.075 * t + vec2(0.13, -0.043) * t * t * uWind.x;
      p.y += (0.4 + b * 0.38) * t;
      alpha = 0.16;
      shape = 2.0;
      size = 0.042 + t * 0.125;
    } else {
      v.y = 0.67 + 0.68 * c;
      v.xz *= 0.72;
      life += 0.59;
    }
  } else {
    v.xz *= vec2(1.33, 0.76);
    v.y *= 0.71;
    tone = 0.081 + 0.82 * c;
    size += 0.33;
  }
  if (t <= 0.0 || t >= life) return;
  if (shape == 0.0 || shape == 3.0) {
    p += v * t + vec3(0.132 * uWind.x, -0.91, -0.04) * t * t;
    if (p.y < -0.02) return;
  }
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.z -= 0.0018 * gl_Position.w;
  alpha *= part(gl_VertexID) * rise * (1.0 - smoothstep(0.36, 1.0, t / life)) * uStrength[slot] * room(gl_Position);
  if (shape == 1.0 || shape == 2.0) gl_PointSize = size * uUnit * 3.6 / gl_Position.w;
  else sprite(size, alpha);
  vChip = vec4(tone, min(1.0, alpha), shape, angle + 7.3 * t);
}`;

export const CHIP_FS = `${HEAD}
flat in vec4 vChip;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = dot(d, d), a = vChip.y;
  if (vChip.z == 1.0) a *= min(1.0, exp(-103.0 * r) + 0.51 * exp(-5.3 * r));
  if (vChip.z == 2.0) a *= exp(-4.7 * r) * (1.0 - smoothstep(0.74, 1.0, r));
  if (vChip.z == 3.0) a *= 1.0 - smoothstep(0.12, 0.47, abs(dot(d, vec2(cos(vChip.w), sin(vChip.w)))));
  o = vec4(vec3(vChip.x) * a, a);
}`;
