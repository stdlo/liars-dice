// The check on paper: measures between two pen dots three times, with the
// camera moved between, and shows whether the three agree.
import { median } from "./lib/estimate.js";
import { makePaperLooker } from "./lib/paper.js";

const $ = (id) => document.getElementById(id);

const TAKES = 3;
const FRAMES_A_TAKE = 8;
// A take's words stay this long at least, in milliseconds.
const WORDS_STAY = 1800;
const WORDS = {
  paperCard: "Show the whole card, long side level",
  paperFlat: "Hold the camera straight above the card",
  paperDots: "Show both dots, below the card",
};

/**
 * Watches one frame at a time. Gives what to say, what to draw, how far
 * along it is from 0 to 1, and `takes` once all three are made.
 */
export function makePaperCheck() {
  const look = makePaperLooker();
  const takes = [];
  let gaps = [];
  let lastCard = null;
  let waitForMove = false;
  let said = "";
  let since = -Infinity;

  return function check(image, now) {
    const { hint, sample, found } = look(image);
    let words = WORDS[hint] ?? "Hold still";
    if (sample && waitForMove) {
      if (Math.abs(sample.card / lastCard - 1) > 0.06) waitForMove = false;
      else words = "Now move the camera a little nearer or farther";
    } else if (sample) {
      gaps.push(sample.gap);
      if (gaps.length >= FRAMES_A_TAKE) {
        takes.push(median(gaps));
        gaps = [];
        lastCard = sample.card;
        waitForMove = true;
      }
    }
    if (words !== said && now - since >= WORDS_STAY) {
      said = words;
      since = now;
    }
    return {
      words: said,
      found,
      progress: (takes.length + gaps.length / FRAMES_A_TAKE) / TAKES,
      soFar: takes.map((take) => `${take.toFixed(1)} mm`).join(", "),
      takes: takes.length >= TAKES ? takes : null,
    };
  };
}

export function showPaperResult(takes) {
  const spread = Math.max(...takes) - Math.min(...takes);
  $("paper-measured").textContent = median(takes).toFixed(1);
  $("paper-words").textContent =
    spread <= 0.5
      ? "Three measurements agree. Your ruler should say the same, to about half a millimetre. This proves the card as a ruler and the measuring in the picture, not the finding of eyes."
      : `The three measurements differ by ${spread.toFixed(1)} mm, which is too much. Lay the sheet flat, give it more light, and check again.`;
  $("paper-takes").innerHTML = takes
    .map(
      (take, i) =>
        `<li><b>${take.toFixed(1)} mm</b><span>Take ${i + 1}</span></li>`,
    )
    .join("");
  $("paper-result").hidden = false;
  $("paper-result").focus();
}
