// plays the opening of a coast in node, on a webgl that only takes notes. a pipeline is built
// inside the first draw that needs it, so one that a frame needs before the rehearsal has had it
// is a stutter. it prints each of those, and what the rehearsal built for nothing. it plays the
// opening again with a worker that builds the pipelines first, and with one that is of no help.
// it asks for a scene where nothing but the processor can draw one, and where a program is refused.
import path from "node:path";

const load = name => import(path.resolve(name));
const { SOURCES } = await load("scene-draw.js"), { FLUID } = await load("scene-fluid-glsl.js");
const { SCATTER } = await load("scene-scatter.js"), { FLOWN } = await load("scene-away.js");
const LATER = { ...FLUID, ...SCATTER, flown: FLOWN };
const { WHIRL } = await load("scene-gather-glsl.js"), { weatherPrograms } = await load("scene-weather.js");
const { Moods } = await load("scene-moods.js"), { createScene } = await load("scene.js"), { programs } = await load("scene-gl.js");
const { Camera } = await load("scene-camera.js"), { Fluid } = await load("scene-fluid.js");
const { UNITS } = await load("scene-gl.js");
const W = 390, H = 844, named = new Map(), camera = new Camera();
camera.update(W, H, 0, 0);
const learn = sources => { for (const [name, pair] of Object.entries(sources || {})) named.set(pair.join(), name); };
learn({ ...SOURCES, ...LATER, whirl: WHIRL });
for (const weather of ["storm", "calm"]) Object.values(weatherPrograms({ moods: new Moods({ weather }) })).forEach(learn);

/** `drawn` hears the pipeline of every draw, and whether it went into a single pixel */
function notes(canvas, drawn) {
  const none = { rows: [] }, holds = {}, units = {}, air = canvas.air = new Set();
  let unit, prog, vao = none, target, blend = false, func, mask, size;
  const own = {
    getExtension: () => ({ COMPLETION_STATUS_KHR: "COMPLETION_STATUS_KHR", loseContext() {} }),
    checkFramebufferStatus: () => "FRAMEBUFFER_COMPLETE", isContextLost: () => !!canvas.lost, getError: () => 0,
    getParameter: () => canvas.card,
    createProgram: () => ({ sources: [] }), createVertexArray: () => ({ rows: [] }),
    shaderSource(s, text) { s.text = text; }, attachShader(p, s) { p.sources.push(s.text); }, deleteShader(s) { s.text = "deleted"; },
    linkProgram(p) { p.refused = canvas.refuses?.(named.get(p.sources.join())); }, getProgramInfoLog: () => "metal says no",
    getProgramParameter: (p, what) => what === "LINK_STATUS" ? !p.refused : what !== "ACTIVE_UNIFORMS" || own.uniforms(p).length,
    uniforms: p => [...p.sources.join("\n").matchAll(/uniform\s+(?:highp\s+)?\w+\s+([^;]+);/g)].flatMap(m => m[1].split(",")),
    getActiveUniform: (p, i) => ({ name: own.uniforms(p)[i].trim() }), getUniformLocation: () => ({}),
    useProgram(p) { prog = p; }, bindVertexArray(v) { vao = v || none; },
    bindFramebuffer(_, f) { target = f; }, bindTexture(kind, t) { holds[kind] = units[unit] = t; },
    activeTexture(at) { unit = at; }, createTexture: () => ({}),
    texImage2D(kind, level, format) { if (holds[kind]) holds[kind].format = format; },
    framebufferTexture2D(_, at, kind, t) { if (target) (target.at ??= {})[at] = t; },
    // the fog under the pointer: as far as the arch, and thick
    fenceSync: () => ({}), getBufferSubData(kind, at, into) { into.set([camera.eye[2], 1]); },
    enable(what) { if (what === "BLEND") blend = true; }, disable(what) { if (what === "BLEND") blend = false; },
    blendFunc(...f) { func = f; }, colorMask(...m) { mask = m.map(Number).join(""); }, viewport(x, y, ...s) { size = s; },
    vertexAttribPointer(i, n, type) { vao.rows[i] = [n, type]; }, vertexAttribDivisor(i, n) { vao.rows[i][2] = n; },
  };
  // a pipeline knows the vertices only as far as its program reads them
  const read = p => p.sources[0].match(/layout\(location = \d+\) in/g)?.length ?? 0;
  const draw = kind => {
    const into = target ? Object.values(target.at).map(t => t.format).sort().join("+") : "canvas";
    const how = [into, blend ? func.join() : "opaque", mask ?? "1111", kind === "POINTS" ? "points" : "triangles", vao.rows.slice(0, read(prog)).join(" ")];
    // the map of the air is one texture for good
    if (size.join() !== "1,1" && prog.sources.join().includes("uAirMap")) air.add(units[`TEXTURE0${UNITS.uAirMap}`]);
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

async function helped(kind, who = { owner: true }) {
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
    weather: "storm", fog: 40, ...who, frames: kind === "works" ? 260 : 1, at: kind !== "works" ? {} : who.owner ? hands : stir,
    heard() { first ??= warm.size; },
    drawn(scene) { drawn++; if (kind !== "works") scene.destroy(); }, // the first grain is enough
  });
  globalThis.setTimeout = timer;
  delete globalThis.OffscreenCanvas;
  delete globalThis.Worker;
  // the programs of the hand are not for the opening
  const missed = used.filter(key => !warm.has(key) && !(key.split(" | ")[0] in LATER));
  return { drawn, longest, ended: !!ended.length, missed, idle: [...warm].filter(key => !used.includes(key)), late: warm.size - first };
}

