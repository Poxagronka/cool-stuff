// everything that talks to webgl: the programs, the buffers and the order in
// which one frame is painted.
import * as S from "./scene-glsl.js";
import { FIR_FS, FIR_VS } from "./scene-fir-glsl.js";
import { Scatter } from "./scene-scatter.js";
import { Away } from "./scene-away.js";
import { drift, runs } from "./scene-tiles.js";
import { Fluid } from "./scene-fluid.js";
import * as F from "./scene-fog-glsl.js";
import * as Sea from "./scene-sea-glsl.js";
import { WeatherPass } from "./scene-weather.js";
import { BACK_FS, CLOUD_FS } from "./scene-sky-glsl.js";
import { Lighting } from "./scene-light.js";
import { PARTICLES } from "./scene-moods.js";
import { FIELD, geography, heroHeight, TITLE } from "./scene-coast.js";
import { crowd, QUAD_VS, texture, UNITS, vertexArray } from "./scene-gl.js";
import { Rehearsal } from "./scene-rehearsal.js";

// in the order in which the driver gets them: the short ones, those with one long shader, those
// with two. so the rehearsal of the pipelines begins early and seldom waits for a program
export const SOURCES = {
  mote: [S.MOTE_VS, S.CUBE_FS],
  over: [QUAD_VS, F.COMPOSITE_FS],
  back: [QUAD_VS, BACK_FS],
  light: [QUAD_VS, Sea.LIGHT_FS],
  fog: [QUAD_VS, F.FOG_FS],
  clouds: [QUAD_VS, CLOUD_FS],
  grain: [Sea.GRAIN_VS, S.POINT_FS],
  land: [S.LAND_VS, S.LAND_FS],
  water: [Sea.WATER_VS, Sea.WATER_FS],
  fir: [FIR_VS, FIR_FS],
  spray: [S.SPRAY_VS, S.SPRAY_FS],
};
// what is drawn with one half of a program, see either()
const HALVES = { world: ["light", 0], rays: ["light", 1], rock: ["grain", 0], sea: ["grain", 1] };

export class Painter {
  /** takes the linked programs of SOURCES and the noise texture as its own */
  constructor(gl, progs, noise, land, mesh, motes, sea) {
    Object.assign(this, { gl, p: progs, noise });
    this.geo = { ...geography(land), ...sea.uniforms };
    this.lamp = new Lighting(gl, land, mesh);
    this.half = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    this.map = texture(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, land.W, land.H, 0, gl.RGBA, gl.FLOAT, land.map);
    this.field = texture(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, FIELD.pixels, FIELD.pixels, 0, gl.RGBA, gl.UNSIGNED_BYTE, mesh.field);
    const { width, height, data, eye } = mesh.air;
    this.geo.uAirEye = eye;
    this.airMap = texture(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data);
    this.empty = gl.createVertexArray();
    this.solid = this.sheet(mesh.solid);
    this.water = this.sheet(mesh.water);
    this.rock = { ...vertexArray(gl, [[0, mesh.rock.pos, 3], [1, mesh.rock.meta, 4], [2, mesh.rock.normals, 3]]), count: mesh.rock.count };
    // the sea has no normals, but another layout of the vertices would be another pipeline
    this.sea = { ...vertexArray(gl, [[0, mesh.sea.pos, 3], [1, mesh.sea.meta, 4], [2, mesh.sea.meta, 3]]), count: mesh.sea.count };
    const { mesh: fir, tips, roots, forms } = mesh.trees;
    const branches = new Float32Array(fir.length + tips.length);
    branches.set(fir);
    branches.set(tips, fir.length);
    this.fir = {
      ...vertexArray(gl, [[0, branches, 4], [1, roots, 4, { divisor: 1 }], [2, forms, 4, { divisor: 1 }]]),
      count: fir.length / 4, tips: tips.length / 4,
    };
    this.grove = mesh.trees.count;
    this.waves = sea.upload(gl);
    this.weather = new WeatherPass();
    this.spots = mesh.spots;
    this.motes = vertexArray(gl, [[0, new Float32Array(motes * 4), 4, { dynamic: true }]]);
  }

  // the programs that come later have a rehearsal of their own, one look a frame. for an owner the
  // clouds are there again: without the worker, a scene that began in a fog has only one look of them
  learn(late, owner) {
    this.late = late;
    this.rehearsal = new Rehearsal(this.gl);
    for (const made of Object.entries({ ...(owner && { clouds: this.p.clouds }), ...late })) this.rehearsal.add(made);
  }

  rehearse() {
    this.rehearsal.play();
    if (this.rehearsal.queue.length) return;
    Object.assign(this.p, this.late);
    this.rehearsal.dispose();
    this.rehearsal = null;
  }

