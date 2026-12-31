// plays the opening of a coast in node, on a webgl that only takes notes. a pipeline is built
// inside the first draw that needs it, so one that a frame needs before the rehearsal has had it
// is a stutter. it prints each of those, and what the rehearsal built for nothing. it plays the
// opening again with a worker that builds the pipelines first, and with one that is of no help.
// and it asks for a scene where nothing but the processor can draw one.
import path from "node:path";

const load = name => import(path.resolve(name));
const { SOURCES } = await load("scene-draw.js"), { FLUID } = await load("scene-fluid-glsl.js");
const { SCATTER } = await load("scene-scatter.js"), { FLOWN } = await load("scene-away.js");
const LATER = { ...FLUID, ...SCATTER, flown: FLOWN };
const { WHIRL } = await load("scene-gather-glsl.js"), { weatherPrograms } = await load("scene-weather.js");
const { Moods } = await load("scene-moods.js"), { createScene } = await load("scene.js");
const { Camera } = await load("scene-camera.js");
const W = 390, H = 844, named = new Map(), camera = new Camera();
camera.update(W, H, 0, 0);
const learn = sources => { for (const [name, pair] of Object.entries(sources || {})) named.set(pair.join(), name); };
learn({ ...SOURCES, ...LATER, whirl: WHIRL });
for (const weather of ["storm", "calm"]) Object.values(weatherPrograms({ moods: new Moods({ weather }) })).forEach(learn);

/** `drawn` hears the pipeline of every draw, and whether it went into a single pixel */
function notes(canvas, drawn) {
  const none = { rows: [] }, holds = {};
  let prog, vao = none, target, blend = false, func, mask, size;
  const own = {
    getExtension: () => ({ COMPLETION_STATUS_KHR: "COMPLETION_STATUS_KHR", loseContext() {} }),
    checkFramebufferStatus: () => "FRAMEBUFFER_COMPLETE", isContextLost: () => false, getError: () => 0,
    getParameter: () => canvas.card,
    createProgram: () => ({ sources: [] }), createVertexArray: () => ({ rows: [] }),
    shaderSource(s, text) { s.text = text; }, attachShader(p, s) { p.sources.push(s.text); },
    getProgramParameter: (p, what) => what !== "ACTIVE_UNIFORMS" || own.uniforms(p).length,
    uniforms: p => [...p.sources.join("\n").matchAll(/uniform\s+(?:highp\s+)?\w+\s+([^;]+);/g)].flatMap(m => m[1].split(",")),
    getActiveUniform: (p, i) => ({ name: own.uniforms(p)[i].trim() }), getUniformLocation: () => ({}),
    useProgram(p) { prog = p; }, bindVertexArray(v) { vao = v || none; },
    bindFramebuffer(_, f) { target = f; }, bindTexture(kind, t) { holds[kind] = t; },
    texImage2D(kind, level, format) { if (holds[kind]) holds[kind].format = format; },
    framebufferTexture2D(_, at, kind, t) { if (target) (target.at ??= {})[at] = t; },
    // the fog under the pointer: as far as the arch, and thick
    fenceSync: () => ({}), getBufferSubData(kind, at, into) { into.set([camera.eye[2], 1]); },
    enable(what) { if (what === "BLEND") blend = true; }, disable(what) { if (what === "BLEND") blend = false; },
    blendFunc(...f) { func = f; }, colorMask(...m) { mask = m.map(Number).join(""); }, viewport(x, y, ...s) { size = s; },
    vertexAttribPointer(i, n, type) { vao.rows[i] = [n, type]; }, vertexAttribDivisor(i, n) { vao.rows[i][2] = n; },
  };
  const draw = kind => {
    const into = target ? Object.values(target.at).map(t => t.format).sort().join("+") : "canvas";
    const how = [into, blend ? func.join() : "opaque", mask ?? "1111", kind === "POINTS" ? "points" : "triangles", vao.rows.join(" ")];
    drawn([named.get(prog.sources.join()), ...how].join(" | "), size.join() === "1,1");
  };
  for (const kind of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) own[kind] = draw;
  return new Proxy(own, { get: (_, name) => own[name] ?? { drawingBufferWidth: canvas.width, drawingBufferHeight: canvas.height }[name] ??
    (/^[A-Z]/.test(name) ? name : name.startsWith("create") ? () => ({}) : () => {}) });
}

// what a browser may do with the request for scene-warm.js. no other worker is there
const helpers = {
  works(worker, request) {
    globalThis.postMessage = data => worker.onmessage({ data });
    globalThis.onmessage({ data: structuredClone(request) });
  },
  breaks(worker) { setTimeout(() => worker.onerror({})); },
  silent() {},
};

