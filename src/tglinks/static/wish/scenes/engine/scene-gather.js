import { heroHeight, rngOf } from "./scene-coast.js";
import { loadCoast } from "./scene-build.js";
import { PASS } from "./scene-landing-glsl.js";
import { WHIRL } from "./scene-gather-glsl.js";
import { SOURCES } from "./scene-draw.js";
import { Storm } from "./scene-storm.js";
import { weatherPrograms } from "./scene-weather.js";
import { Sea } from "./scene-ocean.js";
import { SCATTER } from "./scene-scatter.js";
import { FLOWN } from "./scene-away.js";
import { FLUID } from "./scene-fluid-glsl.js";
import { noiseData, pause, programs, vertexArray } from "./scene-gl.js";
import { Rehearsal } from "./scene-rehearsal.js";
import { upload } from "./scene-upload.js";

export const STRIKE = 1.94; // the last grains land, the first lightning strikes
const WHIRL_TIME = 0.72, END = 2.14;
const SEA_END = 1.41; // upper bound of the ragged sea front
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// only visible frames count. the first frame with homes has zero displacement
// from the eddy, even if the build ended midway through a slow frame.
export class Opening {
  time = 0;
  spin = 0; // the clock of the eddy: it starts in a hurry and calms down into the streams
  flight = -1;

  step(seconds, ready) {
    const dt = seconds > 0.06 ? 1 / 60 : Math.min(0.04, Math.max(0, seconds));
    this.time += dt;
    this.spin += dt * (1.8 - 0.8 * smooth(0, 0.7, this.flight));
    if (this.leaving) {
      this.flight = Math.max(0, this.flight - 2.4 * dt);
      if (!this.flight) this.resume();
      return;
    }
    const before = this.flight;
    if (before >= 0) this.flight = Math.min(END, before + dt);
    else if (ready && this.time + 1e-8 >= WHIRL_TIME) this.flight = 0;
    this.strike = before < STRIKE && this.flight >= STRIKE;
    this.done = this.flight >= END;
  }

  resume() {
    this.leaving?.();
    this.leaving = null;
  }
}

export class Gather extends Opening {
  constructor(seed, small) {
    super();
    this.count = small ? 45056 : 122880;
    this.salt = Math.floor(rngOf(seed + "/current")() * 16777216);
  }

  async boot(gl, check) {
    const { whirl } = await programs(gl, { whirl: WHIRL }, check, { first: true });
    try { check(); }
    catch (err) { gl.deleteProgram(whirl.prog); throw err; }
    this.whirl = whirl;
    // nothing stands there before the coast is built, but a draw without it would be another pipeline
    this.blank = vertexArray(gl, [[0, new Float32Array(3 * this.count), 3], [1, new Uint8Array(4 * this.count), 4]]);
  }

  active(name) {
    return this.flight < (name === "sea" || name === "water" ? SEA_END : STRIKE);
  }

  aim({ rock, sea }) {
    const n = Math.min(sea.count, Math.max(this.count - rock.count, Math.floor(0.34 * this.count)));
    this.leads = [Math.min(rock.count, this.count - n), n];
  }

  uniforms({ vw, vh, cam, dpr, mouse, wind, moods, stir, push }, scroll) {
    const l = moods.light.value, w = moods.air, wide = vw >= 760, unit = cam.scale ?? cam.unit;
    const at = stir.inside ? stir : mouse;
    const left = wide ? 0.41 : -0.15, base = heroHeight(vh) * (wide ? 1.27 : 0.78);
    return {
      uFlow: [this.spin, Math.max(0, this.flight), this.salt, w.wind],
      uLens: [unit * dpr, l.power * w.dim, l.key[0] * l.strength, l.key[1] * l.strength],
      uHand: [2 * at.x / vw - 1, 1 - 2 * at.y / vh, push?.radius ?? 0.25, Math.max(wind.force, push?.strength || 0)],
      uFrame: [vw / (2 * unit), vh / (2 * unit), 2 * left - 1, 1 - 2 * (base - scroll) / vh],
      uLeads: this.leads,
    };
  }

