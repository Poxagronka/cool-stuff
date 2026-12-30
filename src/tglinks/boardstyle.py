"""Styles for all three board views and progressive enhancement for owners."""

from . import assets

STYLE = """<style>
  body {
    align-items: start; grid-template-columns: minmax(0, 1fr);
    padding: 32px clamp(16px, 4vw, 24px); --muted: #9c9ca6;
  }
  body > .sheet { position: relative; overflow-wrap: anywhere; }
  .sheet :focus-visible { outline: 2px solid var(--text); outline-offset: 3px; }
  .sheet button { margin: 0; padding: 0 12px; min-height: 36px; font-size: 13px; }
  .board-back {
    position: absolute; top: 0; right: 0; max-width: 55%; overflow: hidden;
    white-space: nowrap; text-overflow: ellipsis; font-size: 13px;
    color: var(--muted); text-decoration: none;
  }
  .board-back:hover, .board-editor a:hover { color: var(--text); }
  .board-heading {
    display: flex; align-items: center; gap: 10px; min-height: 44px; position: relative;
  }
  .board-heading h1 {
    margin: 0; font-size: clamp(25px, 4vw, 32px); line-height: 1.2; letter-spacing: -.025em;
  }
  .board-section { margin-top: 30px; }
  .board-section h2 { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: -.01em; }
  .board-section + .board-tiles, .board-section + .board-empty { margin-top: 12px; }
  .board-editor { flex: none; }
  .board-editor summary {
    display: grid; place-items: center; list-style: none; cursor: pointer;
    width: 36px; height: 36px; border-radius: 50%; color: var(--muted);
  }
  .board-editor summary::-webkit-details-marker { display: none; }
  .board-editor .board-new {
    width: auto; padding: 0 14px; background: var(--text); color: var(--bg);
    border-radius: 20px; font-size: 13px; font-weight: 600;
  }
  .board-editor:has(.board-new) { margin-left: auto; }
  .board-editor .board-new:hover { opacity: .88; }
  /* keep the original title's footprint, even if it wraps onto several lines */
  .board-heading:has(details[open]) :is(h1, h2), .board-editor[open] summary { visibility: hidden; }
  .board-editor form {
    position: absolute; top: 0; left: 0; width: min(100%, 560px); height: 44px;
    display: flex; gap: 8px; align-items: center;
  }
  .board-editor input[type=text] {
    min-width: 0; font-size: 16px; height: 38px; padding: 0 10px; border-color: var(--line-hi);
  }
  .board-editor a {
    padding: 8px 4px; font-size: 13px; text-decoration: none; color: var(--muted);
  }
  .board-editor form button, .board-editor a { flex: none; white-space: nowrap; }
  #name-error { margin: 8px 0; color: #e29b9b; font-size: 13px; }
  .board-meta {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    color: var(--muted); font-size: 13px;
  }
  .board-heading ~ .board-meta { min-height: 36px; margin-top: 6px; }
  .board-badge {
    display: inline-flex; gap: 4px; align-items: center; padding: 3px 9px;
    border-radius: 20px; background: #222226; font-size: 12px; color: #ceced4;
  }
  .board-badge svg, .pin-link svg { width: 13px; height: 13px; flex: none; }
  .board-actions { display: flex; align-items: center; margin-left: auto; }
  .board-actions button {
    background: transparent; color: var(--muted); border: none; padding: 0 9px;
    white-space: nowrap; min-width: 36px;
    display: flex; align-items: center; justify-content: center; gap: 6px;
  }
  .board-actions button:hover, .board-editor summary:not(.board-new):hover {
    color: var(--text); background: var(--line); opacity: 1;
  }
  .board-actions [data-delete] button:hover { color: #e29b9b; }
  .board-actions [data-copy] { color: var(--text); min-width: 94px; }
  .board-actions a { color: var(--text); }
  .cover-remove:empty { display: none; }

  /* the head of a board or a wishlist: a square cover, and the name beside it */
  .board-head {
    display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: end;
    gap: clamp(16px, 2.6vw, 28px); padding-top: clamp(8px, 2.4vw, 32px);
  }
  .board-head .board-cover {
    width: clamp(116px, 18vw, 232px); border-radius: 6px;
    box-shadow: 0 10px 40px rgb(0 0 0 / .55);
  }
  .board-label {
    display: flex; align-items: center; gap: 6px; margin-bottom: 4px;
    font-size: 13px; font-weight: 500;
  }
  .board-label svg { width: 13px; height: 13px; flex: none; }
  .board-head .board-heading h1 {
    font-size: clamp(27px, 6.4vw, 76px); line-height: 1.04; font-weight: 750;
    letter-spacing: -.04em; text-wrap: balance;
  }
  .board-head .board-heading .board-long { font-size: clamp(22px, 4vw, 46px); line-height: 1.1; }
  .board-by { margin: 10px 0 0; color: var(--muted); font-size: 14px; }
  .board-by b { color: var(--text); font-weight: 600; }
  .board-head ~ .board-actions { margin: 14px 0 0 -9px; flex-wrap: wrap; }
  .board-cover {
    position: relative; display: grid; place-items: center; overflow: hidden; flex: none;
    width: 100%; aspect-ratio: 1; background: #19191d; color: #52525d;
  }
  .board-cover .glyph { width: 28%; height: 28%; }
  .board-cover > i { position: absolute; inset: 0; }
  .board-collage { grid-template: 1fr 1fr / 1fr 1fr; place-items: stretch; }
  .board-collage > .glyph { display: none; }
  .board-collage > i { position: relative; inset: auto; min-width: 0; min-height: 0; }
  .board-cover img {
    position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
  }
  .board-item .board-cover img {
    filter: grayscale(.35) contrast(1.02); transition: filter .35s var(--ease);
  }
  .sheet .cover-change {
    position: absolute; inset: 0; display: grid; place-content: center; justify-items: center;
    gap: 8px; min-height: 0; padding: 0; border: 0; border-radius: inherit; opacity: 0;
    background: rgb(11 11 12 / .68); color: var(--text); font-weight: 500;
  }
  .sheet .cover-change svg { width: 26px; height: 26px; }
  .sheet .cover-change:is(:hover, :focus-visible, [aria-busy]) { opacity: 1; transform: none; }
  .cover-change:focus-visible { outline-offset: -4px; }
  /* no hover on a phone, so the pencil sits in the corner for good */
  @media (hover: none) {
    .sheet .cover-change {
      inset: auto 4px 4px auto; width: 44px; height: 44px; border-radius: 50%; opacity: 1;
    }
    .cover-change span { display: none; }
    .sheet .cover-change svg { width: 18px; height: 18px; }
  }
  /* these two do nothing without a script */
  @media (scripting: none) {
    .sheet .cover-change, .board-actions [data-copy] { display: none; }
  }

  .board-tiles {
    display: grid; gap: 16px;
    grid-template-columns: repeat(auto-fill, minmax(clamp(148px, 17vw, 200px), 1fr));
  }
  .board-grid {
    display: grid; gap: 16px; margin-top: 22px;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  }
  .board-empty { margin-top: 22px; padding: 36px 0; border-top: 1px solid var(--line); }
  .board-item {
    position: relative; display: flex; flex-direction: column; overflow: hidden;
    border: 1px solid var(--line); border-radius: 14px; background: var(--raise);
    color: inherit; text-decoration: none; transition: border-color .2s var(--ease);
  }
  .board-item:hover, .board-item:focus-within { border-color: var(--line-hi); }
  .board-frame {
    position: relative; display: grid; place-items: center; overflow: hidden;
    flex: none; width: 100%; aspect-ratio: 16 / 9; background: #19191d; color: #52525d;
  }
  .board-frame .glyph { width: 36px; height: 36px; }
  .board-frame img {
    position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
    background: #17171b; filter: grayscale(.35) contrast(1.02);
    transition: filter .35s var(--ease), transform .5s var(--ease);
  }
  .board-item:hover img { filter: none; transform: scale(1.02); }
  .pin-word {
    position: absolute; inset: 0; display: grid; place-items: center;
    background: radial-gradient(120% 140% at 20% 0%, hsl(var(--h) 32% 26%), hsl(var(--h) 24% 13%) 70%);
  }
  .pin-word b {
    max-width: 75%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: hsl(var(--h) 30% 84%); font-size: 14px; font-weight: 500; letter-spacing: .02em;
  }
  .board-body { display: flex; flex-direction: column; gap: 8px; padding: 14px 15px 15px; flex: 1; }
  .board-body h2 {
    margin: 0; font-size: 15px; font-weight: 600; line-height: 1.35; letter-spacing: -.01em;
  }
  .board-body p { margin: 0; flex: 1; font-size: 13.5px; color: var(--muted); }
  .board-body .board-meta { margin-top: auto; justify-content: space-between; }
  .pin-link {
    align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; max-width: 100%;
    padding: 4px 9px; border-radius: 9px; border: 1px solid var(--line); background: var(--bg);
    font-size: 12px; color: var(--muted); text-decoration: none;
  }
  .pin-link span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  a.pin-link:hover { border-color: var(--line-hi); color: var(--text); }
  .pin-remove { position: absolute; top: 8px; right: 8px; opacity: 0; }
  .pin-remove button {
    display: grid; place-items: center; padding: 0; width: 36px; border-radius: 50%;
    color: var(--text); background: #0b0b0cce; border: 1px solid #ffffff30;
  }
  .board-item:hover .pin-remove, .board-item:focus-within .pin-remove { opacity: 1; }
  @media (hover: none) {
    .pin-remove { opacity: 1; }
  }
  @media (max-width: 480px) {
    /* beside a cover there is no room for a field and two buttons in one row */
    .board-head .board-heading:has(details[open]) { min-height: 92px; }
    .board-head .board-editor form { flex-wrap: wrap; height: auto; }
    .board-head .board-editor input[type=text] { flex: 1 0 100%; }
    .board-actions button { padding: 0 5px; font-size: 12px; }
    .board-actions [data-copy] { min-width: 84px; }
  }
</style>"""

