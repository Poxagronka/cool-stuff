import { noiseTexture, pause } from "./scene-gl.js";
import { MOVE } from "./scene-coast.js";
import { Painter, UNITS } from "./scene-draw.js";

const CHUNK = 256 * 1024;

// stage the existing constructors, including scatter and the sea provider.
// only views of the original buffers wait in the queue. nothing wraps a draw.
function staging(gl, queue) {
  const bound = {};
  function rows(target, level, x, y, w, h, format, type, data) {
    const tex = bound[target], stride = data.length / h;
    const step = Math.max(1, Math.floor(CHUNK * h / data.byteLength));
    for (let j = 0; j < h; j += step) {
      const n = Math.min(step, h - j);
      queue.push(() => {
        gl.bindTexture(target, tex);
        gl.texSubImage2D(target, level, x, y + j, w, n, format, type, data.subarray(j * stride, (j + n) * stride));
      });
    }
  }
  const commands = {
    bindBuffer(target, b) { bound[target] = b; gl.bindBuffer(target, b); },
    bindTexture(target, t) { bound[target] = t; gl.bindTexture(target, t); },
    bufferData(target, data, usage) {
      if (!(data.byteLength > CHUNK)) return gl.bufferData(target, data, usage);
      const b = bound[target], step = CHUNK / data.BYTES_PER_ELEMENT;
      queue.push(() => {
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, b);
        gl.bufferData(gl.COPY_WRITE_BUFFER, data.byteLength, usage);
      });
      for (let i = 0; i < data.length; i += step) queue.push(() => {
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, b);
        gl.bufferSubData(gl.COPY_WRITE_BUFFER, i * data.BYTES_PER_ELEMENT, data.subarray(i, i + step));
      });
    },
    texImage2D(target, level, inner, w, h, border, format, type, data) {
      if (w * h <= 16384 && !(data?.byteLength > CHUNK)) return gl.texImage2D(...arguments);
      const tex = bound[target];
      queue.push(() => {
        gl.bindTexture(target, tex);
        gl.texImage2D(target, level, inner, w, h, border, format, type, null);
      });
      if (data) rows(target, level, 0, 0, w, h, format, type, data);
    },
    texSubImage2D: rows,
    // the smaller levels are made when the first one has arrived
    generateMipmap(target) {
      const tex = bound[target];
      queue.push(() => {
        gl.bindTexture(target, tex);
        gl.generateMipmap(target);
      });
    },
    texImage3D(target, level, inner, w, h, d, border, format, type, data) {
      if (!(data?.byteLength > CHUNK)) return gl.texImage3D(...arguments);
      const tex = bound[target], stride = data.length / d;
      queue.push(() => {
        gl.bindTexture(target, tex);
        gl.texImage3D(target, level, inner, w, h, d, border, format, type, null);
      });
      const step = Math.max(1, Math.floor(CHUNK * d / data.byteLength));
      const rows = Math.max(1, Math.floor(CHUNK * d * h / data.byteLength));
      for (let z = 0; z < d; z += step) for (let y = 0; y < h; y += rows) queue.push(() => {
        gl.bindTexture(target, tex);
        const n = Math.min(rows, h - y), slices = Math.min(step, d - z), begin = z * stride + y * stride / h;
        gl.texSubImage3D(target, level, 0, y, z, w, n, slices, format, type,
          data.subarray(begin, begin + slices * n * stride / h));
      });
    },
  };
  return new Proxy(gl, { get(gl, k) {
    if (k in commands) return commands[k];
    const v = gl[k];
    return typeof v === "function" ? v.bind(gl) : v;
  } });
}

export async function upload(scene, programs, noise, check) {
  const { gl, land, mesh, air, sea } = scene, queue = [], stage = staging(gl, queue);
  const rest = async () => { await pause(); check(); };
  const paint = new Painter(stage, programs, noiseTexture(stage, noise), land, mesh, air.count, sea);
  try {
    if (programs.sim) {
      await rest();
      paint.loose(mesh.loose, MOVE.scale);
      paint.scatter.gl = gl;
    }
    paint.gl = paint.lamp.gl = gl;
    await rest();
    let start = performance.now(), budget = 0;
    for (const send of queue) {
      send();
      if (++budget >= 4 || performance.now() - start > 1.8) {
        await rest();
        start = performance.now();
        budget = 0;
      }
    }
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
    return paint;
  } catch (err) {
    paint.dispose();
    throw err;
  }
}

// some drivers specialize on the first draw. touch one program before
// each clearing whirl frame, including those for rain and the first stir.
export function warm(gl, [name, { prog, u }]) {
  gl.useProgram(prog);
  for (const key in UNITS) if (u[key]) gl.uniform1i(u[key], UNITS[key]);
  if (u.uBase) gl.uniform1i(u.uBase, -1);
  if (u.uFlight) gl.uniform1f(u.uFlight, -1);
  gl.bindVertexArray(null);
  gl.viewport(0, 0, 1, 1);
  const points = ["rock", "sea", "spray", "chip", "trail", "mote"];
  gl.drawArrays(points.includes(name) ? gl.POINTS : gl.TRIANGLES, 0, 3);
}
