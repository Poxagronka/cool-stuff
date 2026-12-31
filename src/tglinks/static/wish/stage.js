// what stands behind the page, and the order in which it changes. two living scenes
// are too much for a browser, so the old one is gone before the new one is built.

/** One step of a change. A scene that breaks in it must not hold the next coast. */
async function attempt(step) {
  try { return await step(); } catch (err) { console.warn("wishlist:", err); }
}

const SWITCH = 4; // seconds from the light of custom to the running day, and back

/** `load(coast)` gives the code of a coast or null, `build(code, options)` the promise
    of a scene, which can be released and destroyed before it is kept, and
    `settle(coast, scene)` hears what stands there now. `done()` hears that no change is
    on its way any more: what was loaded and not built is spare then. `awake()` says
    whether anybody is there to see the dynamic backdrop change. */
export function createStage({ load, build, settle, done, awake, cycle, patience = 1500 }) {
  let wanted, shown, scene = null, busy = false;
  let coast, making = null, leaving = null; // the coast on its way, and its end if it got one
  // custom: a day of 0 seconds stands still, and no wind means the one of the weather
  const airOf = ({ auto, light, weather, fog, hand }) =>
    ({ hand, ...auto ? cycle.air() : { light, day: 0, weather, fog, wind: null } });
  const clock = () => cycle.run(!!wanted?.auto && awake() && !!scene, air => scene.set(air));

  /** It falls to dust and is destroyed. What the next scene starts from comes back. */
  async function leave(old) {
    const from = await attempt(() =>
      Promise.race([old.release(), new Promise(go => setTimeout(go, patience))]));
    await attempt(() => old.destroy());
    if (wanted.auto && from?.place >= 0) cycle.turn(from.place);
    return from;
  }

  /** Only another coast is another scene, and of several quick choices the last one stays. */
  async function set(look) {
    // another coast is no reason to hurry a dynamic change that is on its way
    const same = look.auto && wanted?.auto, turned = look.auto !== wanted?.auto;
    // and another hand is no change of the air at all
    const hand = look.hand !== wanted?.hand;
    const only = hand && ["auto", "light", "weather", "fog"].every(key => look[key] === wanted?.[key]);
    wanted = look;
    if (!same && !only) scene?.set({ ...airOf(look), ...(turned && { seconds: SWITCH }) });
    else if (hand) scene?.set({ hand: look.hand });
    clock();
    if (making && coast !== wanted.coast) leaving ??= leave(making);
    if (busy) return;
    busy = true;
    let from;
    while (shown !== wanted.coast) {
      coast = wanted.coast;
      const code = await load(coast); // the old scene lives on meanwhile
      if (coast !== wanted.coast) continue;
      shown = undefined;
      if (scene) {
        const old = scene;
        scene = null;
        clock();
        from = await leave(old);
        if (coast !== wanted.coast) continue;
      }
      const air = airOf(wanted);
      let made = null;
      // the browser took the canvas of a living scene away and kept it
      const failed = () => {
        if (!made || scene !== made) return;
        scene = null;
        clock();
        settle(shown, null);
      };
      made = code && await attempt(() => making = build(code, { from, failed, ...air }));
      making = null;
      from = await leaving;
      if (leaving) {
        leaving = null;
        continue;
      }
      scene = made ?? null;
      shown = coast;
      settle(coast, scene);
      // what was set while it was being built
      const now = airOf(wanted);
      if (Object.keys(now).some(name => now[name] !== air[name])) scene?.set(now);
      clock();
    }
    busy = false;
    done();
  }

  return { set, clock, get scene() { return scene; } };
}
