// the wishlist page for everybody. the server already drew all of it: this only
// reserves without a reload, keeps the cards current and adds the weather.

import { send, why } from "../upload.js";
import { createCycle } from "./cycle.js";
import { createPoll } from "./poll.js";
import { createStage } from "./stage.js";

const root = document.documentElement;
const $ = id => document.getElementById(id);
const data = JSON.parse($("wish-data").textContent);
const grid = $("wish-grid"), blank = $("wish-blank");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const items = new Map(data.items.map(item => [item.id, item]));
let burst = null;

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
  // no words: an older message must not stay beside a refusal
  toast.classList.toggle("wish-on", text !== "");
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
    if (safe(item.shot)) part(".board-frame").append(picture(item.shot));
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
function pictures() {
  const all = [...grid.children].map(card => safe(items.get(Number(card.dataset.id))?.shot))
    .filter(Boolean);
  return data.cover ? [data.cover] : all.slice(0, all.length < 4 ? 1 : 4);
}
let painted = pictures().join("\n");

function paint() {
  const now = pictures();
  if (now.join("\n") === painted) return;
  painted = now.join("\n");
  const box = document.querySelector(".board-cover");
  box.querySelectorAll("i").forEach(cell => cell.remove());
  box.classList.toggle("board-collage", now.length === 4);
  box.querySelector(".glyph").after(...now.map(url => {
    const cell = document.createElement("i");
    cell.append(picture(url));
    return cell;
  }));
}

/** The owner renamed the list or changed its cover, and `page` is the page after that. */
export function renew(page) {
  Object.assign(data, JSON.parse(page.getElementById("wish-data").textContent));
  painted = pictures().join("\n");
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

const watch = createPoll({
  refresh, loading: () => [...items.values()].filter(item => item.status === "loading").length,
});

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
      { to: stage.scene?.landing() ?? null, reverse: undo, reduced })?.catch?.(() => {});
    stage.scene?.gust(!undo);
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
let canvas = $("wish-scene"), still = null, crew = null, mist = null;
/** A destroyed scene takes the context of its canvas with it, so each gets its own. */
function clean() {
  const fresh = canvas.cloneNode();
  canvas.replaceWith(...[still, fresh].filter(Boolean));
  return canvas = fresh;
}

/** On a first visit the browser needs seconds for the programs of a scene, and meanwhile a haze
 *  breathes in its place. It comes so late that nobody sees it when they are still there. */
function haze() {
  const el = document.createElement("div");
  el.className = "wish-mist";
  canvas.after(el);
  el.animate({ opacity: [0, 1] }, { delay: 500, duration: 900, easing: "ease-in", fill: "both" });
  return el;
}

/** The first frame comes out of it. */
function lift() {
  const el = mist;
  mist = null;
  if (el) el.animate({ opacity: [getComputedStyle(el).opacity, 0] },
    { duration: 800, easing: "ease-out", fill: "forwards" }).onfinish = () => el.remove();
}

const stage = createStage({
  cycle: createCycle(),
  awake: () => !reduced && !document.hidden,
  // each coast is a folder of its own to the browser, the server adds the shared engine. its
  // workers begin with the land while the scene itself is still on its way
  load: coast => ornament(async () => {
    const { hire } = await import(`./scenes/${coast}/scene-hire.js`);
    crew?.dismiss();
    crew = hire({ seed: data.token, reduced });
    return import(`./scenes/${coast}/scene.js`);
  }),
  build({ createScene }, options) {
    const hired = crew;
    crew = null;
    // the last frame of the old scene. the new one takes it away with its first
    still = options.from?.still;
    if (!still) mist ??= haze();
    // a scene measures its canvas at the start, and the still one's ends with the hero
    root.classList.remove("wish-flat");
    return createScene(clean(), {
      seed: data.token, reduced, owner: data.mine, crew: hired, drawn: lift, ...options,
    });
  },
  settle(coast, scene) {
    lift();
    // no scene: a small picture of the coast, on a canvas that nothing has failed on
    if (!scene) {
      still?.remove();
      still = null;
      clean();
    }
    root.style.setProperty("--still", `url("${new URL(`./scenes/${coast}.jpg`, import.meta.url)}")`);
    root.classList.toggle("wish-flat", !scene);
  },
  // workers that no scene has taken build a coast that nobody waits for
  done() {
    crew?.dismiss();
    crew = null;
  },
});
export const setBackdrop = stage.set;
document.addEventListener("visibilitychange", stage.clock);
setBackdrop(data.backdrop);

watch();
if (data.mine) import("./edit.js").then(edit => edit.start(data, items));