async function play({ frames = 260, at = {}, heard: hear, refuses, ...options }) {
  const heard = [], on = { addEventListener: (name, f) => heard.push([name, f]), removeEventListener() {} };
  const built = new Set(), late = new Set(), used = new Set();
  let next, now = 1000, ready, shaded;
  const canvas = { clientWidth: W, clientHeight: H, refuses, heard, ...on };
  canvas.getContext = () => canvas.gl ??= notes(canvas, (key, warm) => {
    hear?.(key, warm);
    if (!warm && key.startsWith("over | canvas | ZERO,")) shaded = true;
    if (!warm && key.startsWith("chip |") && !shaded) throw new Error("the shade behind the title would dim the fire");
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
    at[i]?.(ready, (x, y) => heard.forEach(([name, f]) => name === "pointermove" && f({ clientX: x, clientY: y, buttons: 1 })), canvas);
    const frame = next;
    next = null;
    shaded = false;
    frame?.(now += 1000 / 60);
  }
  await coming;
  ready.destroy?.();
  // the pick draws one pixel in earnest too, so it is not told from its rehearsal
  return { late: [...late], idle: [...built].filter(key => !used.has(key) && !key.startsWith("fluidPick ")), used: [...used], airs: canvas.air.size, alive: !!ready.destroy };
}

async function refused(gl) {
  let dismissed = 0;
  const canvas = { card: gl }, crew = { request: {}, dismiss() { dismissed++; } };
  canvas.getContext = () => gl && notes(canvas);
  return [await createScene(canvas, { seed: "live", crew }), dismissed];
}

/** the first `times` that `name` is linked it is refused. `links` counts them all, `said` is what the console got */
async function stubborn(name, times, build = refuses => play({ weather: "storm", fog: 40, frames: 1, refuses })) {
  const links = {}, said = [], { warn } = console;
  console.warn = (...words) => said.push(words.map(word => word?.message ?? word).join(" "));
  const { alive } = await build(what => (links[what] = (links[what] ?? 0) + 1) <= times && what === name);
  console.warn = warn;
  return { alive, links, said };
}
/** the canvas is taken from a hidden page. webkit holds its timers back, and when the page is seen again
 *  it runs a late one first and tells the page after that. then it gives the canvas back */
async function taken() {
  const timer = globalThis.setTimeout, late = [];
  let given = 0, drawn = 0, asked = 0;
  Object.assign(globalThis, { OffscreenCanvas: class {}, Worker: class {
    constructor(url) { if (!url.pathname.endsWith("scene-warm.js")) throw new Error("only one worker here"); }
    postMessage() { asked++; timer(() => this.onmessage({})); }
    terminate() {}
  } });
  const tell = (canvas, name) => canvas.heard.forEach(([what, f]) => what === name && f({ preventDefault() {} }));
  globalThis.setTimeout = (f, ms = 0, ...rest) => ms === 5000 ? late.push(f) : timer(f, ms, ...rest);
  await play({ weather: "calm", frames: 60, failed() { given++; }, heard() { drawn++; }, at: { 20(_, move, canvas) {
    document.hidden = canvas.lost = true;
    tell(canvas, "visibilitychange");
    tell(canvas, "webglcontextlost");
    document.hidden = false;
    late.splice(0).forEach(f => f());
    tell(canvas, "visibilitychange");
    canvas.lost = false;
    drawn = 0;
    tell(canvas, "webglcontextrestored");
  } } });
  globalThis.setTimeout = timer;
  delete globalThis.OffscreenCanvas;
  delete globalThis.Worker;
  return { given, drawn: drawn > 0, asked };
}
/** the pointer goes through the land without a stop, and `turns` says at which frame the hand gets another
 *  choice. gives the frames in which the pieces were moved, and whether the fog was */
async function handed(hand, frames, turns = {}) {
  const flew = [];
  let now = 0, stirred = false;
  const at = Object.fromEntries(Array.from({ length: frames }, (_, i) => [i + 1, (scene, move) => {
    now = i + 1;
    if (turns[now]) scene.set({ hand: turns[now] });
    if (now >= 200) move(W * (0.6 + 0.2 * Math.cos(now / 9)), H * (0.33 + 0.1 * Math.sin(now / 9)));
  }]));
  const { airs } = await play({ weather: "calm", fog: 40, hand, frames, at, heard(key, warm) {
    const name = key.split(" | ")[0];
    if (!warm && (name === "sim" || name === "flown")) flew.push(now);
    if (!warm && name === "fluidMove") stirred = true;
  } });
  return { flew: [...new Set(flew)], stirred, airs };
}
/** the solver alone. `flown` says how far the land is away, `far` where the fog under the pointer is */
function solver() {
  const passes = [], gl = notes({}), fluid = new Fluid(gl, false), hold = { far: camera.eye[2], dropped: 0 };
  // the answer is as old as the question
  gl.readPixels = () => { hold.answer = hold.far; };
  gl.getBufferSubData = (kind, at, into) => into.set([hold.answer, 1]);
  gl.deleteSync = () => { hold.dropped++; };
  const paint = { use(name) { passes.push(name); return {}; }, quad() {} };
  const step = (goal, flown = 0, dt = 1 / 30) => fluid.step(paint, { dt, cam: camera, vw: W, vh: H, mood: { uLayer: [1, 0, 1] }, uniforms: { uFlown: flown, uCloud: [0, 0] } }, goal);
  return { passes, fluid, hold, step };
}
/** a finger strokes, is lifted, and another one rests where the fog is a little farther off */
function resting() {
  const { fluid, hold, step } = solver(), at = i => [W * (0.55 + 0.005 * i), H * 0.33];
  for (let i = 0; i < 20; i++) step(at(i));
  const stroked = fluid.quiet === 0;
  // it is lifted while a question to the gpu is on its way
  for (let i = 20; !fluid.asked; i++) step(at(i));
  hold.dropped = 0;
  step(null);
  const dropped = hold.dropped;
  hold.far *= 0.95;
  fluid.quiet = 20;
  for (let i = 0; i < 30; i++) step(at(5));
  return { stroked, dropped, pushed: fluid.quiet < 20 };
}
/** the land flies, the page is scrolled away meanwhile, and nobody asks the solver until all is home */
function holed() {
  const { passes, step } = solver(), beds = () => passes.splice(0).filter(name => name === "fluidBed").length, goal = [W / 2, H / 3];
  step(goal); step(goal, 1); beds();
  step(goal);
  const mended = beds();
  step(goal);
  return [mended, beds()];
}
/** how often a pass runs in one second of a 60 hz screen: under a hand, then long after it, then in a flight */
function pace() {
  const { passes, fluid, step } = solver(), ran = name => passes.splice(0).filter(key => key === name).length;
  const second = (goal, flown) => { for (let i = 0; i < 60; i++) step(goal?.(i), flown, 1 / 60); };
  const hand = i => [W * (0.55 + 0.002 * i), H * 0.33];
  second(hand); ran();
  second(hand);
  const busy = ran("fluidMove");
  fluid.quiet = 10;
  second(null);
  const calm = ran("fluidMove");
  second(hand, 1); ran();
  second(hand, 1);
  return { busy, calm, ground: ran("fluidBed") };
}
/** seconds that the solver lives through in ten of the clock, long after the hand, at some rates of the screen */
function clocks() {
  return Object.fromEntries([45, 50, 60].map(rate => {
    const { fluid, step } = solver();
    fluid.quiet = 4;
    for (let i = 0; i < 10 * rate; i++) step(null, 0, 1 / rate);
    return [rate, fluid.quiet - 4];
  }));
}
const lost = refuses => programs(notes({ lost: true, refuses }), { whirl: WHIRL }, () => {}).catch(() => ({ alive: false }));

// after the landing the pointer goes through the land. then the owner pulls the fog slider to 0
const stir = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [200 + i, (_, move) => move(W * (0.6 + 0.2 * Math.cos(i / 9)), H * (0.33 + 0.1 * Math.sin(i / 9)))]));
const hands = { ...stir, 245: s => s.set({ fog: 0 }) };
const slow = [await refused(null), await refused("Google SwiftShader"), await refused("llvmpipe, or similar")];
console.log(JSON.stringify({ slow, played: {
  storm: await play({ weather: "storm", fog: 40, owner: true, at: hands }),
  clear: await play({ weather: "snow", fog: 0, at: { 190: s => s.set({ weather: "rain", seconds: 0.3 }) } }),
  late: await play({ weather: "calm", fog: 40, at: { 190: s => s.set({ weather: "storm", seconds: 0.3 }) } }),
}, helped: {
  works: await helped("works"), breaks: await helped("breaks"), silent: await helped("silent"),
  reduced: await helped("works", { owner: true, reduced: true }), guest: await helped("works", {}),
}, refused: {
  whirl: await stubborn("whirl", 1), light: await stubborn("light", 1), twice: await stubborn("light", 2),
  lost: await stubborn("whirl", 1, lost),
}, taken: await taken(), resting: resting(), holed: holed(), pace: pace(), clocks: clocks(), hand: {
  all: await handed(undefined, 260), fog: await handed("fog", 260), turned: await handed("all", 1300, { 230: "fog", 1200: "all" }),
} }));
process.exit(0);
