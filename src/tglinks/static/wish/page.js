// the wishlist page for everybody. the server already drew all of it: this only
// reserves without a reload, keeps the cards current and adds the weather.

import { send, why } from "/static/upload.js";
import { createCycle } from "./cycle.js";

const root = document.documentElement;
const $ = id => document.getElementById(id);
const data = JSON.parse($("wish-data").textContent);
const grid = $("wish-grid"), blank = $("wish-blank");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const items = new Map(data.items.map(item => [item.id, item]));
let scene = null, burst = null;

const cardOf = id => $(`wish-${id}`);
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Only a web address or the site's own picture path may become a link or a picture. */
export function safe(url) {
  return /^(https?:\/\/|\/w\/)/i.test(url || "") ? url : "";
}

export function picture(url) {
  const img = document.createElement("img");
  img.referrerPolicy = "no-referrer";
  img.alt = "";
  img.addEventListener("error", () => img.remove());
  img.src = url;
  return img;
}

let quiet;
export function say(text) {
  const toast = $("wish-toast");
  toast.textContent = text;
  toast.classList.add("wish-on");
  clearTimeout(quiet);
  quiet = setTimeout(() => toast.classList.remove("wish-on"), 4200);
}

// ---------- cards ----------

// the same sum the server makes, so a new card gets the colour a reload gives it
function hue(domain) {
  let h = 0;
  for (const char of domain) h = (31 * h + char.codePointAt(0)) | 0;
  return Math.abs(h) % 360;
}

function put(el, text) {
  el.textContent = text;
  el.hidden = !text;
}

function fill(card, item, old) {
  const part = selector => card.querySelector(selector);
  const name = part("h2"), link = part(".pin-link"), form = part(".wish-act");
  card.id = `wish-${item.id}`;
  card.dataset.id = item.id;
  card.dataset.state = item.mine ? "mine" : item.reserved ? "taken" : "free";
  card.toggleAttribute("data-loading", item.status === "loading");

  name.id = `wish-${item.id}-name`;
  card.querySelectorAll("[aria-describedby]")
    .forEach(el => el.setAttribute("aria-describedby", name.id));
  name.textContent = item.title || item.domain;
  put(part(".wish-price"), item.price);
  put(part(".wish-about"), item.description);

  const tags = part(".wish-tags");
  tags.replaceChildren(...item.tags.slice(0, 3).map(tag => {
    const chip = document.createElement("span");
    chip.textContent = tag;
    return chip;
  }));
  tags.hidden = !item.tags.length;

  link.firstElementChild.textContent = item.domain;
  if (safe(item.url)) link.href = item.url;
  const word = part(".pin-word");
  word.style.setProperty("--h", hue(item.domain));
  word.firstElementChild.textContent = item.domain;

  // a picture that failed took itself away, and only a new address tries again
  if (!old || old.image !== item.image) {
    part(".board-frame img")?.remove();
    if (safe(item.image)) part(".board-frame").append(picture(item.image));
  }

  const button = form.querySelector("button");
  form.action = `/w/${data.token}/${item.mine ? "release" : "reserve"}/${item.id}`;
  button.textContent = item.mine ? "Undo" : item.reserved ? "Reserved" : "Reserve";
  button.disabled = item.reserved && !item.mine;
}

function tally() {
  const all = [...items.values()], taken = all.filter(i => i.reserved).length;
  $("wish-count").textContent = count(all.length, "gift") + (taken ? ` / ${taken} reserved` : "");
  $("wish-empty").hidden = all.length > 0;
  paint();
}

// the cover follows the gifts unless the owner set one: four pictures make a
// collage and fewer show the first, the same rule as cover_box on the server
const box = document.querySelector(".board-cover");
function pictures() {
  const all = [...grid.children].map(card => safe(items.get(Number(card.dataset.id))?.image))
    .filter(Boolean);
  return data.cover ? [data.cover] : all.slice(0, all.length < 4 ? 1 : 4);
}
let painted = pictures().join("\n");

function paint() {
  const now = pictures();
  if (now.join("\n") === painted) return;
  painted = now.join("\n");
  box.querySelectorAll("i").forEach(cell => cell.remove());
  box.classList.toggle("board-collage", now.length === 4);
  box.querySelector(".glyph").after(...now.map(url => {
    const cell = document.createElement("i");
    cell.append(picture(url));
    return cell;
  }));
}

/** One gift as the server now has it, new or changed. */
export function update(item) {
  ticket++;
  apply(item);
  tally();
  watch();
}

function apply(item) {
  const old = items.get(item.id);
  let card = cardOf(item.id);
  items.set(item.id, item);
  if (!card) {
    card = blank.content.firstElementChild.cloneNode(true);
    grid.prepend(card);
  }
  fill(card, item, old);
}

export function forget(id) {
  ticket++;
  drop(id);
  tally();
}

function drop(id) {
  items.delete(id);
  cardOf(id)?.remove();
}

