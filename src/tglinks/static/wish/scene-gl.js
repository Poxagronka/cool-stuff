// small webgl2 helpers and the matrix maths, cut down from the meteoblend engine.

export const QUAD_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** gives the main thread back to the page */
export const pause = (ms = 0) => new Promise((go) => setTimeout(go, ms));

/**
 * linked programs from `{name: [vertex, fragment]}`, with every active uniform
 * looked up by its bare name. they compile side by side, and none is asked for
 * its result before the driver is done, because the question blocks the page.
 */
export async function programs(gl, sources) {
  // asked for first: until this is on, webkit compiles one after another and any
  // question waits for the whole queue, 1.5 s in one piece on a cold cache
  const later = gl.getExtension("KHR_parallel_shader_compile");
  const started = Object.entries(sources).map(([name, pair]) => {
    const prog = gl.createProgram();
    const shaders = pair.map((src, i) => {
      const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(prog, s);
      return s;
    });
    gl.linkProgram(prog);
    return [name, prog, shaders];
  });
  const busy = ([, prog]) => gl.getProgramParameter(prog, later.COMPLETION_STATUS_KHR) === false;
  do await pause(8); while (later && started.some(busy));
  return Object.fromEntries(started.map(([name, prog, shaders]) => {
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = [gl.getProgramInfoLog(prog), ...shaders.map((s) => gl.getShaderInfoLog(s))];
      throw new Error(`${name}: ${log.filter(Boolean).join(" ")}`);
    }
    for (const s of shaders) gl.deleteShader(s);
    const u = {};
    for (let i = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const { name: key } = gl.getActiveUniform(prog, i);
      u[key.replace("[0]", "")] = gl.getUniformLocation(prog, key);
    }
    return [name, { prog, u }];
  }));
}

/** a vertex array out of `[location, typed array, size, options]` rows */
export function vertexArray(gl, rows) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffers = rows.map(([loc, data, size, { dynamic = false } = {}]) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    const bytes = data instanceof Uint8Array;
    gl.vertexAttribPointer(loc, size, bytes ? gl.UNSIGNED_BYTE : gl.FLOAT, bytes, 0, 0);
    return b;
  });
  gl.bindVertexArray(null);
  return { vao, buffers };
}

export function texture(gl, target, { filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE } = {}) {
  const t = gl.createTexture();
  gl.bindTexture(target, t);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
    if (w !== gl.TEXTURE_WRAP_R || target === gl.TEXTURE_3D) gl.texParameteri(target, w, wrap);
  }
  return t;
}

// half floats, because an 8 bit density terraces into contour lines once a
// threshold sharpens it.
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function toHalf(v) {
  f32[0] = v;
  const e = ((u32[0] >> 23) & 0xff) - 112;
  return e <= 0 ? 0 : (e << 10) | ((u32[0] >> 13) & 0x3ff);
}

const N = 64;
const CELLS = 8;

/** two tileable value-noise channels in a 3d texture: density and warp */
export function noiseTexture(gl) {
  const lat = new Float32Array(CELLS ** 3 * 2);
  let s = 1234567;
  for (let i = 0; i < lat.length; i++) {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    lat[i] = s / 0x7fffffff;
  }
  const step = N / CELLS;
  const lo = new Int32Array(N), hi = new Int32Array(N), f = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = (i % step) / step;
    lo[i] = Math.floor(i / step);
    hi[i] = (lo[i] + 1) % CELLS;
    f[i] = t * t * t * (t * (t * 6 - 15) + 10);
  }
  const out = new Uint16Array(N ** 3 * 2);
  let o = 0;
  for (let z = 0; z < N; z++) {
    for (let y = 0; y < N; y++) {
      const a = (lo[z] * CELLS + lo[y]) * CELLS, b = (lo[z] * CELLS + hi[y]) * CELLS;
      const c = (hi[z] * CELLS + lo[y]) * CELLS, d = (hi[z] * CELLS + hi[y]) * CELLS;
      for (let x = 0; x < N; x++) {
        for (let k = 0; k < 2; k++) {
          const l = (row) => {
            const p = lat[(row + lo[x]) * 2 + k];
            return p + (lat[(row + hi[x]) * 2 + k] - p) * f[x];
          };
          const v0 = l(a) + (l(b) - l(a)) * f[y], v1 = l(c) + (l(d) - l(c)) * f[y];
          out[o++] = toHalf(v0 + (v1 - v0) * f[z]);
        }
      }
    }
  }
  const t = texture(gl, gl.TEXTURE_3D, { wrap: gl.REPEAT });
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG16F, N, N, N, 0, gl.RG, gl.HALF_FLOAT, out);
  return t;
}

export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}

/** looks from `eye` to `at`; the first and second rows are the right and up vectors */
export function lookAt(eye, at) {
  const unit = (v) => {
    const l = Math.hypot(...v) || 1;
    return v.map((c) => c / l);
  };
  const z = unit([eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]]);
  const x = unit([z[2], 0, -z[0]]);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const dot = (a) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, dot(x), dot(y), dot(z), 1];
}

export function multiply(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
  }
  return o;
}

export function invert(m) {
  const [a, b, c, d, e, f, g, h, i, j, k, l, n, o, p, q] = m;
  const b0 = a * f - b * e, b1 = a * g - c * e, b2 = a * h - d * e;
  const b3 = b * g - c * f, b4 = b * h - d * f, b5 = c * h - d * g;
  const b6 = i * o - j * n, b7 = i * p - k * n, b8 = i * q - l * n;
  const b9 = j * p - k * o, b10 = j * q - l * o, b11 = k * q - l * p;
  const det = b0 * b11 - b1 * b10 + b2 * b9 + b3 * b8 - b4 * b7 + b5 * b6 || 1;
  return new Float32Array([
    f * b11 - g * b10 + h * b9, c * b10 - b * b11 - d * b9, o * b5 - p * b4 + q * b3, k * b4 - j * b5 - l * b3,
    g * b8 - e * b11 - h * b7, a * b11 - c * b8 + d * b7, p * b2 - n * b5 - q * b1, i * b5 - k * b2 + l * b1,
    e * b10 - f * b8 + h * b6, b * b8 - a * b10 - d * b6, n * b4 - o * b2 + q * b0, j * b2 - i * b4 - l * b0,
    f * b7 - e * b9 - g * b6, a * b9 - b * b7 + c * b6, o * b1 - n * b3 - p * b0, i * b3 - j * b1 + k * b0,
  ].map((v) => v / det));
}

export function transform(m, x, y, z) {
  return [0, 1, 2, 3].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);
}
