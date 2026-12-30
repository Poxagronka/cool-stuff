import { BOX } from "./scene-coast.js";
import { RAY_FS } from "./scene-rays-glsl.js";
import { texture, QUAD_VS } from "./scene-gl.js";

function target(gl, w, h) {
  const tex = texture(gl, gl.TEXTURE_2D), fb = gl.createFramebuffer();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fb, w, h };
}

// follow the conducting trunk back from the hit. the electrode offset
// is the same fraction of arc length as for the ribbon vertices.
export function sampleLine(line, { arc, light, motion }) {
  if (!arc || !light[3]) return line.fill(0);
  const total = arc.length[arc.end];
  let node = arc.end;
  for (let i = 0; i < 4; i++) {
    while (node && arc.length[node] > total * (3 - i) / 3 + 1e-6) node = arc.parent[node];
    const t = arc.length[node] / total;
    line[4 * i] = arc.x[node] + t * motion[0];
    line[4 * i + 1] = arc.y[node] + t * motion[1];
    line[4 * i + 2] = arc.z[node] + t * motion[2];
    line[4 * i + 3] = [1.05, 0.58, 0.39, 0.36][i];
  }
  return line;
}

export function lightSources(world) {
  return { world: [QUAD_VS, world], rays: [QUAD_VS, RAY_FS] };
}

export class Lighting {
  constructor(gl, land, mesh) {
    this.gl = gl;
    this.cache = texture(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, land.W, land.H, 0, gl.RGBA, gl.UNSIGNED_BYTE, mesh.cache);
    this.line = new Float32Array(16);
  }

  update({ storm, extra }) {
    return { uLine: sampleLine(this.line, storm), uQuality: extra };
  }

  // borrow the fog pass depth texture. never sample an attached
  // colour buffer from the same pass that is filling it.
  size(w, h, depth) {
    this.release();
    const { gl } = this;
    const span = Math.max(128, Math.min(352, Math.round(w * 0.23 + h * 0.068)));
    this.world = target(gl, span, Math.round(span * BOX.d / BOX.w));
    this.light = target(gl, w, h);
    this.normal = target(gl, w, h);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.maps = { uCache: this.cache, uWorld: this.world.tex, uNormal: this.normal.tex, uLit: this.light.tex };
  }

  draw(painter, f) {
    const { gl, world, normal, light } = this;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, world.fb);
    gl.viewport(0, 0, world.w, world.h);
    painter.use("world", f);
    painter.quad();
    gl.viewport(0, 0, normal.w, normal.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, normal.fb);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
    painter.solids(f, 1);
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, light.fb);
    painter.use("rays", f);
    painter.quad();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  release() {
    if (!this.maps) return;
    const { gl } = this;
    for (const { tex, fb } of [this.light, this.normal, this.world]) {
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fb);
    }
    this.maps = null;
  }

  dispose() {
    this.release();
    this.gl.deleteTexture(this.cache);
  }
}
