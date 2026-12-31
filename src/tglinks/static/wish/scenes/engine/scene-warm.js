// the rehearsal before the rehearsal. one queue of the browser builds the pipelines of all its
// canvases, so a visible one stands still meanwhile, wherever the work comes from. but what one
// context has built the others get for nothing. so on a first visit every program is linked and
// drawn here, on a context of a worker, before there is anything on the page that could stop.
import { programs } from "./scene-gl.js";
import { Rehearsal } from "./scene-rehearsal.js";

onmessage = async ({ data: { sources, foggy, options } }) => {
  try {
    // the samples of the canvas are a part of each pipeline, so the options are those of the page
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2", options), rehearsal = new Rehearsal(gl, foggy);
    await programs(gl, sources, () => {}, { each: made => {
      rehearsal.add(made);
      while (rehearsal.queue.length) rehearsal.play();
    } });
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } finally {
    postMessage(0); // whatever came of it, the page goes on
  }
};
