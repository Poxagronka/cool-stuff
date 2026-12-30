// the small actions that end on the page they started from. the form goes out as it
// is, and the parts it names in data-swap are taken from the page that comes back:
// the server stays the one place that draws, and without a script the form still works.

import { send, shrink, why } from "/static/upload.js";

// one after another: of two answers that cross, the older would undo the newer on screen
let line = Promise.resolve();
const busy = new WeakSet();

async function ask(path, options) {
  try {
    const r = await fetch(path, options);
    // a refusal can be a page too, as for one invite too many
    if (r.status < 500 && r.headers.get("content-type")?.startsWith("text/html")) {
      return { page: new DOMParser().parseFromString(await r.text(), "text/html"), url: r.url };
    }
    return { status: r.status, detail: (await r.json().catch(() => ({}))).detail };
  } catch {
    return { status: 0 };
  }
}

/** Puts the new part in, and keeps what did not change: a card keeps its loaded picture. */
function swap(old, part) {
  if (old.isEqualNode(part)) return;
  const next = document.importNode(part, true);
  for (const child of [...next.children]) {
    const same = [...old.children].find(one => one.isEqualNode(child));
    if (same) child.replaceWith(same);
  }
  old.replaceWith(next);
}

/** Shows the answer to `from`, a form or the cover button. */
function place({ page, url }, from, tell) {
  const pairs = from.dataset.swap.split(", ")
    .map(name => [document.querySelector(name), page.querySelector(name)]);
  // another page came back, the sign-in as a rule: go where a plain form would
  if (pairs.some(([, part]) => !part)) { location.assign(url); return; }

  const action = from.getAttribute("action");
  const alike = () => [...document.querySelectorAll(
    action ? `form[action="${action}"]` : "[data-cover]")];
  const at = alike().indexOf(from);
  const held = pairs.some(([old]) => old.contains(document.activeElement));
  for (const [old, part] of pairs) swap(old, part);
  document.title = page.title;

  const now = alike(), again = now.at(Math.min(at, now.length - 1));
  const refused = again?.querySelector("[aria-invalid]");
  if (refused) {
    refused.value = from.elements[refused.name].value;
    refused.focus();
  } else if (held && document.activeElement === document.body) {
    const title = document.querySelector("h1");
    title.tabIndex = -1;
    title.style.outline = "none";
    (again?.closest("details:not([open])")?.querySelector("summary")
      ?? again?.querySelector("button") ?? again ?? title).focus({ preventScroll: true });
  }
  // a refused name with the script off left ?taken=1, and a reload would refuse again
  if (location.search) history.replaceState(null, "", location.pathname + location.hash);
  // an alert is read out by itself
  tell(page.querySelector("[role=alert]:not(:empty)") ? "" : from.dataset.done, page);
}

/** For a page without a toast: what changed is on screen, and this says it aloud. */
function aloud() {
  const box = document.createElement("div");
  box.role = "status";
  box.style.cssText = "position:fixed;top:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)";
  document.body.append(box);
  return text => { box.textContent = text; };
}

/** `say` tells of a failure. `tell` gets the words for a success, and the new page. */
export function start(say = alert, tell = aloud()) {
  function run(from, job) {
    if (busy.has(from)) return;
    busy.add(from);
    line = line.catch(() => {}).then(async () => {
      try {
        const answer = await job();
        if (answer.page) place(answer, from, tell);
        else say(why(answer));
      } finally {
        busy.delete(from);
      }
    });
  }

  let pressed = -Infinity;
  document.addEventListener("submit", event => {
    const form = event.target;
    // a confirm() that was cancelled has prevented it already
    if (event.defaultPrevented || !form.dataset.swap) return;
    event.preventDefault();
    // the second half of a double press would land on what has just moved under the
    // pointer: the next card, or the way back from "Make public"
    if (event.timeStamp - pressed < 500) return;
    pressed = event.timeStamp;
    const body = new URLSearchParams(new FormData(form));
    run(form, () => ask(form.action, { method: "POST", body }));
  });

  // the focus moves on to the next card, and a held enter would take that one too
  document.addEventListener("keydown", event => {
    if (event.repeat && event.key === "Enter" && event.target.closest("[data-swap]")) {
      event.preventDefault();
    }
  });

  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  let button;
  document.addEventListener("click", event => {
    const change = event.target.closest("[data-cover]");
    if (!change || busy.has(change)) return;
    button = change;
    input.click();
  });
  input.addEventListener("change", () => {
    const file = input.files[0], from = button;
    input.value = "";
    if (!file) return;
    from.ariaBusy = "true";
    run(from, async () => {
      try {
        const blob = await shrink(file, { side: 800, square: true });
        const answer = await send(from.dataset.cover, blob, blob.type);
        // the address without ?taken=1, or an old refusal would come back
        return answer.ok ? await ask(location.pathname) : answer;
      } catch {
        return { status: -1, detail: "This file did not open as a picture." };
      } finally {
        from.removeAttribute("aria-busy");
      }
    });
  });
}
