// Decides what to ask of the person, one thing at a time. A trouble is said
// only once it has kept good frames away for a while, so a blink, a shake,
// or a card that slips for a moment says nothing, and what is asked stays
// long enough to be taken in.

// A trouble has to keep good frames away this long before it is said, and
// what is asked stays this long at least, in milliseconds.
const HOLD_OFF = 1500;
const STAY = 2000;

// The card is trusted once it was seen in this many frames. The person has
// done enough once the far frames are this many times farther than the near
// ones, or, when the arm has reached its far end, this many times.
const CARD_FRAMES = 12;
const FAR_ENOUGH = 1.7;
const FAR_ENOUGH_AT_REACH = 1.35;
const ENOUGH_FRAMES = 45;
// A number may be taken by hand from this span on: nearer to one distance
// than this, where the card sits is only guessed.
const SPAN_TO_STOP = 1.2;
// From farther than this the face is small, and coming nearer gains more.
const FAR_START = 420;
// Whites of the eyes less bright than this, from 0 to 255, are in dim light:
// soft edges are then the light's doing, not the hand's.
export const DIM = 100;
// Darker than this, the card's edges fade into what is behind them, so a
// card that is not found is the light's doing too.
const TOO_DIM_FOR_CARD = 70;
const SOFT = ["blur", "still"];
const NO_CARD = ["card", "corners", "flat"];

/**
 * Whether a frame that did not count failed for the light: its `hint` says
 * so, or says what poor light also causes while the whites of the eyes,
 * `light` from 0 to 255, are dim.
 */
export function isLightsDoing(hint, light) {
  if (hint === "dark") return true;
  if (light === null) return false;
  return (
    (SOFT.includes(hint) && light < DIM) ||
    (NO_CARD.includes(hint) && light < TOO_DIM_FOR_CARD)
  );
}

/**
 * Makes a guide for one measurement. `guide(frame)` takes what the looker
 * made of a frame (`hint`, `sample`, `light`), the time `now` in
 * milliseconds, and the `result` so far, and gives `cue`, the one thing to
 * ask for now; `stage`, "card", "move", or "done"; `progress` from 0 to 1;
 * `mayStop`, whether a number can be taken now; and `news`, "card" when the
 * card has just been trusted, "step" when the person has moved a tenth of
 * the way on, or null.
 */
export function makeGuide() {
  let started = null;
  let lastGood = null;
  let recent = [];
  let carded = 0;
  let stage = "card";
  let toward = null;
  let reachedEnd = false;
  let shown = null;
  let since = -Infinity;
  let tenths = 0;

  return function guide({ hint, sample, light }, now, result) {
    started ??= now;
    if (sample?.card) {
      carded++;
      lastGood = now;
    }
    recent = recent.filter((asked) => now - asked.at < HOLD_OFF);
    if (hint) recent.push({ hint, at: now });

    let news = null;
    if (stage === "card" && result?.by === "card" && carded >= CARD_FRAMES) {
      stage = "move";
      toward = result.distance > FAR_START ? "nearer" : "farther";
      news = "card";
    }
    const span = stage === "move" ? result.span : 1;
    const enough = reachedEnd ? FAR_ENOUGH_AT_REACH : FAR_ENOUGH;
    const progress =
      stage === "card"
        ? 0
        : Math.min(1, Math.log(span) / Math.log(enough)) * 0.8 +
          Math.min(1, carded / ENOUGH_FRAMES) * 0.2;
    if (stage === "move" && span >= enough && carded >= ENOUGH_FRAMES) {
      stage = "done";
    }
    if (Math.floor(progress * 10) > tenths) {
      tenths = Math.floor(progress * 10);
      news ??= "step";
    }

    let cue = stage === "card" ? "card" : toward;
    if (now - (lastGood ?? started) >= HOLD_OFF && recent.length > 0) {
      const counts = new Map();
      for (const { hint: asked } of recent) {
        counts.set(asked, (counts.get(asked) ?? 0) + 1);
      }
      const [trouble] = [...counts].sort((p, q) => q[1] - p[1])[0];
      if (stage === "move" && (trouble === "closer" || trouble === "farther")) {
        // The arm or the picture has reached its end: go the other way.
        toward = trouble === "closer" ? "nearer" : "farther";
        reachedEnd ||= trouble === "closer";
        cue = toward;
      } else if (trouble === "closer" || trouble === "farther") {
        cue = trouble === "closer" ? "tooFar" : "tooNear";
      } else if (isLightsDoing(trouble, light)) {
        cue = "dark";
      } else if (SOFT.includes(trouble)) {
        cue = "steady";
      } else {
        cue = trouble;
      }
    }
    if (stage === "done") cue = "done";
    const urgent = news === "card" || stage === "done";
    if (cue !== shown && (urgent || now - since >= STAY)) {
      shown = cue;
      since = now;
    }
    return {
      cue: shown,
      stage,
      progress,
      mayStop: stage !== "card" && span >= SPAN_TO_STOP,
      news,
    };
  };
}
