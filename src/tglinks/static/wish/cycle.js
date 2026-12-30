// the dynamic backdrop of either coast. the day goes round in its one order, and the
// weather over it is a surprise. each line has its own clock and sets only its own.

const DAY = ["dawn", "day", "overcast", "sunset", "moon", "night"];
// each weather with the least and the most fog that suits it
const FOG = { calm: [20, 85], windy: [10, 40], rain: [30, 65], storm: [30, 50], snow: [25, 60] };
const LIGHT = 25, WEATHER = [18, 32]; // seconds from one change to the next
const FADE = 8;                       // of which the change itself takes these

export function createCycle({
  random = Math.random, later = setTimeout, cancel = clearTimeout,
} = {}) {
  const between = ([low, high]) => low + random() * (high - low);
  const one = list => list[Math.floor(random() * list.length)];
  const sky = weather => ({ weather, fog: Math.round(between(FOG[weather])) });

  let light = one(DAY), over = sky("storm"); // the lightning is worth the first seconds
  let timers = null;

  function day(set) {
    timers.day = later(() => {
      light = DAY[(DAY.indexOf(light) + 1) % DAY.length];
      day(set);
      set({ light, seconds: FADE });
    }, LIGHT * 1000);
  }

  function weather(set) {
    timers.weather = later(() => {
      over = sky(one(Object.keys(FOG).filter(name => name !== over.weather)));
      weather(set);
      set({ ...over, seconds: FADE });
    }, between(WEATHER) * 1000);
  }

  return {
    /** The light, the weather and the fog of this moment. */
    air: () => ({ light, ...over }),
    /** Starts or stops both clocks. Running ones are left alone, stopped ones keep the air. */
    run(on, set) {
      if (on && !timers) {
        timers = {};
        day(set);
        weather(set);
      } else if (!on && timers) {
        Object.values(timers).forEach(timer => cancel(timer));
        timers = null;
      }
    },
  };
}
