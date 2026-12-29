// everything that talks to webgl: the programs, the buffers and the order in
// which one frame is painted.
import * as S from "./scene-glsl.js";
import * as F from "./scene-fog-glsl.js";
import { QUAD_VS, texture, vertexArray } from "./scene-gl.js";
import { BOX } from "./scene-land.js";

const DROPS = 5200, MIST = 260;

export const SOURCES = {
  land: [S.LAND_VS, S.LAND_FS],
  water: [S.WATER_VS, S.WATER_FS],
  rock: [S.ROCK_VS, S.POINT_FS],
  sea: [S.SEA_VS, S.POINT_FS],
  drops: [S.SPRAY_VS, S.POINT_FS],
  mist: [S.SPRAY_VS, S.MIST_FS],
  mote: [S.MOTE_VS, S.CUBE_FS],
  fog: [QUAD_VS, F.FOG_FS],
  over: [QUAD_VS, F.COMPOSITE_FS],
  bank: [QUAD_VS, F.BANK_FS],
};

export class Painter {
  /** takes the linked programs of SOURCES and the noise texture as its own */
  constructor(gl, progs, noise, land, mesh, motes) {
    Object.assign(this, { gl, p: progs, noise, layers: 0 });
    this.half = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    this.map = texture(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, land.W, land.H, 0, gl.RGBA, gl.FLOAT, land.map);
    this.empty = gl.createVertexArray();
    this.solid = this.sheet(mesh.solid);
    this.water = this.sheet(mesh.water);
    this.rock = { ...vertexArray(gl, [[0, mesh.rock.pos, 3], [1, mesh.rock.meta, 4]]), count: mesh.rock.count };
    this.sea = { ...vertexArray(gl, [[0, mesh.sea.pos, 3], [1, mesh.sea.meta, 4]]), count: mesh.sea.count };
    this.spots = mesh.spots;
    this.motes = vertexArray(gl, [[0, new Float32Array(motes * 4), 4, { dynamic: true }]]);
  }

