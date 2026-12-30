// the waterline of the beach. one function of time and place, read by the sand, by
// the water and by the points of both, so that they agree on where the sea is.
export const SHORE = `
uniform vec4 uBeach;      // x, half its length, seconds between two waves, z
uniform vec2 uAlong;      // the way along it, to the arch. the sea is on its left
uniform vec3 uFieldBox;
uniform sampler2D uField;
float sandy(vec2 p) {
  p -= uBeach.xw;
  float al = dot(p, uAlong), up = p.y * uAlong.x - p.x * uAlong.y + 0.2 * al * al;
  return (1.0 - smoothstep(0.62, 1.0, abs(al) / uBeach.y)) * smoothstep(-0.66, -0.40, up);
}
// the same for a place on land: the rocks around the beach are not sand
float beach(vec2 p, vec4 m) {
  return sandy(p) * (1.0 - smoothstep(0.62, 0.76, -m.g)) * (1.0 - smoothstep(0.01, 0.04, m.r - 0.26 * max(-m.g, 0.0)));
}
vec4 reef(vec2 p) { return textureLod(uField, (p - uFieldBox.xy) * uFieldBox.z, 0.0); }
// the way a wave still has to go. in the middle between two banks the plain distance has
// a ridge, and a wave that followed it would stand up as a spire. behind the arch the
// waves simply run on inland, and on any other ridge the water counts as sheltered
float shoreDistance(vec2 p, vec2 field, inout float d, out float inside) {
  vec2 mouth = p - uArch.xy;
  float inner = -mouth.y, wide = uArch.z * (1.12 + 1.1 * smoothstep(0.08, 0.5, inner));
  float across = acrossArch(mouth) * uArch.z / wide, fetch = d;
  float channel = smoothstep(-0.12, 0.10, inner) * (1.0 - smoothstep(1.0, 1.5, abs(across)));
  vec2 q = inner > 0.0 ? vec2(abs(across) / 1.5, inner / 1.5) : vec2(abs(mouth.x) / (uArch.z * 1.7), -inner / 0.13);
  inside = smoothstep(1.0, 0.7, max(q.x, q.y));
  if (d > 0.015 && d < 0.5) {
    vec2 h = vec2(0.02, 0.0);
    vec2 slope = vec2(land(p + h).g - land(p - h).g, land(p + h.yx).g - land(p - h.yx).g) / (2.0 * h.x);
    inside = max(inside, (1.0 - smoothstep(0.5, 0.95, length(slope))) * smoothstep(0.5, 0.3, d));
  }
  d = mix(d, wide * (0.50 - 0.42 * min(1.0, across * across)), channel);
  return mix(fetch, mouth.y + 0.17 + 0.05 * (field.g - 0.5), channel);
}
// the swell comes in askew and breaks along the sand towards the arch. this is the time the
// baked sea needs from place to place, and tide() starts it at the middle of the beach
float beat(vec2 p) {
  float al = clamp(dot(p - uBeach.xw, uAlong), -0.5, 0.5);
  return uTime / uBeach.z - al * (0.7 - al) - 0.03 * sin(13.0 * al);
}
float chance(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
// a wave arrives with every beat, runs up, stops at a line of its own, slides back,
// and the next one catches it. s is the way up the sand from the still sea, b is
// sandy(p), delay holds the water back behind a stone. gives the edge of the water
// now, how wet the sand is, and the thread of foam at the highest reach.
vec3 wash(vec2 p, float s, float b, float delay) {
  float at = beat(p), low = -0.05 * b, len = 1.5, power = mix(0.42, 1.0, uSea.y);
  float damp = 0.6 * delay * smoothstep(0.30, 0.10, s);
  vec3 r = vec3(low, damp, 0.0);
  // no wave reaches the sand up here
  if (s > b * (uSquall.y < 1.75 ? 0.36 * max(1.0, power) + 0.04 : 0.66)) return r;
  float al = dot(p, uAlong);
  for (int i = 0; i < 5; i++) {
    // two beats back the water is gone, and under a newer wave nothing of an old one shows
    if (i > 1 && i < 4 && r.y > 0.999) continue;
    float n = floor(at) - float(i), t = at - n, top = (0.13 + 0.13 * chance(n)) * power;
    if (i == 4) {
      // the big wave of a squall goes furthest
      if (uSquall.y < 1.75) break;
      n = 77.0;
      t = (uSquall.y - 1.75) / uBeach.z;
      top = 0.58;
    }
    // it cannot come this far, whatever the noise says
    if (s > b * (top + 0.071) + 0.015) continue;
    top = b * (top + 0.10 * (nz(vec3(al * 1.5, n * 0.37, 0.1)).r - 0.5) + 0.03 * (nz(vec3(p.x * 3.7 + p.y, n * 0.37, p.y * 2.0)).g - 0.5)
      + 0.012 * (nz(vec3(p * 11.0, n * 0.37)).r - 0.5));
    float q = t / len, up = 1.0 - q / 0.36, down = (q - 0.36) / 0.64;
    float edge = mix(low, top, 1.0 - (q < 0.36 ? up * up : min(1.0, down * down)));
    r.x = max(r.x, edge);
    float washed = r.y, left = 0.36 + 0.64 * sqrt(clamp((top - s) / (top - low + 1e-4), 0.0, 1.0));
    r.y = max(r.y, step(s, q < 0.36 ? edge : top) * exp(-max(0.0, t - left * len) * uBeach.z / 9.0));
    r.z = max(r.z, exp(-abs(s - top) / 0.0045) * smoothstep(0.28, 0.40, q) * exp(-max(0.0, t - 0.5) * 0.9) * (1.0 - washed));
  }
  r.x -= 0.06 * delay * smoothstep(low, 0.05, r.x);
  return r;
}
`;