  draw(scene, scroll) {
    const { gl, cam } = scene;
    this.rehearsal?.play();
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.dust(gl, cam, this.uniforms(scene, scroll));
  }

  dust(gl, cam, values, paint) {
    if (!this.whirl || this.flight >= STRIKE - PASS) return;
    const { prog, u } = this.whirl;
    gl.useProgram(prog);
    gl.uniformMatrix4fv(u.uVP, false, cam.vp);
    for (const k of ["uFlow", "uLens", "uHand", "uFrame"]) gl.uniform4fv(u[k], values[k]);
    const [rock, sea] = paint ? this.leads : [this.count, 0], stride = rock + sea;
    const cloud = (route, offset, count, vao) => {
      if (!count) return;
      gl.uniform4f(u.uRoute, route, offset, stride, this.count);
      gl.bindVertexArray(vao);
      // a smaller coast can accept several grains at a single destination
      if (stride < this.count) gl.drawArraysInstanced(gl.POINTS, 0, count, Math.ceil(this.count / stride));
      else gl.drawArrays(gl.POINTS, 0, count);
    };
    if (!paint) return cloud(-1, 0, this.count, this.blank.vao);
    cloud(0, 0, rock, paint.rock.vao);
    if (this.flight < SEA_END - PASS) cloud(1, rock, sea, paint.sea.vao);
  }

  // first a quiet sheet, then wind, low vapour, and finally the full key
  frame(scene, scroll, mood) {
    const t = this.flight;
    const wind = smooth(0.75, 1.88, t), veil = smooth(1.27, 2.05, t), dawn = smooth(1.42, END, t);
    if (t < 0.55) {
      const motes = scene.specks, amount = smooth(0, 0.55, t);
      for (let i = 3; i < motes.length; i += 4) motes[i] *= amount;
    }
    mood.uKey[3] *= 0.48 + 0.52 * dawn;
    mood.uExposure *= 0.48 + 0.52 * dawn;
    mood.uLight[2] *= 0.28 + 0.72 * dawn;
    mood.uSea = mood.uSea.map(v => v * (0.12 + 0.88 * wind));
    mood.uAmount *= veil;
    Object.assign(mood, this.uniforms(scene, scroll), { uVeil: veil, uDawn: dawn });
    return this;
  }

  dispose(gl) {
    this.resume();
    if (this.whirl) {
      gl.deleteProgram(this.whirl.prog);
      gl.deleteVertexArray(this.blank.vao);
      for (const b of this.blank.buffers) gl.deleteBuffer(b);
    }
    this.whirl = null;
    this.rehearsal?.dispose();
    this.rehearsal = null;
  }
}

// the way back, for a change of coast: the land goes up into the eddy, and the scene is
// gone for good. what it returns lets the next one go on with the same dust. `still` is
// the last frame, it covers the page until the next scene has drawn its first.
export async function release(scene) {
  const { gl, seed, small, canvas } = scene;
  const gone = () => scene.dead || document.hidden;
  if (scene.reduced || gone()) return scene.destroy();
  try {
    if (!scene.gather) {
      const g = new Gather(seed, small);
      await g.boot(gl, () => { if (gone()) throw new Error("the scene is gone"); });
      g.aim(scene.mesh);
      g.flight = END;
      scene.gather = g;
    }
    const g = scene.gather;
    if (g.flight < 0) scene.tick(performance.now());
    else await new Promise(resolve => { g.leaving = resolve; });
    if (gone()) return;
    const still = canvas.cloneNode();
    still.getContext("2d").drawImage(canvas, 0, 0);
    return {
      still, dust: { time: g.time, spin: g.spin, salt: g.salt }, time: scene.time, tilt: scene.cam.tilt,
      mouse: scene.mouse, wind: scene.wind, pointer: scene.pointer, pace: scene.pace,
      place: scene.moods.light.place,
    };
  } catch (error) {
    if (!gone()) console.warn("coast change:", error);
  } finally {
    scene.destroy();
  }
}

