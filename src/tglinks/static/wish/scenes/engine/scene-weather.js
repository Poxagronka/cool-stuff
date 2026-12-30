// the storm owns timing, targets and worker. the pass owns just the ribbon
// buffers and draws after the fog with depth testing on and writes off.
import { ARC_VERTICES, CHIPS, Storm } from "./scene-storm.js";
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
  const charged = !reduced && (moods.weather.to.storm || storm?.events.some(Boolean));
  const fall = reduced || charged || rain || snow || wet;
  return {
    initial: { ...(fall && FALL), ...(charged && STORM) },
    deferred: !charged && !reduced && { ...(!fall && FALL), ...STORM },
  };
}

export function createWeather(seed, mesh, land, sea, reduced, mood, worker) {
  const storm = new Storm(seed, mesh, land, sea, reduced, mood, worker);
  if (!reduced && mesh.loose) attach(storm.targets, mesh.loose.land.pos.subarray(0, mesh.loose.homes.land.length * 3));
  return storm;
}

// match a site to one of the triangles which actually owns its vertex.
// the worker only needs the original surface, never the moving texels.
function attach({ lists }, corners) {
  const byX = new Map();
  for (const list of lists) for (const site of list) {
    if (site.kind === FIR) continue;
    const x = site.p[0];
    if (!byX.has(x)) byX.set(x, []);
    byX.get(x).push(site);
  }
  for (let i = 0; i < corners.length; i += 4) {
    const row = byX.get(corners[i]);
    if (!row) continue;
    for (const site of row) {
      if (site.p[1] === corners[i + 1] && site.p[2] === corners[i + 2]) site.piece = Math.floor(i / 12);
    }
  }
}

export function stepWeather(storm, mood, dt, squall, cam, count, time, ready) {
  storm.controls(mood);
  if (!storm.reduced) storm.step(dt, squall, cam, count, time, ready);
  return !!storm.arc;
}

export class WeatherPass {
  ready(painter) { return !!painter.p.chip; }

  pins({ scatter, fir }, storm) {
    if (!scatter?.on) return [0, 0, 0];
    const pin = target => {
      if (!target) return 0;
      const base = scatter.bases;
      const triangles = fir.count / 3;
      if (target.kind === FIR) return -(base.fir + target.i / 4 * (triangles + fir.tips) + triangles + 1);
      return target.piece == null ? 0 : base.land + target.piece + 1;
    };
    return [pin(storm.events[0]?.target), pin(storm.events[1]?.target), pin(storm.target)];
  }

  fall(painter, f, warm = false) {
    const { gl, p } = painter;
    const rain = f.storm.rain, snow = f.mood.uFlakes;
    if (!p.fall || (!warm && !rain && !snow)) return;
    gl.bindVertexArray(painter.empty);
    const u = painter.use("fall", f);
    if (rain || warm) {
      const amount = rain * f.extra, small = f.vw < 760;
      gl.uniform1i(u.uType, 0);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, warm ? 1 : crowd(gl, u.uCrowd, small ? PARTICLES.lightRain : PARTICLES.rain, amount));
      if (warm) {
        gl.uniform1i(u.uType, 2);
        gl.drawArrays(gl.POINTS, 0, 1);
        return;
      }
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
    return bolt.vao;
  }

  stroke(painter, f, name, count = 1, share = 1) {
    const { gl, empty } = painter;
    const u = painter.use(name, f);
    if (name === "arc") {
      gl.bindVertexArray(this.ribbon(gl, f.storm.model));
      gl.drawArrays(gl.TRIANGLES, 0, count * 6);
    } else {
      gl.bindVertexArray(empty);
      gl.drawArraysInstanced(gl.POINTS, 0, crowd(gl, u.uCrowd, count, share), 3);
    }
  }

  lightning(painter, f) {
    const { gl, p } = painter, { arc, model, kinds, smoke } = f.storm;
    if (!model || !p.arc || !p.chip) return;
    if (model.ready && this.bolt?.source !== model.source) this.ribbon(gl, model);
    if (arc) this.stroke(painter, f, "arc", arc.written);
    if (kinds[0] >= 0 || kinds[1] >= 0 || smoke[3] >= 0) this.stroke(painter, f, "chip", CHIPS, f.extra);
  }

  dispose(gl) {
    if (!this.bolt) return;
    gl.deleteVertexArray(this.bolt.vao);
    for (const b of this.bolt.buffers) gl.deleteBuffer(b);
  }
}
