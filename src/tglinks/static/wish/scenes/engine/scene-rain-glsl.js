import { AIR, HEAD, SPRITE, VIEW } from "./scene-glsl.js";
import { SHADOW } from "./scene-rays-glsl.js";
import { SCREEN } from "./scene-weather-glsl.js";
import { RAINFIELD } from "./scene-coast.js";

// uniform per draw. the same program emits streaks, contact spray or flakes.
export const FALL_VS = `${HEAD}${VIEW}${SPRITE}${AIR}${SCREEN}${SHADOW}${RAINFIELD}
uniform int uType;
uniform sampler2D uDepth;
uniform float uDpr, uFlakes;
uniform mat4 uInv;
out vec3 vRain;
void streak() {
  float id = float(gl_InstanceID);
  float a = grain(vec2(id, 4.12)), b = grain(vec2(9.827, id));
  float layer = grain(vec2(id, 19.7));
  float speed = 1.08 + 0.6 * a + layer * 1.05;
  float cycle = uTime * speed + b;
  float h = fract(cycle), seed = floor(cycle);
  float x = grain(vec2(id + 19.7, seed + 0.1));
  float fall = fallHeight(layer) * speed;
  float drift = 0.456 * uWind.y;
  vec3 p = drop(x, layer, h, drift, fall);
  float slope = 0.456 * uWind.x;
  vec3 velocity = vec3(fall * slope, -fall, -speed * SKEW);
  float rim = rainMask(p.x) * smoothstep(0.0, 0.12, h)
    * (1.0 - smoothstep(0.81, 1.0, h));
  float cloud = nz(vec3((p.x + 0.47 * p.y - uWind.y * 0.166) * 0.44, 0.115 * p.y, uTime * 0.013 + 0.09 * p.z)).r;
  float density = (0.057 + 0.16 * layer) * (0.37 + 0.99 * cloud) * (0.63 + 0.74 * b);
  float lengthT = 0.012 + layer * 0.007 + a * 0.004;
  float tail = float(gl_VertexID == 2 || gl_VertexID == 3 || gl_VertexID == 5);
  float side = gl_VertexID == 0 || gl_VertexID == 2 || gl_VertexID == 3 ? -1.0 : 1.0;
  vec4 c = uVP * vec4(p - tail * lengthT * velocity, 1.0);
  vec4 d = uVP * vec4(velocity, 0.0);
  vec2 dir = (d.xy * c.w - c.xy * d.w) * uHero.xy;
  vec2 axis = vec2(-dir.y, dir.x) / max(0.00001, length(dir));
  float width = 0.41 + 0.35 * layer * layer;
  c.xy += axis * side * width * 2.0 * c.w / uHero.xy;
  gl_Position = c;
  vec2 pass = airShadow(p);
  float sky = 0.52 * ambientSky() + 0.51 * pass.x * uKey.w;
  float alpha = (density * sky * (1.0 + 0.49 * uSquall.x) + 0.26 * electric(p) * pass.y) * rim;
  vRain = vec3(side, tail, min(0.45, alpha) * smoothstep(0.0, 0.09, uRain) * room(c) * uVeil * part(gl_InstanceID));
}
// land on the moving surface without reading depth back to the cpu
void splash() {
  float id = float(gl_VertexID / 3);
  float i = float(gl_VertexID % 3) - 1.0;
  float age = 6.7 * uTime + grain(vec2(id, 7.739));
  float t = fract(age);
  vec2 uv = vec2(grain(vec2(id + 1.8, floor(age))), grain(vec2(floor(age), id + 29.1)));
  uv = splashAt(uv);
  float depth = textureLod(uDepth, uv, 0.0).r;
  vec4 q = uInv * vec4(uv * 2.0 - 1.0, 2.0 * depth - 1.0, 1.0);
  vec3 p = q.xyz / q.w;
  float h = grain(vec2(id, i + 12.36));
  p.xy += vec2((i * 0.012 + 0.006 * uWind.x) * t, 0.003 + (0.027 + 0.051 * h) * t * (1.0 - t));
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.z -= 0.0016 * gl_Position.w;
  float a = (0.64 * lighting(0.60, 0.54, 0.0) + 0.41 * electric(p)) * room(gl_Position) * splashMask(p) * 1.17 * smoothstep(0.0, 0.2, t) * (1.0 - t * t);
  sprite(0.57 + 0.32 * h, a);
  vRain.z = depth < 1.0 ? a * uVeil * smoothstep(0.0, 0.12, uRain) * part(gl_VertexID / 3) : 0.0;
}
void snow() {
  float id = float(gl_VertexID);
  float nearEye = grain(vec2(id, 17.4));
  float t = uTime * (0.057 + nearEye * 0.064) + grain(vec2(1.7, id));
  float x = fract(grain(vec2(17.2, id)) + 0.031 * uWind.y + 0.009 * sin(12.0 * t + id));
  vec3 p = flake(x, t, nearEye);
  gl_Position = uVP * vec4(p, 1.0);
  gl_PointSize = max(1.0, uDpr * (1.1 + 4.5 * nearEye * nearEye));
  float lit = lighting(0.39, 0.39, electric(p));
  float edge = wax(fract(t), 0.05, 0.05) * wax(x, 0.03, 0.03);
  vRain.z = edge * uVeil * (lit + 0.28 + 0.61 * uLift) * room(gl_Position) * fade(p.xz) * smoothstep(0.0, 0.15, uFlakes) * part(gl_VertexID);
}
void main() {
  vRain = vec3(0.0);
  gl_PointSize = 1.0;
  if (uType == 0) streak();
  else if (uType == 1) splash();
  else snow();
}`;

export const FALL_FS = `${HEAD}
uniform int uType;
in vec3 vRain;
out vec4 o;
void main() {
  float a = vRain.z;
  if (uType == 0) a *= (1.0 - vRain.x * vRain.x) * (1.0 - vRain.y * vRain.y) * smoothstep(0.0, 0.12, vRain.y);
  if (uType == 2) {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    a *= 1.0 - smoothstep(0.14, 1.0, dot(q, q));
  }
  o = vec4(a);
}`;

// a fresh impact in each cell. keep its entire expanding rim inside the cell
export const RIPPLES = `
float rings(vec2 p) {
  vec2 q = mat2(12.0, -4.7, 4.7, 12.0) * p, cell = floor(q);
  float seed = grain(cell);
  float t = fract(uTime * (1.19 + seed) + seed * 9.0);
  vec2 centre = 0.33 + 0.34 * vec2(seed, grain(cell + 71.0));
  float r = length(fract(q) - centre) - 0.29 * t;
  float edge = 1.0 - smoothstep(0.004, 0.033, abs(r));
  float echo = 1.0 - smoothstep(0.0, 0.029, abs(r + 0.091));
  return (edge + 0.47 * echo) * (1.0 - t) * smoothstep(0.0, 0.1, t);
}
`;
