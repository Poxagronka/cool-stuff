// the dynamic backdrop of either coast. the day goes round without a stop, and the
// weather over it is a surprise. the scene moves the light by itself. here is only about
// the same place on the circle, and a scene that leaves tells the true one.

const DAY = 240; // seconds for the whole circle, which is 0 to 1 and starts at dawn
// each weather with the least and the most fog that suits it
const FOG = { calm: [20, 85], windy: [10, 40], rain: [30, 65], storm: [30, 50], snow: [25, 60] };
// and how hard the wind may blow in it, from 0 to 1. a storm has all of it all the time
const WIND = { calm: [0, .4], windy: [.5, 1], rain: [.15, .9], storm: [1, 1], snow: [0, .7] };
const WEATHER = [30, 50], FADE = 14; // seconds from one change to the next, and for the change
const GUST = [7, 13], SWELL = 7;     // the same two for the wind

export function createCycle({
  random = Math.random, later = setTimeout, cancel = clearTimeout, now = () => performance.now(),
} = {}) {
  const between = ([low, high]) => low + random() * (high - low);
  const sky = weather => ({
    weather, fog: Math.round(between(FOG[weather])), wind: between(WIND[weather]),
  });

  let place = Math.floor(random() * 6) / 6, since = 0; // where the day stood, and when it went on from there
  let over = sky("storm"); // the lightning is worth the first seconds
  let timers = null;
  const light = () => timers ? (place + (now() - since) / 1000 / DAY) % 1 : place;

  /** Another wind for the same weather, at least a quarter of its range away. */
  function shift() {
    const [low, high] = WIND[over.weather], step = (high - low) / 4;
    const below = Math.max(0, over.wind - step - low), above = Math.max(0, high - over.wind - step);
    const at = random() * (below + above);
    return at < below ? low + at : over.wind + step + at - below;
  }

  function wind(set, seconds = between(GUST)) {
    if (over.weather === "storm") return;
    timers.wind = later(() => {
      over.wind = shift();
      wind(set);
      set({ wind: over.wind, seconds: SWELL });
    }, seconds * 1000);
  }

  function weather(set) {
    timers.weather = later(() => {
      const others = Object.keys(FOG).filter(name => name !== over.weather);
      over = sky(others[Math.floor(random() * others.length)]);
      weather(set);
      // the new weather brings its own wind, and that one comes to its end first
      cancel(timers.wind);
      wind(set, FADE);
      set({ ...over, seconds: FADE });
    }, between(WEATHER) * 1000);
  }

  return {
    /** The light, the weather, the fog and the wind of this moment. */
    air: () => ({ light: light(), day: DAY, ...over }),
    /** Where the last scene really stood: it loses time in long frames, this clock does not. */
    turn(at) { place = at; },
    /** Starts or stops all the clocks. Running ones are left alone, stopped ones keep the
        air. The scene stands still in a hidden tab, so the day has to stand here too. */
    run(on, set) {
      if (on && !timers) {
        timers = {};
        since = now();
        weather(set);
        wind(set);
      } else if (!on && timers) {
        place = light();
        Object.values(timers).forEach(timer => cancel(timer));
        timers = null;
      }
    },
  };
}
