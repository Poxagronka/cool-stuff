// the low eye sees the side of the layer. integrate over the whole ray
// interval with the terrain tangent and moving noise frozen at its centre.
export const SHALLOWS = `
uniform vec4 uBeach;

// primitive of smoothstep(0, 1, x), including its constant tails
vec3 rampArea(vec3 x) {
  vec3 t = clamp(x, 0.0, 1.0);
  return t * t * t * (1.0 - 0.5 * t) + max(x - 1.0, 0.0);
}

// mean coverage below the base, shadow line and top of the same slab
vec3 belowLayer(vec3 height, float radius, float edge) {
  float scale = 0.5 / edge;
  float r = radius * scale;
  vec3 c = height * scale + 0.5;
  if (r < 0.002) return smoothstep(vec3(0.0), vec3(1.0), c);
  return clamp((rampArea(c + r) - rampArea(c - r)) * (0.5 / r), 0.0, 1.0);
}

vec2 spill(vec3 p, vec4 m, vec2 gust, vec3 rise, float strength, float lift) {
  float flood = uLayer.y, wet = smoothstep(-0.032, 0.022, m.g);
  float radius = 0.5 * abs(rise.x + (1.0 - wet) * rise.y) + soft;
  float bound = m.g > 0.0 ? 0.060 + 0.016 * min(1.0, uSea.x + uSquall.x) : m.r + 0.055;
  if (m.a <= 0.01 || p.y >= bound + 0.064 * flood + radius + max(lift, 0.0)) return vec2(0.0);
  float surface = m.g > 0.0 ? waterHeight(p.xz) : m.r;
  float gap = p.y - surface + wet * max(0.0, surface) * 0.68;
  if (gap > 0.058 + 0.064 * flood + radius + max(lift, 0.0) || gap < -0.02 - radius) return vec2(0.0);

  float shear = min(1.0, uSea.w + 0.38 * uFall.w + 0.48 * uSquall.x);
  vec2 q = p.xz - uArch.xy + gust;
  float lane = (0.91 + 0.74 * flood) * q.x - 0.09 * q.y + 0.019 * uTime - 0.036 * uCloud.y;
  float band = (1.03 + 0.58 * shear) * q.y + 0.10 * q.x - 0.008 * uTime;
  vec2 fold = nz(turned(vec3(lane, 0.0037 * uTime, band)));
  float flow = smoothstep(0.04, 0.70, m.a), vein = dot(fold, vec2(0.67, 0.33));

  // leave open water between the outflow at the pier and the beach drains
  float channel = q.y - 0.108 * q.x + 0.205 * (fold.g - 0.5);
  float blur = max(0.0, 0.5 * abs(rise.z) - 0.055);
  float pier = 1.0 - smoothstep(0.02 - blur, 0.148 + blur, abs(channel - 0.78 * uArch.z));
  float lateral = acrossArch(q) + 0.94 * (fold.g - 0.5);
  float throat = (1.0 - smoothstep(0.21, 1.05, abs(lateral))) * (1.0 - smoothstep(0.07, 0.29, abs(q.y - 0.052)));
  float outlet = 1.0 - smoothstep(0.024 - blur, 0.156 + blur, abs(channel - (uBeach.w - uArch.y + 0.03)));
  float plume = max(max(pier, 0.84 * throat), outlet);
  float tongue = smoothstep(0.357, 0.707, vein + 0.086 * (flow - 0.60) + 0.022 * throat);
  float run = (0.54 + 0.46 * flow) * (0.38 + 0.62 * tongue) * (0.048 + 0.952 * plume);
  float top = (0.004 + 0.014 * tongue + 0.021 * plume + 0.003 * throat) * (1.0 - 0.24 * shear);
  top = max(0.0, mix(top, 0.054 + 0.036 * fold.r, flood) + lift);
  float sunk = smoothstep(0.0, 0.01, -lift);
  radius -= max(0.0, soft - 0.7 * top) * sunk;
  float edge = 0.003 + 0.14 * top;
  if (gap >= top + radius + edge || gap <= -0.003 - radius - edge) return vec2(0.0);
  vec3 cover = belowLayer(vec3(-0.003, (0.64 - 0.17 * wet) * top, top) - gap, radius, edge);
  float fill = max(0.0, cover.z - cover.x);
  float shadow = clamp((cover.y - cover.x) / max(fill, 0.0001), 0.0, 1.0);

  // erode the approaching bank in world space before it reaches the skirt
  float front = smoothstep(0.24, 0.50 + 0.051 * flood, EYE.y - p.z + (0.14 + 0.28 * flood) * (fold.g - 0.5));
  front *= smoothstep(0.01, 0.18 + 0.24 * flood, m.a);
  float crest = 1.0 - 0.91 * wet * smoothstep(0.004, 0.044, surface);
  float depth = (8.9 - 3.3 * wet + 3.1 * pier) * run * (uCold + 0.47 * uFall.w);
  float d = fill * mix(1.0, smoothstep(0.0, 0.008, top), sunk) * mix(depth, 3.9 + 3.5 * vein, flood) * front * crest * (1.0 - smoothstep(0.122, 0.174, p.y - max(lift, 0.0)));
  float shade = 0.27 - 0.17 * min(1.0, uLight.x + uLight.y) * (1.0 - wet);
  float lit = 0.76 + 0.17 * fold.g + 0.036 * throat;
  float lum = mix(mix(lit, shade, shadow), 0.40 + 0.18 * vein + 0.10 * (1.0 - shadow), flood) * uExposure;
  if (uSky.w > 0.0) {
    float x = moonLane(p.xz);
    lum *= mix(1.0, 0.44 + 0.8 * exp(-10.2 * x * x), uSky.w);
  }
  return vec2(uLayer.x * d * strength, lum);
}
`;

// avoid sampling the inland roll on intervals that only cross the shallows
export const SHALLOW_SAMPLE = `  vec2 low = vec2(0.0);
  if (shore) {
    if (w.w > 0.02) rag = w.w * torn(frayed, stride);
    low = spill(p, m, gust, rise, strength, w.x + 0.07 * rag);
  }
  if (!inland) return low;
  vec2 roll = nz(turned(vec3(drift.x * 0.35, uTime * 0.0021, drift.y * 0.48)));`;

// the last component bounds the width covered across a plume on the lower rungs
export const shallowRay = slope => `    float offset = j;
    vec3 rise = vec3(dy, ${slope.toFixed(5)} * dot(rd.xz, uDownhill), rd.z - 0.108 * rd.x);`;
