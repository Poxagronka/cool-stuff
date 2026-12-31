// the panel where the owner sets the coast, what the pointer moves, the time of day, the
// weather and the fog, or leaves the last three to cycle.js.
// the server drew every choice, so the list of them is read off the page.

import { send, why } from "../upload.js";
import { say, setBackdrop } from "./page.js";

export function start(data) {
  const panel = document.getElementById("wish-backdrop"), form = panel.querySelector("form");
  const opener = document.querySelector("[popovertarget=wish-backdrop]");
  const error = panel.querySelector(".wish-bad"), { fog } = form.elements;
  const chosen = () => ({
    ...Object.fromEntries(new FormData(form)),
    auto: form.elements.auto.value === "true", fog: fog.valueAsNumber,
  });
  let saved = data.backdrop, wanted = saved, saving = false;

  /** Puts what the panel says behind the page. */
  function show() {
    const word = fog.valueAsNumber ? `${fog.value}%` : "Off";
    fog.setAttribute("aria-valuetext", word);
    fog.nextElementSibling.textContent = word;
    setBackdrop(chosen());
  }

  // one request at a time, so that the last choice is also the last one to arrive
  async function save() {
    if (saving) return;
    saving = true;
    try {
      while (wanted !== saved) {
        const look = wanted;
        const post = () => send(`/wishlists/${data.id}/backdrop`, look);
        let answer = await post();
        // the choice may be saved and only the answer lost, and saving it twice is harmless
        if (answer.status === 0) answer = await post();
        if (answer.ok) saved = look;
        else if (look === wanted) {
          wanted = saved;
          for (const [name, value] of Object.entries(saved)) form.elements[name].value = value;
          show();
          const text = `The backdrop was not saved. ${why(answer)}`;
          // the open panel lies over the toast. an old browser has no popover and throws here
          if (panel.popover && panel.matches(":popover-open")) error.textContent = text;
          else say(text);
        }
      }
    } finally {
      saving = false;
    }
  }

  // a slider says "input" all the way and "change" when it is let go
  form.addEventListener("input", show);
  form.addEventListener("change", () => {
    error.textContent = "";
    wanted = chosen();
    save();
  });

  // enter submits even a form without a button, and that would load the page again
  form.addEventListener("submit", event => event.preventDefault());

  panel.addEventListener("toggle", event => {
    if (event.newState === "open") {
      error.textContent = "";
      // the coast is drawn behind the title only
      scrollTo({ top: 0 });
      form.querySelector(":checked").focus({ preventScroll: true });
    // safari does not focus a button on a click, so it has nowhere to return to
    } else if (document.activeElement === document.body) opener.focus({ preventScroll: true });
  });
}
