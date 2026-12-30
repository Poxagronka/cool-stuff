// asks again while links are being read. every question keeps the server's machine
// awake, so they come quickly at first, then rarely, and in the end not at all.

const QUICK = 1500, RARE = 30000;
const HURRY = 90000; // a gift is usually read by then
const PATIENCE = 15 * 60000; // and one that waited in a queue by then

/** `loading()` counts the gifts being read. A gift that will be asked for again later is
    not one of them. The result starts the asking, or its patience, anew. */
export function createPoll({ loading, refresh, later = setTimeout, cancel = clearTimeout, now = Date.now }) {
  let timer = 0, asking = false, since = 0, wait = QUICK;

  function next() {
    const age = now() - since;
    if (!loading() || age >= PATIENCE) return;
    wait = age < HURRY ? QUICK : Math.min(wait * 1.5, RARE);
    timer = later(poll, wait);
  }

  async function poll() {
    const before = loading();
    asking = true;
    await refresh();
    asking = false;
    if (loading() < before) since = now();
    next();
  }

  return function watch() {
    if (!loading()) return;
    since = now();
    if (asking) return;
    cancel(timer); // it may be a rare one
    next();
  };
}
