// the panel where the owner picks the coast and its weather. the server drew every
// choice, so the list of them is read off the page and not repeated here.

import { send, why } from "/static/upload.js";
import { say, setBackdrop } from "./page.js";

export function start(data) {
  const panel = document.getElementById("wish-backdrop"), form = panel.querySelector("form");
  const opener = document.querySelector("[popovertarget=wish-backdrop]");
  const error = panel.querySelector(".wish-bad");
  const group = coast => form.querySelector(`[data-coast="${coast}"]`);
  let saved = data.backdrop, saving = false;

  /** Marks a choice in the panel and puts it behind the page. */
  function choose(key) {
    const [coast] = key.split("-");
    form.elements.coast.value = coast;
    form.elements.backdrop.value = key;
    form.querySelectorAll("[data-coast]").forEach(el => { el.hidden = el.dataset.coast !== coast; });
    setBackdrop(key);
  }

  // one request at a time, so that the last choice is also the last one to arrive
  async function save() {
    if (saving) return;
    saving = true;
    while (form.elements.backdrop.value !== saved) {
      const key = form.elements.backdrop.value;
      const answer = await send(`/wishlists/${data.id}/backdrop`, { backdrop: key });
      if (answer.ok) saved = key;
      else if (key === form.elements.backdrop.value) {
        choose(saved);
        const text = `The backdrop was not saved. ${why(answer)}`;
        // the open panel lies over the toast
        if (panel.matches(":popover-open")) error.textContent = text;
        else say(text);
      }
    }
    saving = false;
  }

  form.addEventListener("change", event => {
    let key = event.target.value;
    if (event.target.name === "coast") {
      const weather = form.elements.backdrop.value.split("-")[1], there = group(key);
      key = (there.querySelector(`[value="${key}-${weather}"]`) ?? there.querySelector("input")).value;
    }
    error.textContent = "";
    choose(key);
    save();
  });

  panel.addEventListener("toggle", event => {
    if (event.newState === "open") {
      error.textContent = "";
      // the coast is drawn behind the title only
      scrollTo({ top: 0 });
      form.querySelector("[name=coast]:checked").focus({ preventScroll: true });
    // safari does not focus a button on a click, so it has nowhere to return to
    } else if (document.activeElement === document.body) opener.focus({ preventScroll: true });
  });
}
