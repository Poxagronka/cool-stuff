// the sand, the film and both sets of points must agree down to the last ripple
export const SHORE = `
uniform vec4 uBeach;
uniform vec3 uFieldBox;
uniform sampler2D uField;
float sandy(vec2 p) {
  return 1.0 - smoothstep(0.67, 1.0, abs(p.x - uBeach.x + 0.018 * sin(p.y * 11.0)) / uBeach.y);
}
float beach(vec2 p, vec4 m) {
  return sandy(p) * (1.0 - smoothstep(0.395, 0.5, -m.g)) *
    (1.0 - smoothstep(0.01, 0.04, m.r - 0.26 * max(-m.g, 0.0)));
}
vec4 reef(vec2 p) { return textureLod(uField, (p - uFieldBox.xy) * uFieldBox.z, 0.0); }
float shoreDistance(vec2 p, vec2 field, inout float d, out float inside) {
  // the two distance fields meet in the channel. a wave keeps moving
  // inland here instead of turning to face both banks at once.
  vec2 mouth = p - uArch.xy;
  float across = acrossArch(mouth);
  float channel = (1.0 - smoothstep(0.52, 1.57, abs(across))) * (1.0 - smoothstep(0.22, 0.48, mouth.y));
  float run = mouth.y + 0.025 * across + 0.048 * (field.g - 0.5);
  float fetch = mix(d, run, channel);
  inside = channel * (1.0 - smoothstep(-0.09, 0.18, mouth.y));
  // soften the depth ridge where the two banks are equally near.
  float axis = (1.0 - smoothstep(0.16, 0.74, abs(across))) * smoothstep(-0.31, -0.14, mouth.y);
  float bed = length(vec2(uArch.z * (0.92 - 0.79 * min(1.0, across * across)), max(mouth.y, 0.0)));
  d = mix(d, bed, axis * channel);
  return fetch;
}
float beat(vec2 p) {
  float x = p.x - uBeach.x;
  return uTime / uBeach.z + 0.14 - 0.23 * x + 0.036 * sin(x * 12.0 + uBeach.w);
}
float reach(float wave, float x) {
  return uSea.y * (0.197 + 0.046 * sin(wave * 2.4 + uBeach.w) + 0.023 * sin(18.0 * x + 1.5 * wave));
}
float slide(float t, float tip) {
  float q = (t - 0.37) / (t < 0.37 ? 0.37 : 0.75);
  return mix(-0.049 * min(1.0, uSea.y), tip, max(0.0, 1.0 - q * q));
}
float damp(float t, float dist) {
  return (1.0 - smoothstep(0.55, 3.0, t)) * (1.0 - smoothstep(-0.008, 0.014, dist));
}
// the leading edge and the last tide mark persist as two distinct lines
vec3 wash(vec2 p, float s, float b, float delay) {
  float clock = beat(p), wave = floor(clock), t = fract(clock);
  float x = p.x - uBeach.x;
  vec2 curl = nz(vec3(p.x * 2.4, p.y * 1.8 + uTime * 0.009, 0.45)) - 0.5;
  float drag = (0.036 * curl.r + 0.012 * curl.g - 0.076 * delay) * min(1.0, uSea.y);
  float top = reach(wave, x) + drag, old = reach(wave - 1.0, x) + drag;
  float edge = max(slide(t, top), slide(1.0 + t, old));
  float mark = t < 0.37 ? slide(t, top) : top;
  float older = reach(wave - 2.0, x) + drag;
  float wet = max(damp(t, s - mark), max(damp(t + 1.0, s - old), damp(t + 2.0, s - older)));
  float line = exp(-abs(s - old) * 220.0) * (1.0 - t);
  line += exp(-abs(s - top) * 220.0) * smoothstep(0.37, 0.48, t);
  if (uSquall.y >= 1.77) {
    float age = (uSquall.y - 1.77) / uBeach.z;
    float high = 0.354 + drag, front = slide(age, high);
    edge = max(edge, front);
    wet = max(wet, (1.0 - smoothstep(0.42, 4.8, age)) * (1.0 - smoothstep(-0.003, 0.012, s - (age < 0.37 ? front : high))));
    line += exp(-abs(s - high) * 205.0) * smoothstep(0.36, 0.5, age) * exp(-1.3 * age);
  }
  return vec3(edge * b, wet, line);
}
`;
