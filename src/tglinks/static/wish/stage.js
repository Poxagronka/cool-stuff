// what stands behind the page, and the order in which it changes. two living scenes
// are too much for a browser, so the old one is gone before the new one is built.

/** One step of a change. A scene that breaks in it must not hold the next coast. */
async function attempt(step) {
  try { await step(); } catch (err) { console.warn("wishlist:", err); }
}

/** `load(coast)` may fetch the code ahead, `build(coast, air)` gives a scene or null,
    and `awake()` says whether anybody is there to see the dynamic backdrop change. */
export function createStage({ load, build, awake, cycle, patience = 1500 }) {
  let wanted, shown, scene = null, busy = false;
  const airOf = ({ auto, light, weather, fog }) => auto ? cycle.air() : { light, weather, fog };
  const clock = () => cycle.run(!!wanted?.auto && awake() && !!scene?.set, air => scene.set(air));

  /** The old scene falls to dust and is destroyed. An engine without the dust just goes. */
  async function leave() {
    const old = scene;
    scene = null;
    shown = undefined;
    clock();
    // a hidden tab draws no frames, so the dust there would never settle
    if (old?.release) await attempt(() =>
      Promise.race([old.release(), new Promise(go => setTimeout(go, patience))]));
    await attempt(() => old?.destroy());
  }

  /** Only another coast is another scene, and of several quick choices the last one stays. */
  async function set(look) {
    // another coast is no reason to hurry a dynamic change that is on its way
    const same = look.auto && wanted?.auto;
    wanted = look;
    if (!same) scene?.set?.(airOf(look));
    clock();
    if (busy) return;
    busy = true;
    while (shown !== wanted.coast) {
      load(wanted.coast);
      await leave();
      const { coast } = wanted, air = airOf(wanted);
      const made = await build(coast, air);
      if (coast !== wanted.coast) {
        await attempt(() => made?.destroy());
        continue;
      }
      [scene, shown] = [made, coast];
      // what was set while it was being built
      const now = airOf(wanted);
      if (Object.keys(now).some(name => now[name] !== air[name])) {
        await attempt(() => made?.set?.(now));
      }
      clock();
    }
    busy = false;
  }

  return { set, clock, get scene() { return scene; } };
}