SCRIPT = """
<script>
// inplace.js replaces parts of the page, so everything here listens on the document.
// a member's page holds two editors, one for wishlists and one for boards
function startEditing(editor) {
  const field = editor.querySelector("input");
  field.focus();
  field.select();
}
function cancelEditing(editor) {
  const field = editor.querySelector("input");
  editor.querySelector("form").reset();
  editor.open = false;
  editor.querySelector("summary").focus();
  if (field.hasAttribute("aria-invalid")) {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
    document.getElementById("name-error").remove();
    history.replaceState(null, "", editor.querySelector("a").href);
  }
}
// a toggle does not bubble
document.addEventListener("toggle", event => {
  if (event.target.matches(".board-editor[open]")) startEditing(event.target);
}, true);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.isComposing) return;
  document.querySelectorAll(".board-editor[open]").forEach(cancelEditing);
});
document.querySelectorAll(".board-editor[open]").forEach(startEditing);

document.addEventListener("submit", event => {
  if (event.target.matches("[data-delete]")
    && !confirm("Delete this board? The cards stay on the site.")) event.preventDefault();
});

let timer;
document.addEventListener("click", async event => {
  const cancel = event.target.closest(".board-editor a");
  if (cancel) {
    event.preventDefault();
    cancelEditing(cancel.closest(".board-editor"));
  }
  const copy = event.target.closest("[data-copy]");
  if (!copy) return;
  const label = copy.querySelector("span");
  try {
    await navigator.clipboard.writeText(copy.dataset.copy);
    label.textContent = "Copied";
    clearTimeout(timer);
    timer = setTimeout(() => { label.textContent = "Copy link"; }, 1400);
  } catch {
    prompt("Copy this board link", copy.dataset.copy);
  }
});

import("@inplace").then(page => page.start());
</script>
""".replace("@inplace", f"{assets.ROOT}/inplace.js")
