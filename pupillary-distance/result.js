// Shows a finished measurement: the whole distance large, each side with a
// range of its own, what the light cost, and the two scales side by side.
import {
  IRIS,
  IRIS_NORMAL,
  LEAST_GIVE,
  median,
  toHalf,
  upToHalf,
} from "./lib/estimate.js";
import { draw } from "./camera.js";

const $ = (id) => document.getElementById(id);
const half = (mm) => toHalf(mm).toFixed(1);
const give = (mm) => upToHalf(mm).toFixed(1);
const readings = [];

function scale(result) {
  const from = Math.floor((result.far - 9) / 2) * 2;
  const x = (mm) => 20 + ((mm - from) / 18) * 520;
  let marks = "";
  for (let mm = from; mm <= from + 18; mm += 2) {
    marks += `<path d="M${x(mm)} 30v10" stroke="#f1fbf7"/><text x="${x(mm)}" y="58" text-anchor="middle">${mm}</text>`;
  }
  const low = x(toHalf(result.far) - upToHalf(result.give));
  const high = x(toHalf(result.far) + upToHalf(result.give));
  $("scale").setAttribute(
    "aria-label",
    `A ruler from ${from} to ${from + 18} mm with the range marked.`,
  );
  $("scale").innerHTML =
    `<path d="M20 35h520" stroke="#f1fbf7"/>${marks}` +
    `<rect x="${low}" y="8" width="${high - low}" height="18" rx="4" fill="#ffd02e"/>` +
    `<path d="M${x(toHalf(result.far))} 4v26" stroke="#10201b" stroke-width="3"/>`;
}

/** What is known of the two sides, and no more. */
function sidesWords(result) {
  const apart = Math.abs(toHalf(result.right) - toHalf(result.left));
  // The two sides add up to the whole, so what one gains the other loses.
  const seen = 2 * upToHalf(result.sideGive);
  const sure =
    apart > seen
      ? `Your ${result.right > result.left ? "right" : "left"} side is the wider one.`
      : `They differ by ${apart.toFixed(1)} mm, which is within what this page can tell apart (${seen.toFixed(1)} mm): your two sides may be equal.`;
  return `Each side is from the middle of that eye to the bridge of your nose, with the turn of your head taken away, give or take ${give(result.sideGive)} mm. ${sure}`;
}

/**
 * What the light cost, or nothing when it cost nothing. `light.dim` of
 * `light.frames` frames could not be used for the light: the face was too
 * dark, or its edges were too soft or the card was not found in dim light; `light.dimThroughout` says the frames
 * that did count were dim too.
 */
function lightWords(result, light) {
  const lost = light.frames > 0 ? light.dim / light.frames : 0;
  if (lost < 0.2 && !light.dimThroughout) return "";
  const help =
    "Face a window or a lamp, with none behind you, and measure again.";
  if (lost < 0.2) {
    return `The light on your face was dim. Drawn faces read no worse in light like it, but a real camera’s picture turns grainy. If two readings disagree, it is the light: ${help.toLowerCase()}`;
  }
  const cost =
    upToHalf(result.give) > LEAST_GIVE
      ? ` The range is ± ${give(result.give)} mm; with enough steady frames it is ± ${LEAST_GIVE.toFixed(1)}.`
      : "";
  return `It was the light: ${light.dim} of ${light.frames} frames could not be used because the light was too poor.${cost} ${help}`;
}

/**
 * Shows a result by the card. `kept` is the last frame with a card and what
 * was found in it, for the person to check by eye.
 */
export function showResult(result, kept, light) {
  $("far").textContent = half(result.far);
  $("give").textContent = give(result.give);
  const low = half(toHalf(result.far) - upToHalf(result.give));
  const high = half(toHalf(result.far) + upToHalf(result.give));
  $("range").textContent =
    `Between ${low} and ${high} mm. A prescription that is not between them is unlikely, if the card lay flat on your forehead. “Check what it found” shows whether the box is on the card’s own edges.`;
  scale(result);
  $("right").textContent = half(result.right);
  $("left").textContent = half(result.left);
  for (const id of ["right-give", "left-give"]) {
    $(id).textContent = give(result.sideGive);
  }
  $("near").textContent = half(result.near);
  $("sides-words").textContent = sidesWords(result);
  const lightTrouble = lightWords(result, light);
  $("light-words").textContent = lightTrouble;
  $("light-words").hidden = !lightTrouble;

  const [narrow, wide] = IRIS_NORMAL.map((mm) => mm.toFixed(1));
  $("checks").innerHTML =
    `<li><b>${half(result.far)} mm</b><span>By the card, 85.6 mm wide, seen from ${result.span.toFixed(1)} times as far at its farthest as at its nearest.</span></li>` +
    `<li><b>${half(result.irisPd)} mm</b><span>By your irises alone, taken as ${IRIS.usual} mm wide like most people’s, and right only without glasses. Give or take ${give(result.irisGive)}.</span></li>` +
    `<li class="${result.scalesAgree ? "" : "off"}"><b>${result.irisWidth.toFixed(1)} mm</b><span>Your iris, measured by the card. Nearly everyone’s is between ${narrow} and ${wide}.</span></li>`;
  $("disagree").hidden = result.scalesAgree;
  $("show-seen").onclick = () => {
    draw($("seen-canvas"), kept.image, kept.found, "#ffd02e", true);
    $("seen-dialog").showModal();
  };
  readings.push(result);
  showReadings(true);
  $("face-result").hidden = false;
  $("face-result").focus();
}

/** The list of this visit's readings, shown once there are two. */
export function showReadings(visible) {
  $("history").hidden = !visible || readings.length < 2;
  $("readings").innerHTML = readings
    .map(
      (reading, i) =>
        `<li><b>${half(reading.far)} mm</b><span>Reading ${i + 1}, give or take ${give(reading.give)}</span></li>`,
    )
    .join("");
  const all = readings.map((reading) => reading.far);
  const spread = Math.max(...all) - Math.min(...all);
  $("agreement").textContent =
    `They differ by ${spread.toFixed(1)} mm, and their middle is ${half(median(all))} mm. ` +
    "Readings that agree show the measuring is steady. They share how the card sits on your forehead, so the range stays.";
}
