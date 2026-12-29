// what the owner can do. page.js imports this only for the owner, and the server
// checks every request again: this file is a convenience and not a permission.

import { coverPicker, send, shrink, why } from "/static/upload.js";
import { forget, picture, safe, say, update } from "./page.js";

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

  coverPicker(say);

  copy?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(copy.dataset.copy);
      say(data.public ? "Link copied."
        : "Link copied. The list is private, so only you can open it.");
    } catch {
      prompt("Copy this link", copy.dataset.copy);
    }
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
  let item = null;
  // undefined: leave the picture alone. a string: its new address. a blob: upload it
  let shot, preparing = 0;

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
    item = items.get(Number(pencil.closest(".wish-card").dataset.id));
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
    if (!file) return;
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
    const file = imageIn(event.clipboardData);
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
  async function change(path, body, type) {
    const answer = await send(`${base}/wish/${item.id}${path}`, body, type);
    if (answer.item) { update(answer.item); item = answer.item; }
    if (!answer.ok) error.textContent = why(answer);
    return answer.ok;
  }

  async function save() {
    const fields = {};
    for (const name of ["title", "price", "description"]) {
      const value = field(name).value.trim();
      if (value !== item[name]) fields[name] = value;
    }
    const tags = tagsOf(field("tags").value);
    if (tags.join() !== item.tags.join()) fields.tags = tags;
    const vault = field("in_vault").checked;
    if (typeof item.vault === "boolean" && vault !== item.vault) fields.in_vault = vault;
    if (typeof shot === "string" && shot !== item.image) fields.image = shot;
    if (Object.keys(fields).length && !await change("", fields)) return false;
    return !(shot instanceof Blob) || change("/picture", shot, shot.type);
  }

  async function remove() {
    const warn = item.reserved ? " Somebody has already reserved it." : "";
    if (!confirm(`Remove this gift?${warn}`)) return false;
    const answer = await send(`${base}/wish/${item.id}/remove`);
    if (answer.ok) forget(item.id);
    else error.textContent = why(answer);
    return answer.ok;
  }

  const jobs = {
    save, remove,
    clear: async () => {
      if (!confirm("Clear this reservation? Whoever made it is not told.")) return false;
      if (await change("", { clear_reservation: true })) act("clear").hidden = true;
      return false;
    },
  };

  // enter in a field submits the form, and that is a save
  form.addEventListener("submit", event => { event.preventDefault(); run("save"); });

  async function run(name) {
    error.textContent = "";
    busy(true);
    const done = await jobs[name]();
    busy(false);
    if (done) dialog.close();
  }

  form.addEventListener("click", event => {
    const name = event.target.closest("[data-do]")?.dataset.do;
    if (name === "close") dialog.close();
    if (name === "pick") field("file").click();
    if (name === "bare") { shot = ""; field("image").value = ""; show(""); }
    if (name === "remove" || name === "clear") run(name);
  });
  // a press on the backdrop lands on the dialog itself, never on the form in it
  dialog.addEventListener("mousedown", event => { if (event.target === dialog) dialog.close(); });
}
