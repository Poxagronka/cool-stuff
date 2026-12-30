// the dynamic backdrop of either coast. the day goes round in its one order, and the
// weather over it is a surprise. each line has its own clock and sets only its own.

const DAY = ["dawn", "day", "overcast", "sunset", "moon", "night"];
// each weather with the least and the most fog that suits it
const FOG = { calm: [20, 85], windy: [10, 40], rain: [30, 65], storm: [30, 50], snow: [25, 60] };
// and how hard the wind may blow in it, from 0 to 1. a storm has all of it all the time
const WIND = { calm: [0, .4], windy: [.5, 1], rain: [.15, .9], storm: [1, 1], snow: [0, .7] };
const LIGHT = 25, WEATHER = [18, 32]; // seconds from one change to the next
const FADE = 8;                       // of which the change itself takes these
const GUST = [7, 13], SWELL = 5;      // the same two for the wind

export function createCycle({
  random = Math.random, later = setTimeout, cancel = clearTimeout,
} = {}) {
  const between = ([low, high]) => low + random() * (high - low);
  const one = list => list[Math.floor(random() * list.length)];
  const sky = weather => ({
    weather, fog: Math.round(between(FOG[weather])), wind: between(WIND[weather]),
  });

  let light = one(DAY), over = sky("storm"); // the lightning is worth the first seconds
  let timers = null;

  function day(set) {
    timers.day = later(() => {
      light = DAY[(DAY.indexOf(light) + 1) % DAY.length];
      day(set);
      set({ light, seconds: FADE });
    }, LIGHT * 1000);
  }

  /** Another wind for the same weather, at least a quarter of its range away. */
  function shift() {
    const [low, high] = WIND[over.weather], step = (high - low) / 4;
    const below = Math.max(0, over.wind - step - low), above = Math.max(0, high - over.wind - step);
    const at = random() * (below + above);
    return at < below ? low + at : over.wind + step + at - below;
  }

  function wind(set) {
    if (over.weather === "storm") return;
    timers.wind = later(() => {
      over.wind = shift();
      wind(set);
      set({ wind: over.wind, seconds: SWELL });
    }, between(GUST) * 1000);
  }

  function weather(set) {
    timers.weather = later(() => {
      over = sky(one(Object.keys(FOG).filter(name => name !== over.weather)));
      weather(set);
      // the new weather brings its own wind, and that one gets its time too
      cancel(timers.wind);
      wind(set);
      set({ ...over, seconds: FADE });
    }, between(WEATHER) * 1000);
  }

  return {
    /** The light, the weather, the fog and the wind of this moment. */
    air: () => ({ light, ...over }),
    /** Starts or stops all the clocks. Running ones are left alone, stopped ones keep the air. */
    run(on, set) {
      if (on && !timers) {
        timers = {};
        day(set);
        weather(set);
        wind(set);
      } else if (!on && timers) {
        Object.values(timers).forEach(timer => cancel(timer));
        timers = null;
      }
    },
  };
}
