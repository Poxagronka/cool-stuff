// the dynamic backdrop: the air of either coast goes round these stages by itself.
// every page starts in the storm, and the owner and a guest see the same round.

const STAGES = [
  { light: "overcast", weather: "storm", fog: 40 },
  { light: "overcast", weather: "rain", fog: 45 },
  { light: "sunset", weather: "windy", fog: 25 },
  { light: "moon", weather: "calm", fog: 35 },
  { light: "night", weather: "snow", fog: 30 },
  { light: "dawn", weather: "calm", fog: 80 },
  { light: "day", weather: "calm", fog: 20 },
  { light: "overcast", weather: "windy", fog: 30 },
];
const HOLD = 20, FADE = 8; // seconds a stage stays, and the way to the next one

let at = 0, timer = 0;

/** The stage of this moment. */
export const stage = () => STAGES[at];

/** Starts or stops the clock. One that runs is left alone, and a stopped one keeps its stage. */
export function run(on, set) {
  if (!on) {
    clearTimeout(timer);
    timer = 0;
  } else if (!timer) timer = setTimeout(next, HOLD * 1000, set);
}

function next(set) {
  at = (at + 1) % STAGES.length;
  timer = setTimeout(next, (FADE + HOLD) * 1000, set);
  set({ ...stage(), seconds: FADE });
}
