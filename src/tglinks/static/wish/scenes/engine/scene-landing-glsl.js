// one arrival field for grains and their solid neighbours
export const PASS = 0.22;
export const FRONT = `
uniform vec4 uHand, uFrame;
vec4 stir(vec4 p, float gas) {
  vec2 d = (p.xy / p.w - uHand.xy) * uFrame.xy;
  float k = exp(-dot(d,d) / (uHand.z * uHand.z)) * uHand.w * gas;
  p.xy += (d * 1.45 + vec2(-d.y, d.x) * 0.94) * k * p.w / uFrame.xy;
  return p;
}
float arrival(vec3 p, float jitter, bool sea) {
  float wave = 0.063 * sin(5.1 * p.x + 2.4 * p.z) + 0.032 * sin(13.1 * p.z - 7.3 * p.x);
  float across = smoothstep(-1.25, 1.38, p.x);
  if (sea) {
    float edge = smoothstep(0.52, 1.06, p.z + 0.13 * p.x * p.x);
    float rag = 0.066 * sin(9.0 * p.x + 4.0 * p.z) + 0.036 * sin(21.3 * p.x);
    return 0.65 + 0.22 * across + 0.09 * (1.0 - smoothstep(0.1, 1.1, p.z))
      + 0.61 * wave + 0.10 * jitter + edge * (0.11 + rag + 0.08 * jitter);
  }
  float range = smoothstep(0.17, 0.91, -p.z);
  float high = smoothstep(0.22, 0.8, p.y);
  return min(1.94, 1.01 + 0.18 * (1.0 - across) + 0.38 * range + 0.28 * high + wave + 0.13 * jitter);
}
vec3 drift(vec3 p, float gas, float b) {
  vec2 d = vec2(p.x - 0.12, p.z);
  vec2 tangent = vec2(-d.y, d.x);
  vec2 q = (0.18 * d - 0.34 * tangent + vec2(b - 0.5, 0.32 - b) * 0.23) * gas;
  return vec3(q.x, (0.01 + 0.25 * b + 0.065 * sin(p.x * 7.0)) * gas, q.y);
}
// match position, velocity, size and energy on both sides of the handoff
const float PASS = ${PASS};
vec4 approach(vec3 p, float b, float gas) {
  return stir(uVP * vec4(p + drift(p, gas, b), 1.0), gas);
}
float shine(float b) { return 0.075 + 0.36 * b * b; }
`;

export const LANDING = `${FRONT}
uniform float uFlight;
uniform vec2 uLeads;
const vec4 HIDDEN = vec4(2.0, 2.0, 2.0, 1.0);
`;

export const GRAINS = `${LANDING}
bool airborne(vec3 p, float b, bool sea, out float left, out bool lead) {
  left = arrival(p, b, sea) - uFlight;
  lead = float(gl_VertexID) < (sea ? uLeads.y : uLeads.x);
  if (left <= (lead ? PASS : 0.39)) return false;
  gl_Position = HIDDEN;
  gl_PointSize = 1.0;
  return true;
}
void landPoint(vec3 p, float b, float left, bool lead, inout float a) {
  float gas = smoothstep(0.0, 0.39, left);
  float take = smoothstep(0.0, PASS, left);
  vec4 pos = gl_Position + uVP * vec4(drift(p, gas, b), 0.0);
  gl_Position = stir(pos, gas);
  float edge = smoothstep(0.0, 0.08, left) * (1.0 - smoothstep(0.08, 0.24, left));
  a = min(1.0, mix(a, 0.24, gas) * (1.0 - gas) + edge * shine(b));
  gl_PointSize *= 1.0 - 0.23 * gas + 0.19 * edge;
  if (lead) {
    gl_Position = mix(gl_Position, approach(p, b, gas), take);
    a = mix(a, shine(b), take);
    gl_PointSize = mix(gl_PointSize, 1.0, take);
  }
}
`;

export const SHARDS = `${LANDING}
uniform int uPiece;
// at is where the corner rests. gl_Position is replaced and never read: a sum with it
// made the compiler round the resting land another way
void assemble(vec3 at, vec3 home, float b, float left, inout float gas) {
  if (left <= 0.0) return;
  if (left >= 0.34) { gl_Position = HIDDEN; return; }
  float k = smoothstep(0.0, 0.34, left);
  gas = max(gas, k);
  gl_Position = approach(home, b, k) + uVP * vec4((at - home) * (1.0 - k), 0.0);
}
void landShard(vec3 at, vec3 corner, bool sea, inout float gas) {
  int i = gl_VertexID / 3;
  // without floating point render targets the indexed skin condenses in place
  if (uPiece < 0) {
    float left = arrival(corner, 0.5, sea) - uFlight;
    // at 2.4 every sample fails scatter's crumble test
    gas = 2.4 * smoothstep(0.0, 0.20, left);
    return;
  }
  vec3 p = texelFetch(uHome, texel(uPiece + i), 0).xyz;
  float b = grain(vec2(float(i), 31.7));
  float left = arrival(p, b, sea) - uFlight;
  assemble(at, p, b, left, gas);
}
`;
