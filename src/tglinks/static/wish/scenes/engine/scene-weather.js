// the storm owns timing, targets and worker. draw after the fog with depth writes off.
import { ARC_VERTICES } from "./scene-storm.js";
import { Sprites } from "./scene-impact.js";
import { ARC_VS, ARC_FS, CHIP_VS, CHIP_FS } from "./scene-storm-glsl.js";
import { FALL_VS, FALL_FS } from "./scene-rain-glsl.js";
import { crowd, vertexArray } from "./scene-gl.js";
import { PARTICLES } from "./scene-moods.js";
import { FIR } from "./scene-coast.js";

const STORM = { arc: [ARC_VS, ARC_FS], chip: [CHIP_VS, CHIP_FS] };
const FALL = { fall: [FALL_VS, FALL_FS] };

// a running scene can need every program after a set(). a still scene
// needs precipitation immediately and never needs a discharge.
export function weatherPrograms({ reduced, moods, storm }) {
  const { rain, snow, storm: wet } = moods.weather.value;
  const charged = !reduced && (moods.weather.to.storm || storm?.events.length);
  const fall = reduced || charged || rain || snow || wet;
  return {
    initial: { ...(fall && FALL), ...(charged && STORM) },
    deferred: !charged && !reduced && { ...(!fall && FALL), ...STORM },
  };
}

export function stepWeather(storm, mood, dt, squall, cam, count, time, ready) {
  storm.controls(mood);
  if (!storm.reduced) storm.step(dt, squall, cam, count, time, ready);
  return !!storm.arc;
}

export class WeatherPass {
  ready(painter) { return !!painter.p.chip; }

  // pins every tail to what it hit, and returns the pin of the bolt itself
  pin({ scatter, fir }, storm) {
    if (!scatter?.on) return 0;
    const pin = target => {
      if (!target) return 0;
      const base = scatter.bases;
      const triangles = fir.count / 3;
      if (target.kind === FIR) return -(base.fir + target.i / 4 * (triangles + fir.tips) + triangles + 1);
      return target.piece == null ? 0 : base.land + target.piece + 1;
    };
    for (const e of storm.events) e.pin = pin(e.target);
    return pin(storm.target);
  }

  fall(painter, f) {
    const { gl, p } = painter;
    const rain = f.storm.rain, snow = f.mood.uFlakes;
    if (!p.fall || (!rain && !snow)) return;
    gl.bindVertexArray(painter.empty);
    const u = painter.use("fall", f);
    if (rain) {
      const amount = rain * f.extra, small = f.vw < 760;
      gl.uniform1i(u.uType, 0);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, crowd(gl, u.uCrowd, small ? PARTICLES.lightRain : PARTICLES.rain, amount));
      gl.uniform1i(u.uType, 1);
      gl.drawArrays(gl.POINTS, 0, crowd(gl, u.uCrowd, small ? PARTICLES.lightSplash : PARTICLES.splash, amount) * 3);
    }
    if (snow) {
      gl.uniform1i(u.uType, 2);
      gl.drawArrays(gl.POINTS, 0, crowd(gl, u.uCrowd, PARTICLES.snow, f.extra * snow));
    }
  }

  ribbon(gl, model) {
    this.bolt ??= vertexArray(gl, [0, 1, 2].map(loc => [loc, new Float32Array(ARC_VERTICES * 4), 4, { dynamic: true }]));
    const { bolt } = this;
    if (model.ready && bolt.source !== model.source) {
      for (const [i, data] of [model.at, model.tangent, model.phase].entries()) {
        gl.bindBuffer(gl.ARRAY_BUFFER, bolt.buffers[i]);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, model.written * 24));
      }
      bolt.source = model.source;
    }
  }

  lightning(painter, f) {
    const { gl, p } = painter, { arc, model } = f.storm;
    if (!model || !p.arc || !p.chip) return;
    if (model.ready && this.bolt?.source !== model.source) this.ribbon(gl, model);
    if (arc) {
      painter.use("arc", f);
      gl.bindVertexArray(this.bolt.vao);
      gl.drawArrays(gl.TRIANGLES, 0, arc.written * 6);
    }
  }

  aftermath(painter, f) {
    if (!painter.p.chip) return;
    const { gl } = painter, { events, wind, targets } = f.storm;
    const batch = this.batch ??= new Sprites();
    batch.count = 0;
    batch.extra = f.extra;
    for (const e of events) e.draw(batch, wind, targets);
    if (!batch.count) return;
    this.chips ??= vertexArray(gl, [
      [0, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), 2],
      [1, batch.data, 4, { dynamic: true, divisor: 1, columns: 3 }],
    ]);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const u = painter.use("chip", f);
    gl.uniform1f(u.uFocal, 3.6 * (f.cam.scale || f.cam.unit));
    gl.bindVertexArray(this.chips.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.chips.buffers[1]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.data, 0, batch.count * 12);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, batch.count);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  dispose(gl) {
    for (const a of [this.bolt, this.chips]) if (a) {
      gl.deleteVertexArray(a.vao);
      for (const b of a.buffers) gl.deleteBuffer(b);
    }
  }
}