async function helped(kind, reduced) {
  const warm = new Set(), ended = [], timer = globalThis.setTimeout;
  let first, drawn = 0, longest = 0;
  Object.assign(globalThis, {
    onmessage: null,
    OffscreenCanvas: class { getContext() { return notes(this, key => warm.add(key)); } },
    Worker: class {
      constructor(url) { if (!url.pathname.endsWith("scene-warm.js")) throw new Error("only one worker here"); }
      postMessage(request) { helpers[kind](this, request); }
      terminate() { ended.push(kind); }
    },
    // nobody has to wait here for a worker that never answers
    setTimeout: (f, ms = 0, ...rest) => { longest = Math.max(longest, ms); return timer(f, ms > 1000 && kind === "silent" ? 0 : ms, ...rest); },
  });
  await load("scene-warm.js");
  globalThis.onmessage ??= helped.work;
  helped.work = globalThis.onmessage;
  const { used } = await play({
    weather: "storm", fog: 40, reduced, frames: kind === "works" ? 260 : 1, at: kind === "works" ? hands : {},
    heard() { first ??= warm.size; },
    drawn(scene) { drawn++; if (kind !== "works") scene.destroy(); }, // the first grain is enough
  });
  globalThis.setTimeout = timer;
  delete globalThis.OffscreenCanvas;
  delete globalThis.Worker;
  // the programs of the hand are not for the opening
  const missed = used.filter(key => !warm.has(key) && !(key.split(" | ")[0] in LATER));
  return { drawn, longest, ended: !!ended.length, missed, late: warm.size - first };
}

async function play({ frames = 260, at = {}, heard: hear, ...options }) {
  const heard = [], on = { addEventListener: (name, f) => heard.push([name, f]), removeEventListener() {} };
  const built = new Set(), late = new Set(), used = new Set();
  let next, now = 1000, ready;
  const canvas = { clientWidth: W, clientHeight: H, ...on };
  canvas.getContext = () => canvas.gl ??= notes(canvas, (key, warm) => {
    hear?.();
    if (!warm) used.add(key);
    if (!warm && !built.has(key)) late.add(key);
    built.add(key);
  });
  Object.assign(globalThis, on, {
    window: globalThis, innerWidth: W, innerHeight: H, devicePixelRatio: 2, scrollY: 0, document: { ...on, documentElement: on },
    requestAnimationFrame: f => { next = f; return 1; }, cancelAnimationFrame() { next = null; },
    requestIdleCallback: f => setImmediate(f),
  });
  const scene = createScene(canvas, { seed: "live", light: "overcast", ...options, drawn: () => options.drawn?.(scene) });
  const coming = scene.then(s => { ready = s ?? {}; });
  for (let i = 0; i < frames;) {
    await new Promise(go => setTimeout(go, i % 8 ? 0 : 1));
    if (ready) i++;
    at[i]?.(ready, (x, y) => heard.forEach(([name, f]) => name === "pointermove" && f({ clientX: x, clientY: y, buttons: 1 })));
    const frame = next;
    next = null;
    frame?.(now += 1000 / 60);
  }
  await coming;
  ready.destroy?.();
  // the pick draws one pixel in earnest too, so it is not told from its rehearsal
  return { late: [...late], idle: [...built].filter(key => !used.has(key) && !key.startsWith("fluidPick ")), used: [...used] };
}

async function refused(gl) {
  let dismissed = 0;
  const canvas = { card: gl }, crew = { request: {}, dismiss() { dismissed++; } };
  canvas.getContext = () => gl && notes(canvas);
  return [await createScene(canvas, { seed: "live", crew }), dismissed];
}

// after the landing the pointer goes through the land, and then the fog slider goes to 0
const hands = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [200 + i, (_, move) => move(W * (0.6 + 0.2 * Math.cos(i / 9)), H * (0.33 + 0.1 * Math.sin(i / 9)))]));
hands[245] = s => s.set({ fog: 0 });
const slow = [await refused(null), await refused("Google SwiftShader"), await refused("llvmpipe, or similar")];
console.log(JSON.stringify({ slow, played: {
  storm: await play({ weather: "storm", fog: 40, at: hands }),
  clear: await play({ weather: "snow", fog: 0, at: { 190: s => s.set({ weather: "rain", seconds: 0.3 }) } }),
  late: await play({ weather: "calm", fog: 40, at: { 190: s => s.set({ weather: "storm", seconds: 0.3 }) } }),
}, helped: {
  works: await helped("works"), breaks: await helped("breaks"), silent: await helped("silent"),
  reduced: await helped("works", true),
} }));
process.exit(0);
