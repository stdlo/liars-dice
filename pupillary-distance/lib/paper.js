// The check on paper: a card lying on a sheet, and below it two dots whose
// distance the person knows from a ruler. The card gives the scale, and the
// dots are measured with it, as the pupils are.
import { CARD, cardSize, focalOf } from "./estimate.js";
import { reader } from "./iris.js";
import { followCard, lookForCard } from "./card.js";

// How much of the picture's width the card may fill.
const CARD_SHARES = [0.22, 0.3, 0.42, 0.6];
// Where the dots may be, in millimetres from the card's middle, and how
// finely that part is looked at.
const FIELD = { left: -85, right: 85, top: 32, bottom: 125, perMm: 3 };
const DOT = { least: 1.2, most: 10 };
// A card is this thick, so it is that much nearer the camera than the sheet.
const CARD_THICK = 0.76;

/** Maps millimetres from the card's middle to pixels, by its four corners. */
function cardPlane([a, b, c, d]) {
  const sum = { x: a.x - b.x + c.x - d.x, y: a.y - b.y + c.y - d.y };
  const e = { x: b.x - c.x, y: b.y - c.y };
  const f = { x: d.x - c.x, y: d.y - c.y };
  const det = e.x * f.y - e.y * f.x;
  const g = (sum.x * f.y - sum.y * f.x) / det;
  const h = (e.x * sum.y - e.y * sum.x) / det;
  return (x, y) => {
    const u = x / CARD.width + 0.5;
    const v = y / CARD.height + 0.5;
    const w = 1 + g * u + h * v;
    return {
      x: (a.x + (b.x - a.x + g * b.x) * u + (d.x - a.x + h * d.x) * v) / w,
      y: (a.y + (b.y - a.y + g * b.y) * u + (d.y - a.y + h * d.y) * v) / w,
    };
  };
}

/** The two largest dark round spots below the card, in millimetres. */
function findDots(image, corners) {
  const toPixels = cardPlane(corners);
  const at = reader(image);
  const width = Math.round((FIELD.right - FIELD.left) * FIELD.perMm);
  const height = Math.round((FIELD.bottom - FIELD.top) * FIELD.perMm);
  const light = new Float32Array(width * height);
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const p = toPixels(FIELD.left + u / FIELD.perMm, FIELD.top + v / FIELD.perMm);
      const inside = p.x >= 0 && p.y >= 0 && p.x < image.width && p.y < image.height;
      light[v * width + u] = inside ? at(p.x, p.y) : 255;
    }
  }
  const paper = Float32Array.from(light).sort()[Math.floor(light.length * 0.8)];
  const dark = paper * 0.6;
  const seen = new Uint8Array(light.length);
  const spots = [];
  for (let start = 0; start < light.length; start++) {
    if (seen[start] || light[start] >= dark) continue;
    const spot = { area: 0, weight: 0, x: 0, y: 0, left: width, right: 0, top: height, bottom: 0 };
    const waiting = [start];
    seen[start] = 1;
    while (waiting.length) {
      const i = waiting.pop();
      const u = i % width;
      const v = (i - u) / width;
      const weight = dark - light[i];
      spot.area++;
      spot.weight += weight;
      spot.x += weight * u;
      spot.y += weight * v;
      spot.left = Math.min(spot.left, u);
      spot.right = Math.max(spot.right, u);
      spot.top = Math.min(spot.top, v);
      spot.bottom = Math.max(spot.bottom, v);
      for (const next of [i - 1, i + 1, i - width, i + width]) {
        if (next < 0 || next >= light.length || seen[next]) continue;
        if (Math.abs((next % width) - u) > 1 || light[next] >= dark) continue;
        seen[next] = 1;
        waiting.push(next);
      }
    }
    const across = spot.right - spot.left + 1;
    const down = spot.bottom - spot.top + 1;
    const size = Math.sqrt(spot.area) / FIELD.perMm;
    const round = across / down > 0.6 && across / down < 1.7;
    const full = spot.area / (across * down) > 0.55;
    if (size < DOT.least || size > DOT.most || !round || !full) continue;
    spots.push({
      area: spot.area,
      x: FIELD.left + spot.x / spot.weight / FIELD.perMm,
      y: FIELD.top + spot.y / spot.weight / FIELD.perMm,
    });
  }
  if (spots.length < 2) return null;
  spots.sort((p, q) => q.area - p.area);
  return spots.slice(0, 2).map((spot) => ({ ...spot, pixel: toPixels(spot.x, spot.y) }));
}

/**
 * Whether what was found is a card lying on a sheet: all four sides in
 * view, and as tall for its width as a card is. Other rectangles, like the
 * sheet's own edges, are not.
 */
function lying(card) {
  const { upright } = cardSize(card.corners);
  return card.share > 0.6 && upright > 0.95 && upright < 1.05;
}

/**
 * Makes a looker for the check on paper. `look(image)` gives `hint`,
 * `sample` (the distance between the dots in this frame), and `found`.
 */
export function makePaperLooker() {
  let last = null;

  return function look(image) {
    const { width, height } = image;
    let card = null;
    if (last) card = followCard(image, last, cardSize(last).width / CARD.width, 4);
    if (!card || !lying(card)) {
      const seen = [];
      for (const share of CARD_SHARES) {
        const pixelsPerMm = (share * width) / CARD.width;
        // The search looks above a point. The card lies above the dots, so
        // it is looked for from a little below the picture's middle upward.
        const below = { x: width / 2, y: height / 2 + 45 * pixelsPerMm };
        const rough = lookForCard(image, below, { x: 1, y: 0 }, pixelsPerMm);
        if (rough) seen.push({ ...rough, pixelsPerMm });
      }
      seen.sort((p, q) => q.score - p.score);
      card = null;
      for (const rough of seen) {
        const sharp = followCard(image, rough.corners, rough.pixelsPerMm, 3.5);
        if (sharp && lying(sharp)) {
          card = sharp;
          break;
        }
      }
    }
    if (!card) {
      last = null;
      return { hint: "paperCard", sample: null, found: null };
    }
    const moved = last
      ? Math.max(...card.corners.map((p, i) => Math.hypot(p.x - last[i].x, p.y - last[i].y)))
      : Infinity;
    last = card.corners;
    const size = cardSize(card.corners);
    const found = { card: card.corners, dots: null };
    if (size.flat < 0.93) return { hint: "paperFlat", sample: null, found };
    const dots = findDots(image, card.corners);
    if (!dots) return { hint: "paperDots", sample: null, found };
    found.dots = dots.map((dot) => dot.pixel);
    if (moved > size.width * 0.01) return { hint: "still", sample: null, found };
    const nearness = size.width / (CARD.width * focalOf(width, height));
    const gap =
      Math.hypot(dots[0].x - dots[1].x, dots[0].y - dots[1].y) *
      (1 + CARD_THICK * nearness);
    return { hint: null, sample: { gap, card: size.width }, found };
  };
}
