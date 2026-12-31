// metal builds a pipeline inside the first draw that brings a program together with a target, a
// blending and a layout of vertices, and the page stands still until it is there. so while the
// grains still whirl every program is drawn once in each of its looks, into a single pixel.
// a pass that draws in another way needs its look here, or it stutters in the middle of the
// flight. tests/test_wishscene.py plays the opening and finds what is missing.
import { FLUID } from "./scene-fluid-glsl.js";
import { texture, UNITS, vertexArray } from "./scene-gl.js";

const OVER = ["ONE", "ONE_MINUS_SRC_ALPHA"], CANVAS = ["canvas", ...OVER];
// a target, then the blending if there is one. a program that is not here has the look CANVAS
const LOOKS = {
  light: [["light"]],
  clouds: [["fog"], CANVAS], // the second one is for clear air only
  fog: [["fog", ...OVER]],
  over: [CANVAS, ["canvas", "ZERO", "ONE_MINUS_SRC_ALPHA"]],
  land: [["normal"], CANVAS, ["depth", ...OVER]],
  water: [["normal"], CANVAS],
  fir: [["normal"], CANVAS],
  ...Object.fromEntries(Object.keys(FLUID).map(name => [name, [[name === "fluidFree" || name === "fluidHeap" ? "flow" : "fog"]]])),
  flown: [["fog"]],
  sim: [["state"]],
  fade: [["trail", "ZERO", "SRC_COLOR"]],
  trail: [["trail", "ONE", "ONE"]],
};
// the vertices as the buffers of the painter hold them: a size, bytes or floats, one for a tree
const GRAIN = [[3], [4, Uint8Array], [3, Uint8Array]], TREE = [4, Float32Array, 1];
const ROWS = {
  grain: GRAIN, whirl: GRAIN, land: [[4], [4, Uint8Array]], water: [[4]], fir: [[4], TREE, TREE], mote: [[4]], arc: [[4], [4], [4]],
  chip: [[2], [4, Float32Array, 1, 3]],
};
const POINTS = ["grain", "spray", "trail", "mote", "whirl"];

export class Rehearsal {
  queue = [];

  constructor(gl, foggy) {
    Object.assign(this, { gl, foggy, textures: [], arrays: [] });
    const float = gl.getExtension("EXT_color_buffer_float"), half = float || gl.getExtension("EXT_color_buffer_half_float");
    const byte = ["RGBA8", "RGBA", "UNSIGNED_BYTE"], soft = ["RGBA16F", "RGBA", "HALF_FLOAT"];
    const state = float ? ["RGBA32F", "RGBA", "FLOAT"] : soft, depth = ["DEPTH_COMPONENT24", "DEPTH_COMPONENT", "UNSIGNED_INT"];
    this.targets = {
      light: this.target([byte]), normal: this.target([byte], depth), fog: this.target([half ? soft : byte]), flow: this.target(half ? [soft, soft] : [byte, byte]),
      state: this.target([state, state]), trail: this.target([["R16F", "RED", "HALF_FLOAT"]]),
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null); // nothing may read the pixel that it is drawn into
  }

  target(colors, depth) {
    const { gl } = this, fb = gl.createFramebuffer();
    const hang = (at, [inner, format, type]) => {
      const t = texture(gl, gl.TEXTURE_2D);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl[inner], 1, 1, 0, gl[format], gl[type], null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, at, gl.TEXTURE_2D, t, 0);
      this.textures.push(t);
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    colors.forEach((color, i) => hang(gl.COLOR_ATTACHMENT0 + i, color));
    if (depth) hang(gl.DEPTH_ATTACHMENT, depth);
    gl.drawBuffers(colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return fb;
  }

  add([name, program]) {
    const looks = LOOKS[name] || [CANVAS];
    for (const look of name === "clouds" && this.foggy ? looks.slice(0, 1) : looks) this.queue.push([name, program, look]);
  }

  // what the driver remembers from another visit costs next to nothing. of the rest one look a frame
  play() {
    const { gl, queue } = this, start = performance.now();
    while (queue.length && performance.now() - start < 4) {
      this.show(...queue.shift());
      gl.getError(); // the answer comes when the pipeline is there
    }
  }

  show(name, { prog, u }, [target, from, to]) {
    const { gl } = this, bare = target === "depth", both = name === "fall" || name === "fir" && from;
    const draw = kind => name === "fir" || name === "chip" ? gl.drawArraysInstanced(kind, 0, 3, 1) : gl.drawArrays(kind, 0, 3);
    gl.useProgram(prog);
    for (const key in UNITS) if (u[key]) gl.uniform1i(u[key], UNITS[key]);
    if (u.uBase) gl.uniform1i(u.uBase, -1);
    if (u.uFlight) gl.uniform1f(u.uFlight, -1);
    gl.viewport(0, 0, 1, 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[target] ?? null);
    if (from) { gl.enable(gl.BLEND); gl.blendFunc(gl[from], gl[to]); } else gl.disable(gl.BLEND);
    gl.bindVertexArray(ROWS[name] ? this.layout(ROWS[name]) : null);
    if (bare) gl.colorMask(false, false, false, false);
    if (!POINTS.includes(name)) draw(gl.TRIANGLES);
    if (both || POINTS.includes(name)) draw(gl.POINTS);
    if (bare) gl.colorMask(true, true, true, true);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  layout(rows) {
    const made = vertexArray(this.gl, rows.map(([size, Kind = Float32Array, divisor, columns = 1], i) =>
      [i, new Kind(size * 3 * columns), size, { divisor, columns }]));
    this.arrays.push(made);
    return made.vao;
  }

  dispose() {
    const { gl } = this;
    for (const fb of Object.values(this.targets)) gl.deleteFramebuffer(fb);
    for (const t of this.textures) gl.deleteTexture(t);
    for (const { vao, buffers } of this.arrays) {
      gl.deleteVertexArray(vao);
      for (const b of buffers) gl.deleteBuffer(b);
    }
  }
}