// a worker builds all the pipelines first, see scene-warm.js. where it cannot, or is not done in
// eight seconds, the page goes on without it and builds them itself while the grains whirl.
const warmed = (request, signal) => new Promise(go => {
  if (!globalThis.OffscreenCanvas) return go();
  const worker = new Worker(new URL("./scene-warm.js", import.meta.url), { type: "module" });
  const end = () => { worker.terminate(); go(); };
  worker.onmessage = worker.onerror = end;
  signal.addEventListener("abort", end, { once: true });
  setTimeout(end, 8000);
  worker.postMessage(request);
}).catch(() => {});

// every restore has its own build. late results cannot revive a lost canvas.
export async function raise(scene) {
  const { gl, seed, gather, reduced } = scene;
  scene.controller = new AbortController();
  const { signal } = scene.controller;
  const check = () => {
    signal.throwIfAborted();
    if (gl.isContextLost()) throw new Error("context lost");
  };
  const linked = {};
  let paint;
  try {
    const scatter = !reduced && (!scene.mesh || scene.mesh.loose) &&
      (gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    const { initial, deferred } = weatherPrograms(scene);
    const sources = { ...SOURCES, ...initial };
    // the dust of another coast is on the screen already, and it must not wait. a canvas that came
    // back waits: on a driver without the programs its first frame would take a second
    if (!scene.still) {
      const all = { ...(gather && { whirl: WHIRL }), ...sources };
      await warmed({ sources: all, foggy: scene.moods.fog > 0 && !scene.owner, options: gl.getContextAttributes() }, signal);
      check();
    }
    if (gather) {
      gather.rehearsal = null; // it went with the context that is lost
      await gather.boot(gl, check);
    }
    // the pointer moves the grains only when they lie, so its programs come after the flight
    scene.deferred = (deferred || !reduced) && { ...deferred, ...(!reduced && FLUID), ...(scatter && { ...SCATTER, flown: FLOWN }) };
    scene.linking = !!deferred;
    const link = programs(gl, sources, check, { each(p) {
      linked[p[0]] = p[1];
      gather?.rehearsal?.add(p);
    } });
    // the first programs are read while the pipeline of the whirl is built
    if (gather?.flight < 0) {
      gather.rehearsal = new Rehearsal(gl, scene.moods.fog > 0);
      gather.rehearsal.add(["whirl", gather.whirl]);
      scene.dead = false;
      scene.tick(performance.now());
      gl.flush();
    }
    // the coast goes to the gpu while the programs are still on their way
    const rise = async () => {
      const data = await (scene.mesh ? noiseData().then(noise => ({ noise })) : loadCoast(scene.crew, signal));
      check();
      if (data.mesh) {
        const sea = new Sea(data.sea);
        Object.assign(scene, { mesh: data.mesh, land: data.land, sea });
        if (reduced) scene.crew.dismiss();
        // the worker that built the coast goes on to solve the lightning
        scene.storm = new Storm(seed, scene.mesh, scene.land, sea, reduced, scene.moods.frame(0), scene.crew.workers[0]);
        scene.cam.update(scene.vw, scene.vh, Math.max(0, scrollY), scene.time);
      }
      await pause();
      check();
      return Promise.all([upload(scene, linked, data.noise, scatter, check), !reduced && scene.storm.prime(scene.cam, scene.time)]);
    };
    [[paint]] = await Promise.all([rise(), link]);
    check();
    gather?.aim(scene.mesh);
    scene.activate(paint);
  } catch (err) {
    if (gl.isContextLost()) return;
    if (paint && scene.paint !== paint) paint.dispose();
    else if (!paint) for (const { prog } of Object.values(linked)) gl.deleteProgram(prog);
    if (signal.aborted) return;
    console.warn("wishlist scene:", err);
    scene.destroy();
    scene.failed?.();
  }
}
