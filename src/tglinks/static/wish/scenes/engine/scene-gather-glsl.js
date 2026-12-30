import { EDDY } from "./scene-coast.js";
import { FRONT } from "./scene-landing-glsl.js";

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

// before the build only the vertex number matters. the rock and sea arrays
// later supply destinations to exactly those same vertex numbers.
export const WHIRL = [`${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aMeta;
uniform mat4 uVP;
uniform vec4 uFlow; // visible seconds, flight seconds, seed, wind
uniform vec4 uLens; // pixels per unit, exposure, light direction
uniform vec4 uRoute; // destination, offset, points per copy, grain count
out vec4 vGrain;
${FRONT}
vec4 seed(uint i) {
  uvec4 h = (i + uint(uFlow.z)) * uvec4(747796405u, 1597334677u, 2891336453u, 3812015801u);
  h = (h ^ (h >> 16)) * 2246822519u;
  h = (h ^ (h >> 13)) * 3266489917u;
  return vec4(h ^ (h >> 16)) * (1.0 / 4294967296.0);
}

// a thick rotating ellipsoid with a soft core. a second, slower current
// folds broad wisps through it. independent vertical scatter survives every fold.
vec3 volume(vec4 a, vec4 b, vec4 c, out float light) {
  float t = uFlow.x * (0.89 + 0.19 * uFlow.w);
  float r = sqrt(-log(max(0.0001, a.x))) * 0.72;
  float angle = a.y * 6.2831853 + t * (0.29 + 0.23 * a.z + 0.19 / (0.6 + r));
  angle -= 0.29 * cos(angle);
  vec2 q = r * vec2(cos(angle), sin(angle));
  float h = (a.w + b.x + c.x - 1.5);
  float plume = sin(3.9 * q.x + 2.4 * q.y + 0.58 * t);
  float billow = cos(3.3 * q.y - 2.5 * q.x + 1.6 * plume - 0.46 * t);
  // curl of two travelling waves in the horizontal plane
  vec2 curl = vec2(0.072, -0.117) * plume + vec2(0.059, 0.045) * billow;
  q += curl * (0.48 + 0.8 * b.y);
  float fold = sin(4.0 * q.x + 0.96 * plume + 3.2 * q.y + 0.8 * t);
  float width = 0.073 + 0.36 * b.y * b.y;
  float y = width * h + 0.14 * fold + 0.103 * billow + 0.12 * q.x;
  y += 0.065 * sin(7.7 * q.x - 5.2 * q.y + h * 2.8 + 0.8 * t);
  vec3 p = vec3(q.x * 1.19, y, q.y * 0.82);
  // a rolling pocket of light in the lee of the faster current
  vec2 d = vec2(p.x + 0.25, (p.y - 0.46 * p.z - 0.04) * 1.2);
  float shear = exp(-2.34 * dot(d,d)) * (1.42 + 0.32 * sin(0.7 * t) + 0.29 * p.z);
  p.xy += (mat2(cos(shear), sin(shear), -sin(shear), cos(shear)) * d - d) * vec2(1.0, 0.77);
  p.y += 0.071 * (c.w - 0.5);
  vec2 key = p.xy - vec2(0.71 * uLens.z, 0.27 * uLens.w - 0.12);
  float glow = exp(-dot(key,key) * 2.6);
  float depth = smoothstep(-0.96, 0.79, p.z);
  light = (0.50 + 0.65 * depth) * (0.67 + 0.34 * uLens.y);
  light *= (0.69 + glow * 1.48 + 0.25 * billow) * (1.0 - smoothstep(1.0, 2.1, r));
  return p;
}

const vec4 eddy = vec4(${EDDY.map((v) => v.toFixed(3)).join(", ")});
// follow the moving body into one of several diverging currents. the
// last bend is shared with the much smaller chips of the pointer scatter.
vec4 stream(vec3 centre, vec3 delta, float s, float left, bool sea, out vec3 tangent) {
  float lane = clamp(floor(1.58 * (aPos.x - 0.08) + 0.5), -1.0, 1.0);
  float high = sea ? 0.0 : smoothstep(0.17, 0.84, -aPos.z);
  float side = lane == 0.0 ? -0.64 : lane;
  vec3 pier = vec3(0.16 + 0.55 * lane, 0.022 + 0.27 * high, sea ? 0.58 : -0.36 * high);
  vec3 bend = vec3(0.29 * side, -0.07 + 0.28 * lane, 0.03 + 0.29 * side);
  if (!sea) {
    bend = vec3(-0.21 + 0.08 * lane, 0.072 + 0.17 * lane + 0.116 * high, 0.22 * side - 0.04);
    pier.x += 0.27 * lane;
    pier.y += 0.19 * high;
  }
  pier += (sea ? 0.105 : 0.24) * (aPos - pier);
  float k = s * s * (3.0 - 2.0 * s);
  // a smaller eddy is not drawn as thin, or its grains would melt into one white knot
  float spread = 1.0 - (sea ? 0.912 : 0.87) * (0.3 + 0.7 * eddy.w) * smoothstep(0.0, 0.49, s);
  vec3 p = mix(centre, pier, k) + bend * (4.0 * k * (1.0 - k)) + delta * spread;
  tangent = pier - centre + bend * (4.0 - 8.0 * k);
  float gas = smoothstep(0.0, 0.39, left);
  float fan = smoothstep(0.58, 1.0, s);
  tangent = mix(tangent, aPos - p, fan);
  return mix(stir(uVP * vec4(p, 1.0), 1.0), approach(aPos, aMeta.y, gas), fan);
}

void main() {
  float flight = uFlow.y;
  bool sea = uRoute.x > 0.5;
  float due = uRoute.x < 0.0 ? 2.0 : arrival(aPos, aMeta.y, sea);
  float left = due - flight;
  uint id = uint(gl_VertexID) + uint(uRoute.y) + uint(gl_InstanceID) * uint(uRoute.z);
  if (left <= PASS || id >= uint(uRoute.w)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    return;
  }
  vec4 a = seed(id), b = seed(id + 142857u), c = seed(id + 857143u);
  float light;
  vec3 p = volume(a, b, c, light);
  float pull = smoothstep(0.0, 1.04, flight);
  vec3 centre = eddy.xyz + eddy.w * vec3(0.12, 0.135, -0.15) * pull;
  vec3 delta = p * eddy.w * (1.0 - 0.32 * pull);
  delta.y += p.x * eddy.w * 0.23 * pull;
  float span = min(due, (sea ? 0.47 : 0.54) + 0.49 * c.y);
  float s = max(0.0, 1.0 - (left - PASS) / (span - PASS));
  vec3 tangent = vec3(0.0);
  if (s > 0.0) gl_Position = stream(centre, delta, s, left, sea, tangent);
  else gl_Position = stir(uVP * vec4(centre + delta, 1.0), 1.0);

  float near = smoothstep(0.15, 0.85, p.z);
  // a smaller eddy hangs nearer to the eye: its grains are as large on the screen
  float lens = clamp(uLens.x / 550.0, 0.50, 1.35) * 3.6 * eddy.w * sqrt(eddy.w) / gl_Position.w;
  float flash = b.w * b.w;
  float size = 1.0;
  float alpha = 0.076 + 0.273 * flash * flash;
  if (b.z > 0.78) {
    size = clamp((1.82 + flash * 1.54 + near * 0.91) * lens, 1.25, 4.7);
    alpha = 0.18 + 0.68 * flash;
  }
  if (c.z > 0.959) {
    size = clamp((9.0 + 12.0 * c.w) * lens, 5.0, 22.0);
    alpha = 0.018 + 0.046 * flash;
  }
  if (b.z > 0.994 && near > 0.0) {
    size += 8.0 * near * lens;
    alpha *= 1.0 - 0.81 * near;
  }
  vec2 ndc = gl_Position.xy / gl_Position.w;
  float margin = smoothstep(uFrame.z, uFrame.z + 0.27, ndc.x) * smoothstep(uFrame.w, uFrame.w + 0.2, ndc.y);
  float end = smoothstep(0.72, 1.0, s);
  alpha *= light * margin * (1.0 - 0.12 * pull + 0.45 * smoothstep(0.14, 0.54, s));
  size = mix(size, 1.0, end);
  alpha = mix(min(0.94, alpha), gl_InstanceID == 0 ? shine(aMeta.y) : 0.0, end);
  vec2 streak = vec2(0.0);
  if (s > 0.0 && b.z > 0.86 && c.z < 0.959) {
    vec4 gap = uVP * vec4(tangent, 0.0);
    vec2 d = (gap.xy - ndc * gap.w) * uFrame.xy;
    float speed = smoothstep(0.09, 0.48, s) * (1.0 - smoothstep(0.55, 0.93, s));
    float trail = min(7.0, 3.3 * length(d) * lens) * speed;
    streak = vec2(d.y, d.x) * trail / max(length(d), 0.001);
    size += trail;
  }
  gl_PointSize = size;
  vGrain = vec4(alpha, smoothstep(1.0, 2.1, size), streak);
}`, `${HEAD}
in vec4 vGrain;
out vec4 o;
void main() {
  float a = vGrain.x;
  if (vGrain.y > 0.0) {
    vec2 q = 2.0 * gl_PointCoord - 1.0;
    float d = dot(q, vGrain.zw) * 0.61;
    float r = max(0.0, 1.0 - dot(q, q) - d * d);
    a *= mix(1.0, r * r, vGrain.y);
  }
  o = vec4(a);
}`];