// ---------- staying current ----------

// an answer that left before the latest change would undo it on screen
let ticket = 0;

async function refresh() {
  const mine = ++ticket;
  let fresh;
  try {
    const r = await fetch(`/w/${data.token}/state`, { cache: "no-store" });
    if (!r.ok) return;
    fresh = (await r.json()).items;
  } catch { return; }
  if (mine !== ticket) return;
  const kept = new Set(fresh.map(item => item.id));
  for (const id of [...items.keys()]) if (!kept.has(id)) drop(id);
  // the newest gift comes first, and a card that is new here goes on top
  fresh.reverse().forEach(apply);
  tally();
}

// polls only while links are being read, and gives up 90 seconds after the last
// one that came through: traffic is what keeps the server's machine awake
const PATIENCE = 90000;
let polling = 0, until = 0;
const loading = () => [...items.values()].filter(item => item.status === "loading").length;

function watch() {
  if (!loading()) return;
  until = Date.now() + PATIENCE;
  if (!polling) polling = setTimeout(poll, 1500);
}

async function poll() {
  const before = loading();
  await refresh();
  if (loading() < before) until = Date.now() + PATIENCE;
  polling = loading() && Date.now() < until ? setTimeout(poll, 1500) : 0;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refresh().then(watch);
});

// ---------- reserving ----------

// one after another: a new guest gets their cookie with the first answer, and two
// requests without one would come back as two different guests
let line = Promise.resolve();

grid.addEventListener("submit", async event => {
  const form = event.target.closest(".wish-act");
  if (!form) return;
  event.preventDefault();
  const card = form.closest(".wish-card"), id = Number(card.dataset.id);
  const button = form.querySelector("button"), undo = items.get(id).mine;
  if (button.getAttribute("aria-busy") === "true") return;
  button.setAttribute("aria-busy", "true");
  const path = form.action;
  const answer = await (line = line.then(() => send(path)));
  button.removeAttribute("aria-busy");
  if (answer.item) update(answer.item);
  if (answer.ok) {
    say(undo ? "Your reservation is gone. The gift is free again."
      : "Reserved. Only this browser can undo it.");
    burst?.(card.querySelector(".board-frame"),
      { to: scene?.landing() ?? null, reverse: undo, reduced })?.catch?.(() => {});
    scene?.gust(!undo);
  } else if (answer.status === 409) say("Someone was faster.");
  else if (answer.status === 403) say("This reservation is no longer yours.");
  else if (answer.status === 404) say("This gift is no longer on the list.");
  else say(why(answer));
});

// ---------- the weather ----------

// each of these is an ornament. one that fails to load takes nothing with it
async function ornament(load) {
  try { return await load(); } catch (err) { console.warn("wishlist:", err); return null; }
}

ornament(async () => {
  const { fogUrl } = await import("./fog.js");
  root.style.setProperty("--fog", `url("${fogUrl()}")`);
});
ornament(async () => { ({ burst } = await import("./burst.js")); });
const sceneOf = coast => import(`./scenes/${coast}/scene.js`)
  .catch(() => import("./scene.js")); // until every coast has its folder
const cycle = createCycle();
const airOf = ({ auto, light, weather, fog }) => auto ? cycle.air() : { light, weather, fog };

let canvas = $("wish-scene"), wanted, shown, building = false;

// the clock of the dynamic backdrop runs only while there is somebody to see it
const clock = () => cycle.run(wanted.auto && !reduced && !document.hidden && !!scene?.set,
  air => scene.set(air));
document.addEventListener("visibilitychange", clock);

/** Puts a backdrop behind the page. Only another coast is another scene. One is built
    at a time, the old one stays until the new one is ready, and the last choice wins. */
export async function setBackdrop(look) {
  // another coast is no reason to hurry a dynamic change that is on its way
  const same = look.auto && wanted?.auto;
  wanted = look;
  if (!same) scene?.set?.(airOf(look));
  clock();
  if (building) return;
  building = true;
  while (shown !== wanted.coast) {
    const asked = wanted, air = airOf(asked);
    // a destroyed scene takes the context of its canvas with it, so each gets its own
    const fresh = canvas.cloneNode();
    canvas.after(fresh);
    const made = await ornament(async () => (await sceneOf(asked.coast))
      .createScene(fresh, { seed: data.token, reduced, ...air }));
    const keep = asked.coast === wanted.coast;
    const [old, unused] = keep ? [scene, canvas] : [made, fresh];
    if (keep) [scene, canvas, shown] = [made, fresh, asked.coast];
    old?.destroy();
    unused.remove();
    // what was set while it was being built
    const now = airOf(wanted);
    if (keep && Object.keys(now).some(name => now[name] !== air[name])) scene?.set?.(now);
    clock();
    root.classList.toggle("wish-flat", !scene);
  }
  building = false;
}
setBackdrop(data.backdrop);

watch();
if (data.mine) import("./edit.js").then(edit => edit.start(data, items));