  sheet({ pos, index }) {
    const { gl } = this, a = vertexArray(gl, [[0, pos, 4]]), b = gl.createBuffer();
    gl.bindVertexArray(a.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    a.buffers.push(b);
    return { ...a, count: index.length };
  }

  /** the fog buffer follows the canvas at a share of its resolution */
  size(width, height, scale) {
    const { gl } = this;
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (this.fog?.w === w && this.fog.h === h) return;
    this.dropFog();
    const depth = texture(gl, gl.TEXTURE_2D, { filter: gl.NEAREST });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    const color = texture(gl, gl.TEXTURE_2D);
    if (this.half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const depthFb = gl.createFramebuffer(), colorFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, depthFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, colorFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fog = { w, h, depth, color, depthFb, colorFb };
  }

  dropFog() {
    const { gl, fog } = this;
    if (!fog) return;
    gl.deleteTexture(fog.depth);
    gl.deleteTexture(fog.color);
    gl.deleteFramebuffer(fog.depthFb);
    gl.deleteFramebuffer(fog.colorFb);
  }

  use(name, f) {
    const { gl } = this, { prog, u } = this.p[name];
    gl.useProgram(prog);
    const set = (key, fn, ...v) => u[key] && gl[fn](u[key], ...v);
    set("uVP", "uniformMatrix4fv", false, f.cam.vp);
    set("uInv", "uniformMatrix4fv", false, f.cam.inv);
    set("uEye", "uniform3fv", f.cam.eye);
    set("uCell", "uniform3fv", f.cell);
    set("uBox", "uniform4f", BOX.x0, BOX.z0, 1 / BOX.w, 1 / BOX.d);
    set("uTime", "uniform1f", f.time);
    set("uGrow", "uniform1f", f.grow);
    set("uSquall", "uniform4fv", f.squall);
    set("uWake", "uniform4fv", f.wakes);
    set("uWakeDir", "uniform2fv", f.wakeDirs);
    set("uSpot", "uniform4fv", this.spots);
    set("uUnit", "uniform1f", f.cam.unit * f.dpr);
    set("uDpr", "uniform1f", f.dpr);
    set("uView", "uniform2f", f.vw, f.vh);
    set("uRes", "uniform2f", this.fog.w, this.fog.h);
    [["uMap", this.map], ["uDepth", this.fog.depth], ["uFog", this.fog.color], ["uNoise", this.noise]].forEach(([key, tex], i) => {
      if (!u[key]) return;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(key === "uNoise" ? gl.TEXTURE_3D : gl.TEXTURE_2D, tex);
      gl.uniform1i(u[key], i);
    });
    return u;
  }

  quad() {
    this.gl.bindVertexArray(this.empty);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  solids(f) {
    const { gl } = this;
    for (const [name, sheet] of [["land", this.solid], ["water", this.water]]) {
      this.use(name, f);
      gl.bindVertexArray(sheet.vao);
      gl.drawElements(gl.TRIANGLES, sheet.count, gl.UNSIGNED_INT, 0);
    }
  }

  points(name, cloud, f, share) {
    const { gl } = this;
    this.use(name, f);
    gl.bindVertexArray(cloud.vao);
    gl.drawArrays(gl.POINTS, 0, Math.floor(cloud.count * share));
  }

  /** depth of the ground, then the vapour that stops at it */
  drawFog(f) {
    const { gl, fog } = this;
    gl.viewport(0, 0, fog.w, fog.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fog.depthFb);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    this.solids(f);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fog.colorFb);
    gl.disable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // nothing of the diorama reaches far below the hero
    gl.enable(gl.SCISSOR_TEST);
    const low = Math.max(0, Math.floor((1 - (f.cam.bottom + 260) / f.vh) * fog.h));
    gl.scissor(0, low, fog.w, fog.h - low);
    const u = this.use("fog", f);
    gl.uniform1f(u.uSteps, f.steps);
    gl.uniform4f(u.uPtr, f.air.x, f.air.z, f.air.force, low);
    this.quad();
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  draw(f) {
    const { gl } = this;
    gl.clearColor(0, 0, 0, 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // the driver finishes a program when it is first drawn with. one more layer
    // a frame spreads that over the moment when the land is still under the fog
    const layers = f.whole ? 9 : f.near ? ++this.layers : 0;
    if (layers > 1) this.drawFog(f);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    const u = this.use("bank", f);
    gl.uniform1f(u.uAspect, f.vw / f.vh);
    gl.uniform1f(u.uScroll, f.scroll / f.vh);
    gl.uniform1f(u.uAmount, f.bank);
    gl.uniform4f(u.uStir, f.mouse.x / f.vw, 1 - f.mouse.y / f.vh, f.air.force, 0);
    this.quad();
    if (layers > 2) this.drawCoast(f, layers);
    this.use("mote", f);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.motes.buffers[0]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.motes);
    gl.bindVertexArray(this.motes.vao);
    gl.drawArrays(gl.POINTS, 0, f.motes.length / 4);
    gl.bindVertexArray(null);
  }

  drawCoast(f, layers) {
    const { gl } = this;
    gl.enable(gl.DEPTH_TEST);
    this.solids(f);
    gl.depthMask(false);
    if (layers > 3) this.points("rock", this.rock, f, f.share);
    if (layers > 4) this.points("sea", this.sea, f, f.share);
    if (layers > 5) this.vapour(f);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  vapour(f) {
    const { gl } = this;
    // the mist of the surf lies in the fog, the drops fly in front of it
    let u = this.use("mist", f);
    gl.uniform1f(u.uMist, 1);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.POINTS, 0, MIST);
    gl.disable(gl.DEPTH_TEST);
    this.use("over", f);
    this.quad();
    gl.enable(gl.DEPTH_TEST);
    u = this.use("drops", f);
    gl.uniform1f(u.uMist, 0);
    gl.drawArrays(gl.POINTS, 0, Math.floor(DROPS * f.share));
  }

  dispose() {
    const { gl } = this;
    this.dropFog();
    for (const { prog } of Object.values(this.p)) gl.deleteProgram(prog);
    for (const t of [this.noise, this.map]) gl.deleteTexture(t);
    for (const { vao, buffers } of [this.solid, this.water, this.rock, this.sea, this.motes]) {
      gl.deleteVertexArray(vao);
      for (const b of buffers) gl.deleteBuffer(b);
    }
    gl.deleteVertexArray(this.empty);
  }
}
