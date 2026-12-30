// what the owner can do. page.js imports this only for the owner, and the server
// checks every request again: this file is a convenience and not a permission.

import { start as inPlace } from "/static/inplace.js";
import { send, shrink, why } from "/static/upload.js";
import { start as backdrop } from "./backdrop.js";
import { forget, picture, renew, safe, say, update } from "./page.js";

const root = document.documentElement;
const $ = id => document.getElementById(id);

export function start(data, items) {
  const base = `/wishlists/${data.id}`;
  const toggle = $("wish-edit"), add = $("wish-add"), copy = $("wish-copy");

  // ---------- edit mode ----------

  function editing(on) {
    root.classList.toggle("wish-editing", on);
    toggle.setAttribute("aria-pressed", on);
    toggle.querySelector("span").textContent = on ? "Done" : "Edit";
    history.replaceState(null, "", location.pathname + (on ? "#edit" : ""));
  }
  toggle.addEventListener("click", () => {
    const on = !root.classList.contains("wish-editing");
    editing(on);
    if (on) {
      add.scrollIntoView({ block: "center" });
      add.elements.url.focus({ preventScroll: true });
    }
  });
  if (data.taken || location.hash === "#edit") editing(true);

  inPlace(say, (text, page) => {
    renew(page);
    say(text);
  });
  backdrop(data);

  copy?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(copy.dataset.copy);
      say(data.public ? "Link copied."
        : "Link copied. The list is private, so only you can open it.");
    } catch {
      prompt("Copy this link", copy.dataset.copy);
    }
  });

  // the form works without this too, but its answer is the whole page again
  const door = document.querySelector(".wish-dock form"), knob = door.elements.on;
  function opened(on) {
    data.public = on;
    knob.value = on ? "0" : "1";
    knob.title = on ? "Make private" : "Make public";
    const state = on ? "Public" : "Private";
    knob.ariaLabel = `${state}. ${knob.title}`;
    knob.querySelector("span").textContent = state;
    knob.querySelector(".wish-switch").classList.toggle("wish-on", on);
    document.querySelector(".board-label").replaceChildren(
      ...(on ? [] : [knob.querySelector("svg").cloneNode(true)]), `${state} wishlist`);
  }
  let turning = false;
  door.addEventListener("submit", async event => {
    event.preventDefault();
    if (turning) return;
    turning = true;
    const on = knob.value === "1";
    opened(on);
    const answer = await send(door.action, new Blob([`on=${+on}`]),
      "application/x-www-form-urlencoded");
    turning = false;
    if (!answer.ok) opened(!on);
    say(answer.ok ? on ? "Anyone with the link can open this list." : "Only you can open this list."
      : why(answer));
  });

  $("wish-delete").addEventListener("submit", event => {
    const held = [...items.values()].filter(item => item.reserved).length;
    const also = held ? ` ${held} of its gifts ${held === 1 ? "is" : "are"} reserved.` : "";
    if (!confirm(`Delete this wishlist and all its gifts?${also}`)) event.preventDefault();
  });

  add.addEventListener("submit", async event => {
    event.preventDefault();
    const field = add.elements.url, button = add.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    const answer = await send(`${base}/add`, { url: field.value.trim() });
    button.disabled = false;
    if (!answer.ok) { say(why(answer)); return; }
    update(answer.item);
    add.reset();
    say(answer.item.status === "loading" ? "Added. Reading the page now." : "Added.");
    $(`wish-${answer.item.id}`).scrollIntoView({ block: "nearest" });
  });

  // ---------- the form of one gift ----------

  const dialog = $("wish-dialog"), form = dialog.querySelector("form");
  const field = name => form.elements.namedItem(name);
  const act = name => form.querySelector(`[data-do="${name}"]`);
  const preview = form.querySelector(".wish-preview"), error = $("wish-error");
  // the gift as the form was filled with it, a new object each time the form opens.
  // a save compares with this and not with the latest answer: an answer can bring
  // values that the form never showed, and the next save would wipe them
  let item = null;
  // undefined: leave the picture alone. a string: its new address. a blob: upload it
  let shot, preparing = 0;
  // the `item` a request is out for. a browser can force the form shut, and by the
  // time the answer lands the form may belong to another gift
  let working;
  const locked = () => working === item;

  const tagsOf = text => text.split(",").map(tag => tag.trim()).filter(Boolean);

  let held = "";
  function show(src) {
    URL.revokeObjectURL(held);
    held = src.startsWith("blob:") ? src : "";
    preview.replaceChildren(...(src ? [picture(src)] : []));
  }

  function busy(on) {
    form.querySelectorAll("button").forEach(button => { button.disabled = on; });
  }

  document.addEventListener("click", event => {
    const pencil = event.target.closest(".wish-pencil");
    if (!pencil) return;
    item = { ...items.get(Number(pencil.closest(".wish-card").dataset.id)) };
    shot = undefined;
    preparing++;
    form.reset();
    busy(false);
    error.textContent = "";
    for (const name of ["title", "price", "description"]) field(name).value = item[name];
    field("tags").value = item.tags.join(", ");
    field("image").value = /^https?:/i.test(item.image) ? item.image : "";
    show(safe(item.image));
    // null: the collection had this link anyway, so there is nothing to decide
    $("wish-vault").hidden = typeof item.vault !== "boolean";
    field("in_vault").checked = item.vault === true;
    const source = $("wish-source");
    source.removeAttribute("href");
    if (safe(item.url)) source.href = item.url;
    source.firstElementChild.textContent = item.url || item.domain;
    act("clear").hidden = !item.reserved;
    dialog.showModal();
  });

  async function take(file) {
    if (!file || locked()) return;
    const mine = ++preparing;
    error.textContent = "";
    busy(true);
    let blob = null;
    try { blob = await shrink(file); } catch { /* said below */ }
    // the form may have moved on to another gift by now
    if (mine !== preparing) return;
    busy(false);
    if (!blob) { error.textContent = "This file did not open as a picture."; return; }
    shot = blob;
    field("image").value = "";
    show(URL.createObjectURL(blob));
  }
  const imageIn = transfer =>
    [...(transfer?.files || [])].find(file => file.type.startsWith("image/"));

  field("file").addEventListener("change", event => {
    take(event.target.files[0]);
    event.target.value = "";
  });
  dialog.addEventListener("paste", event => {
    // an office app puts a picture of the text beside the text it copies
    const file = !event.clipboardData.getData("text/plain") && imageIn(event.clipboardData);
    if (file) { event.preventDefault(); take(file); }
  });
  dialog.addEventListener("dragover", event => {
    event.preventDefault();
    dialog.classList.add("wish-dropping");
  });
  dialog.addEventListener("dragleave", () => dialog.classList.remove("wish-dropping"));
  dialog.addEventListener("drop", event => {
    event.preventDefault();
    dialog.classList.remove("wish-dropping");
    take(imageIn(event.dataTransfer));
  });
  field("image").addEventListener("input", event => {
    shot = event.target.value.trim();
    show(/^https?:\/\//i.test(shot) ? shot : "");
  });

  /** Sends one change. True when it went through; otherwise the reason is on the form. */
  async function change(gift, path, body, type) {
    const answer = await send(`${base}/wish/${gift.id}${path}`, body, type);
    if (answer.item) update(answer.item);
    if (!answer.ok) complain(gift, answer);
    return answer.ok;
  }

  function complain(gift, answer) {
    if (gift === item && dialog.open) error.textContent = why(answer);
    else say(why(answer));
  }

  async function save(gift) {
    const fields = {}, picked = shot;
    for (const name of ["title", "price", "description"]) {
      const value = field(name).value.trim();
      if (value !== gift[name]) fields[name] = value;
    }
    const tags = tagsOf(field("tags").value);
    if (tags.join() !== gift.tags.join()) fields.tags = tags;
    const vault = field("in_vault").checked;
    if (typeof gift.vault === "boolean" && vault !== gift.vault) fields.in_vault = vault;
    if (typeof picked === "string" && picked !== gift.image) fields.image = picked;
    if (Object.keys(fields).length && !await change(gift, "", fields)) return false;
    // the picture can still fail, and the next try must not send these again
    Object.assign(gift, fields);
    return !(picked instanceof Blob) || change(gift, "/picture", picked, picked.type);
  }

  async function remove(gift) {
    const warn = items.get(gift.id)?.reserved ? " Somebody has already reserved it." : "";
    if (!confirm(`Remove this gift?${warn}`)) return false;
    const answer = await send(`${base}/wish/${gift.id}/remove`);
    if (answer.ok) forget(gift.id);
    else complain(gift, answer);
    return answer.ok;
  }

  const jobs = {
    save, remove,
    clear: async gift => {
      if (!confirm("Clear this reservation? Whoever made it is not told.")) return false;
      const done = await change(gift, "", { clear_reservation: true });
      if (done && gift === item) act("clear").hidden = true;
      return false;
    },
  };

  // enter in a field submits the form, and that is a save
  form.addEventListener("submit", event => { event.preventDefault(); run("save"); });

  async function run(name) {
    if (locked()) return;
    const gift = working = item;
    error.textContent = "";
    busy(true);
    const done = await jobs[name](gift);
    if (working === gift) working = undefined;
    if (gift !== item) return;
    busy(false);
    if (done) dialog.close();
  }

  // the form stays until its request is answered
  dialog.addEventListener("cancel", event => { if (locked()) event.preventDefault(); });
  dialog.addEventListener("keydown", event => {
    if (event.key === "Escape" && locked()) event.preventDefault();
  });

  form.addEventListener("click", event => {
    const name = event.target.closest("[data-do]")?.dataset.do;
    if (name === "close") dialog.close();
    if (name === "pick") field("file").click();
    if (name === "bare") { shot = ""; field("image").value = ""; show(""); }
    if (name === "remove" || name === "clear") run(name);
  });
  // a press on the backdrop lands on the dialog itself, and so does one on its
  // own scrollbar, which is inside the box
  dialog.addEventListener("mousedown", event => {
    if (event.target !== dialog || locked()) return;
    const box = dialog.getBoundingClientRect(), x = event.clientX, y = event.clientY;
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) dialog.close();
  });
}