  loose({ land, waves, homes }, scale) {
    this.scatter = new Scatter(this.gl, this.p, homes, scale);
    Object.assign(this.scatter.bases, { rays: 0, arc: 0, chip: 0 });
    this.solid.pieces = { ...this.sheet(land), tiles: land.tiles };
    this.water.pieces = { ...this.sheet(waves), tiles: waves.tiles };
    for (const { pieces: p } of [this.solid, this.water]) {
      const first = p.tiles[0].loose[0]; // the pieces stand behind the mesh
      p.all = [[first, p.count - first, true]];
    }
  }

  sheet({ pos, index, relief }) {
    const { gl } = this, rows = [[0, pos, 4]];
    if (relief) rows.push([1, relief, 4]);
    const a = vertexArray(gl, rows), b = gl.createBuffer();
    gl.bindVertexArray(a.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    a.buffers.push(b);
    return { ...a, count: index.length };
  }

  /** the fog buffer follows the canvas at a share of its resolution */
  size(width, height, scale) {
    this.w = Math.max(1, Math.round(width * scale));
    this.h = Math.max(1, Math.round(height * scale));
  }

  prepare(fog) {
    const { gl, w, h } = this;
    if (this.fog?.w !== w || this.fog.h !== h) {
      this.dropFog();
      const depth = texture(gl, gl.TEXTURE_2D, { filter: gl.NEAREST });
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      this.lamp.size(w, h, depth);
      this.fog = { w, h, depth };
    }
    if (!fog || this.fog.color) return;
    const color = texture(gl, gl.TEXTURE_2D);
    if (this.half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const colorFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, colorFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    Object.assign(this.fog, { color, colorFb });
  }

  dropFog() {
    const { gl, fog } = this;
    if (!fog) return;
    gl.deleteTexture(fog.depth);
    if (fog.color) {
      gl.deleteTexture(fog.color);
      gl.deleteFramebuffer(fog.colorFb);
    }
    this.fog = null;
  }

  // all programs share the same texture units. restoring the bindings once
  // after scatter also covers a resize during a transition.
  bind() {
    const { gl, fog } = this;
    for (const [name, { target, texture: tex }] of Object.entries(this.waves)) {
      gl.activeTexture(gl.TEXTURE0 + UNITS[name]);
      gl.bindTexture(target, tex);
    }
    const textures = [this.map, fog?.depth, fog?.color || this.map, this.noise, this.field];
    textures[UNITS.uAirMap] = this.airMap;
    for (const key in this.lamp.maps) textures[UNITS[key]] = this.lamp.maps[key];
    textures.forEach((tex, i) => {
      if (!tex) return;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(i === 3 ? gl.TEXTURE_3D : gl.TEXTURE_2D, tex);
    });
  }

  use(name, f) {
    const { gl } = this, [whole, half] = HALVES[name] || [name], program = this.p[whole], { prog, u } = program;
    gl.useProgram(prog);
    // the colour pass reuses the depth pass's uniforms, including scatter
    const known = program.frame === f.uniforms;
    if (known && program.name === name) return u;
    Object.assign(program, { name, frame: f.uniforms });
    if (!program.ready) {
      for (const key in UNITS) if (u[key]) gl.uniform1i(u[key], UNITS[key]);
      if (u.uTwigs) gl.uniform2i(u.uTwigs, this.fir.count / 3, this.fir.count / 3 + this.fir.tips);
      if (u.uSpot) gl.uniform4fv(u.uSpot, this.spots);
      for (const [k, v] of Object.entries(this.geo)) {
        if (u[k]) gl[v.length ? "uniform" + v.length + "fv" : "uniform1f"](u[k], v);
      }
      program.ready = true;
    }
    if (!known) {
      for (const k in u) {
        const v = f.uniforms[k];
        if (v !== undefined) gl[v.length ? "uniform" + Math.min(v.length, 4) + "fv" : "uniform1f"](u[k], v);
      }
      if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, f.cam.vp);
      if (u.uInv) gl.uniformMatrix4fv(u.uInv, false, f.cam.inv);
    }
    if (half !== undefined) gl.uniform1i(u.uPart, half);
    const flight = f.gather?.active(name);
    if (u.uFlight && (flight || !program.resting)) {
      gl.uniform1f(u.uFlight, flight ? f.gather.flight : -1);
      program.resting = !flight;
    }
    if (flight && u.uPiece) gl.uniform1i(u.uPiece, this.scatter?.bases[name] ?? -1);
    if (this.scatter && (this.scatter.on || (flight && u.uPiece))) this.scatter.bind(u, name);
    else if (u.uBase) gl.uniform1i(u.uBase, -1);
    return u;
  }

  quad() {
    this.gl.bindVertexArray(this.empty);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  /** the land, the sea and the firs. `depth` is 1 for the normals of the light, 2 for the land alone */
  solids(f, depth) {
    const { gl, scatter } = this, g = f.gather;
    for (const [name, sheet] of [["land", this.solid], ["water", this.water]].slice(0, depth === 2 ? 1 : 2)) {
      if (g && g.flight < (name === "land" ? 0.57 : 0.24)) continue;
      const u = this.use(name, f), { pieces } = sheet;
      gl.uniform1i(u.uDepthOnly, depth);
      const parts = pieces && (g?.active(name) ? pieces.all : scatter.on && pieces.parts);
      gl.bindVertexArray((parts ? pieces : sheet).vao);
      for (const [start, count, loose] of parts || [[0, sheet.count]]) {
        gl.uniform1i(u.uBase, loose && scatter.on ? scatter.bases[name] : -1);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, start * 4);
      }
    }
    if (depth === 2 || g?.flight < 1.2) return;
    const u = this.use("fir", f), trees = Math.max(f.trees, crowd(gl, u.uGrove, this.grove, f.extra));
    gl.uniform1i(u.uDepthOnly, depth);
    gl.bindVertexArray(this.fir.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, this.fir.count, trees);
    if (depth) return;
    gl.depthMask(false);
    gl.drawArraysInstanced(gl.POINTS, this.fir.count, crowd(gl, u.uCrowd, this.fir.tips, f.extra), trees);
    gl.depthMask(true);
  }

  points(name, cloud, f, share) {
    const { gl } = this;
    const u = this.use(name, f);
    gl.bindVertexArray(cloud.vao);
    gl.drawArrays(gl.POINTS, 0, crowd(gl, u.uCrowd, cloud.count, share));
  }

  /** the vapour that stops at the ground */
  drawFog(f) {
    const { gl, fog } = this;
    gl.viewport(0, 0, fog.w, fog.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fog.colorFb);
    gl.disable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // nothing of the diorama reaches far below the hero
    const low = Math.max(0, Math.floor((1 - (f.cam.bottom + 260) / f.vh) * fog.h));
    gl.viewport(0, low, fog.w, fog.h - low);
    // composite the two winds into the same low-resolution target when
    // it exists. clear air needs just the clouds directly on the canvas.
    this.use("clouds", f);
    this.quad();
    gl.enable(gl.BLEND);
    const u = this.use("fog", f);
    gl.uniform1f(u.uFoot, low);
    this.quad();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** the wake of the hand in the fog, for the march */
  stir(f) {
    if (!this.half || !this.p.fluidBed) return { uSeen: 0 };
    this.fluid ??= new Fluid(this.gl, f.share < 0.5 || Math.min(f.vw, f.vh) < 700);
    return this.fluid.step(this, f, f.push?.hand);
  }

  draw(f) {
    const { gl } = this;
    if (this.rehearsal) this.rehearse();
    gl.clearColor(0, 0, 0, 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const fog = f.near && f.mood.uLayer[0] > 0 && f.mood.uVeil !== 0;
    if (f.near) this.prepare(fog);
    f.uniforms = {
      uDawn: 1, uVeil: 1,
      ...f.mood, ...f.sky, ...f.storm.uniforms(), ...this.lamp.update(f),
      uHero: [f.vw, f.vh, heroHeight(f.vh), f.scroll], uSquall: f.squall, uEye: f.cam.eye, uTime: f.time,
      uUnit: f.cam.unit * f.dpr, uDpr: f.dpr,
      uCoarse: f.share ** -0.25, uView: [f.vw, f.vh], uSteps: f.steps,
      uRes: fog ? [this.w, this.h] : [gl.drawingBufferWidth, gl.drawingBufferHeight],
      uScroll: f.scroll / f.vh, uAspect: f.vw / f.vh,
    };
    const { scatter } = this;
    if (scatter) {
      const sheets = [this.solid.pieces, this.water.pieces];
      scatter.on = f.near && !!f.push && !!this.p.sim && drift(sheets, f.dt, f.push, scatter.scale);
      if (scatter.on) scatter.step(f.dt, f.push, {
        rock: Math.ceil(this.rock.count * f.share * 1.07), sea: Math.ceil(this.sea.count * f.share * 1.07),
        fir: Math.ceil(f.trees * 1.07 + 1) * (this.fir.count / 3 + this.fir.tips),
      });
      if (scatter.on) for (const s of sheets) s.parts = runs(s.tiles);
      if (f.near) scatter.prepareSmoke(f.dt, f.cam.vp);
    }
    f.uniforms.uPin = this.weather.pin(this, f.storm);
    this.bind();
    // it goes on after the last piece has landed, so that the light does not jump
    this.flown = scatter?.on && this.p.flown ? 1 : Math.max(0, (this.flown ?? 0) - 0.7 * f.dt);
    f.uniforms.uFlown = this.flown;
    if (this.flown) (this.away ??= new Away(gl)).step(this, f, UNITS.uAway);
    const wake = fog ? this.stir(f) : {};
    if (f.near) this.lamp.draw(this, f);
    Object.assign(f.uniforms, wake);
    if (fog) this.drawFog(f);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    if (f.uniforms.uDawn || f.mood.uAmount) {
      const u = this.use("back", f);
      gl.uniform4f(u.uStir, f.mouse.x / f.vw, 1 - f.mouse.y / f.vh, f.air.force, 0);
      this.quad();
    }
    if (f.near) {
      this.drawCoast(f, fog);
      scatter?.smoke();
    }
    this.use("mote", f);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.motes.buffers[0]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.motes);
    gl.bindVertexArray(this.motes.vao);
    gl.drawArrays(gl.POINTS, 0, f.motes.length / 4);
    if (f.near) {
      this.title(f);
      // the broad shade behind the words would turn even white embers grey
      if (f.storm.events.length && !f.gather?.active("land")) this.weather.aftermath(this, f);
    }
    gl.bindVertexArray(null);
  }

  title(f) {
    const { gl } = this, wide = f.vw >= 760;
    const line = k => (heroHeight(f.vh) * k - f.scroll) / f.vh;
    const spread = f.gather ? Math.min(1, 0.001 + f.gather.flight * 2.7) : 1;
    const [full, last, from, to] = wide ? TITLE : [1, 1, 0.78 - 0.16 * spread, 0.78];
    const start = line(from), end = line(to), right = full + (last - full) * spread;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    gl.viewport(0, 0, Math.ceil(right * w), Math.ceil((1 - Math.max(0, start)) * h));
    // let the page show through without quantizing a second copy of its grey
    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform4f(this.use("over", f).uTitle, full, wide ? right : 1.01, start, end);
    this.quad();
    gl.viewport(0, 0, w, h);
  }

  drawCoast(f, fog) {
    const { gl } = this, t = f.gather?.flight ?? 9;
    gl.enable(gl.DEPTH_TEST);
    if (!f.gather) {
      // near land hides land behind it: its depth first, so that only what is seen is lit
      gl.colorMask(false, false, false, false);
      this.solids(f, 2);
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.LEQUAL);
    }
    this.solids(f, 0);
    gl.depthFunc(gl.LESS);
    gl.depthMask(false);
    if (t >= 0.52) this.points("rock", this.rock, f, f.share);
    if (t >= 0.19) this.points("sea", this.sea, f, f.share);
    f.gather?.dust(gl, f.cam, f.mood, this);
    if (f.mood.uVeil !== 0) this.vapour(f, fog);
    // no lightning without a land to strike
    if (!f.gather?.active("land")) this.weather.lightning(this, f);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  spray(f, mist) {
    const { gl } = this;
    const weight = Math.min(1, f.mood.uSea[2] + f.squall[0]);
    if (weight <= 0) return;
    const u = this.use("spray", f);
    gl.uniform1f(u.uMist, mist ? 1 : 0);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.POINTS, 0, crowd(gl, u.uCrowd, mist ? PARTICLES.mist : PARTICLES.spray, f.extra * weight));
  }

  vapour(f, fog) {
    const { gl } = this;
    this.spray(f, true);
    gl.disable(gl.DEPTH_TEST);
    const u = this.use(fog ? "over" : "clouds", f);
    if (fog) gl.uniform4f(u.uTitle, 0, 0, 0, 0);
    this.quad();
    gl.enable(gl.DEPTH_TEST);
    this.weather.fall(this, f);
    this.spray(f, false);
  }

  dispose() {
    const { gl } = this;
    this.dropFog();
    this.lamp.dispose();
    this.fluid?.dispose();
    for (const { texture: tex } of Object.values(this.waves)) gl.deleteTexture(tex);
    this.weather.dispose(gl);
    this.scatter?.dispose();
    this.away?.dispose();
    this.rehearsal?.dispose();
    for (const { prog } of Object.values({ ...this.p, ...this.late })) gl.deleteProgram(prog);
    for (const t of [this.noise, this.map, this.field, this.airMap]) gl.deleteTexture(t);
    const arrays = [this.solid, this.water, this.rock, this.sea, this.motes, this.fir, this.solid.pieces, this.water.pieces];
    for (const { vao, buffers } of arrays.filter(Boolean)) {
      gl.deleteVertexArray(vao);
      for (const b of buffers) gl.deleteBuffer(b);
    }
    gl.deleteVertexArray(this.empty);
  }
}
