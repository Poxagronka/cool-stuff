// the sea provider. glsl is shared by the indexed water, scatter pieces and
// points, overhead light map and normal/depth pass. swell(xz, foam, normal, back) reads
// uTime in seconds and returns displacement from (x, 0, z). back is signed
// distance inside the swash. keep the beach film when replacing the swell.
// a baked sea adds async bake(land, mesh) returning {height(x,z,t), upload(gl)}.
// upload returns {target, texture} for uWaves on unit 7 on each context.
// the cpu bake lives across context loss and is also passed to createWeather.
export const WAVES = { glsl: `
const vec4 SWELL[5] = vec4[5](
  vec4(-0.23, -0.973, 16.8, 0.031), vec4(0.39, -0.921, 25.0, 0.011),
  vec4(-0.48, -0.877, 39.0, 0.0055), vec4(-0.17, -0.985, 64.0, 0.0028), vec4(0.78, -0.626, 94.0, 0.0014));

vec3 swell(vec2 p, out float foam, out vec3 n, out float back) {
  vec4 m = land(p);
  float d = max(m.g, 0.0), sand = sandy(p), wind = uSea.x + 0.38 * uSquall.x;
  vec2 field = nz(vec3(p.x * 0.21 - uTime * 0.009, p.y * 0.24 + uTime * 0.023, 0.14));
  float inside;
  float fetch = shoreDistance(p, field, d, inside);
  float shallow = mix(0.24, 1.0, smoothstep(0.025, 0.27, d));
  shallow *= mix(1.0, 0.03 + 0.97 * smoothstep(0.035, 0.64, d), sand);
  float amp = (0.79 + 0.78 * field.r) * wind * shallow * (1.0 - 0.66 * inside);
  float lean = min(0.83, 0.82 / (1.35 * amp + 0.01));
  vec3 o = vec3(0.0);
  n = vec3(0.0, 1.0, 0.0);
  float fold = 0.0, breaker = 0.0;
  float chop = smoothstep(0.15, 0.55, wind);
  for (int i = 0; i < 5; i++) {
    if (i >= 2 && chop == 0.0) break;
    vec4 w = SWELL[i];
    float ph = dot(w.xy, p) * w.z - sqrt(0.245 * w.z) * uTime + float(i) * 1.7 + (field.g - 0.5) * 1.43;
    float s = sin(ph), c = cos(ph), a = w.w * amp * (i < 2 ? 1.0 : chop);
    float steep = a * w.z;
    // a second harmonic pinches the ridge, the horizontal drift tips its lip
    o.xz += w.xy * a * lean * c;
    o.y += a * (s + 0.29 * (s * s - 0.5));
    n.xz -= w.xy * steep * c * (1.0 + 0.58 * s);
    n.y -= lean * steep * s;
    fold += steep * s;
    if (i == 0) breaker = smoothstep(0.78, 1.0, s) * smoothstep(0.56, 1.38, amp);
  }
  float along = nz(vec3(p.x * 0.6, 0.2, p.y * 0.6 + uTime * 0.01)).r;
  float surf = pow(0.5 + 0.5 * sin(fetch * 34.0 + uTime * 2.1 + along * 9.0), 5.0)
    * exp(-d * 6.5) * (1.0 - sand) * (1.0 - 0.76 * inside);
  o.y += 0.024 * surf * wind * smoothstep(0.0, 0.03, d);
  foam = max(0.86 * breaker, smoothstep(0.45, 1.03, fold))
    + min(1.0, wind) * surf + min(0.72, 0.35 + wind) * exp(-d * 46.0) * (1.0 - sand);
  if (sand > 0.0) {
    float ph = 6.2832 * (beat(p) + 2.63 * m.g);
    float roll = pow(max(0.0, 0.5 + 0.5 * cos(ph)), 12.0) * sand * exp(-d * 2.1) * smoothstep(0.0, 0.115, d);
    o.y += 0.022 * roll * wind;
    n.z += 0.62 * roll * sin(ph) * wind;
    foam += roll * 1.04 * wind;
  }
  if (uSquall.y >= 0.0 && uSquall.y < 2.1) {
    float at = 0.95 - uSquall.y * 0.52;
    float delta = fetch - at + 0.021 * (along - 0.5);
    float r = delta / mix(0.043, 0.107, smoothstep(-0.018, 0.03, delta));
    float mass = exp(-r * r) * smoothstep(-0.12, 0.1, at) * (1.0 - smoothstep(0.55, 1.0, at))
      * smoothstep(-0.75, -0.2, p.x);
    mass *= mix(1.0, smoothstep(-0.008, 0.115, m.g), sand) * (1.0 - 0.73 * inside);
    o.y += mass * (0.126 - 0.07 * at) * (0.66 + 0.73 * field.r) * (1.0 - 0.42 * sand);
    n.z += 1.9 * r * mass;
    foam += mass * smoothstep(0.31, 0.96, mass) + 0.29 * mass * smoothstep(-0.4, 0.3, r);
  }
  float limit = uArch.w * 0.39;
  o.y = mix(o.y, limit * tanh(o.y / limit), inside);
  foam *= 1.0 - 0.65 * inside;
  back = 1.0;
  if (sand > 0.0 && m.g < 0.24) {
    vec4 f = reef(p);
    back = wash(p, -m.g, sand, f.r).x + m.g;
    float flatness = smoothstep(0.1, 0.58, sand) * (1.0 - smoothstep(0.008, 0.19, m.g));
    float sheet = min(m.r, 0.26 * max(0.0, -m.g)) + 0.0045;
    float lip = smoothstep(0.0, 0.025, back) * (1.0 - smoothstep(0.028, 0.08, back));
    o.y = mix(o.y, max(sheet + 0.003 * lip, o.y), flatness);
    o.xz *= 1.0 - flatness;
    n = mix(n, vec3(0.0, 1.0, 0.0), flatness);
    foam = mix(foam, 0.62 * f.g * min(1.0, wind + 0.24), flatness);
  }
  n = normalize(n);
  return o;
}
` };
