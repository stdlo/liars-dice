// Finds a bank card, in any colour, with fingers over parts of it. A first
// look finds roughly where it is, from its known shape and from the size it
// should have; a second look follows
// each of its four sides to a fraction of a pixel.
import { CARD } from "./estimate.js";
import { reader } from "./iris.js";

const SHAPE = CARD.height / CARD.width;

// The first look works on a small upright copy of the forehead.
const LOOK = { perMm: 1.25, across: 170, up: 125 };
// How far the card may be rolled against the line through the eyes, the
// likeliest first.
export const ROLLS = [0, -3, 3, -6, 6, -9, 9].map((d) => (d * Math.PI) / 180);
// The card may look bigger or smaller than the irises say: irises differ
// between people, and the card is nearer than they are.
const SIZES = [0.86, 0.9, 0.94, 0.98, 1.02, 1.06, 1.1, 1.14, 1.18, 1.22];
// A card leaning back looks less tall.
const LEANS = [1, 0.96, 0.92];
// Corners are round and fingers hold them, so the ends of a side are left out.
const CORNER_MM = 5;
// The least difference in colour that counts as one.
const PLAIN = 14;

/**
 * An upright copy of the part of the picture above `middle`, as three planes
 * of colour.
 */
function copyAbove(image, middle, along, pixelsPerMm) {
  const width = Math.round(LOOK.across * LOOK.perMm);
  const height = Math.round(LOOK.up * LOOK.perMm);
  const stride = pixelsPerMm / LOOK.perMm;
  const down = { x: -along.y, y: along.x };
  const at = reader(image);
  const planes = [0, 1, 2].map(() => new Float32Array(width * height));
  const place = (u, v) => ({
    x: middle.x + ((u - width / 2) * along.x + (v - height) * down.x) * stride,
    y: middle.y + ((u - width / 2) * along.y + (v - height) * down.y) * stride,
  });
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const p = place(u, v);
      for (let c = 0; c < 3; c++) planes[c][v * width + u] = at(p.x, p.y, c);
    }
  }
  return { planes, width, height, place };
}

/**
 * Marks where colour changes sharply across (`upright` edges) or down
 * (`level` edges), one pixel thick and then widened by one, and counts them
 * along columns and rows so that any stretch is summed in one step.
 */
function edgeCounts({ planes, width, height }) {
  const size = width * height;
  const across = new Float32Array(size);
  const down = new Float32Array(size);
  for (let v = 1; v < height - 1; v++) {
    for (let u = 1; u < width - 1; u++) {
      const i = v * width + u;
      let ax = 0;
      let ay = 0;
      for (const plane of planes) {
        ax += (plane[i + 1] - plane[i - 1]) ** 2;
        ay += (plane[i + width] - plane[i - width]) ** 2;
      }
      across[i] = Math.sqrt(ax);
      down[i] = Math.sqrt(ay);
    }
  }
  const sorted = Float32Array.from(across).sort();
  const strong = Math.max(10, sorted[Math.floor(size * 0.8)]);
  const upright = new Uint8Array(size);
  const level = new Uint8Array(size);
  for (let v = 1; v < height - 1; v++) {
    for (let u = 1; u < width - 1; u++) {
      const i = v * width + u;
      if (
        across[i] > strong &&
        across[i] >= across[i - 1] &&
        across[i] >= across[i + 1]
      ) {
        upright[i - 1] = upright[i] = upright[i + 1] = 1;
      }
      if (
        down[i] > strong &&
        down[i] >= down[i - width] &&
        down[i] >= down[i + width]
      ) {
        level[i - width] = level[i] = level[i + width] = 1;
      }
    }
  }
  // alongRows[v][u] counts level edges in row v left of u; alongColumns
  // counts upright edges in column u above v.
  const alongRows = new Int32Array(size + height);
  const alongColumns = new Int32Array(size + width);
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      alongRows[v * (width + 1) + u + 1] =
        alongRows[v * (width + 1) + u] + level[v * width + u];
      alongColumns[(v + 1) * width + u] =
        alongColumns[v * width + u] + upright[v * width + u];
    }
  }
  return {
    levelShare: (v, from, to) =>
      (alongRows[v * (width + 1) + to] - alongRows[v * (width + 1) + from]) /
      (to - from),
    uprightShare: (u, from, to) =>
      (alongColumns[to * width + u] - alongColumns[from * width + u]) /
      (to - from),
  };
}

/** The best upright rectangle of a card's shape in one copy. */
function bestRectangle(copy) {
  const { width, height } = copy;
  const { levelShare, uprightShare } = edgeCounts(copy);
  const corner = Math.round(CORNER_MM * LOOK.perMm);
  let best = { score: 0 };
  for (const size of SIZES) {
    const w = Math.round(CARD.width * LOOK.perMm * size);
    for (const lean of LEANS) {
      const h = Math.round(w * SHAPE * lean);
      for (let top = 1; top + h < height - 1; top++) {
        for (let left = 1; left + w < width - 1; left++) {
          const upper = levelShare(top, left + corner, left + w - corner);
          const lower = levelShare(top + h, left + corner, left + w - corner);
          if (upper + lower < 0.8) continue;
          const sides = [
            upper,
            lower,
            uprightShare(left, top + corner, top + h - corner),
            uprightShare(left + w, top + corner, top + h - corner),
          ];
          const score = sides[0] + sides[1] + sides[2] + sides[3];
          if (score <= best.score) continue;
          sides.sort((a, b) => a - b);
          // Fingers may hide much of one side, but not of two.
          if (sides[0] < 0.2 || sides[1] < 0.45) continue;
          best = { score, left, top, w, h };
        }
      }
    }
  }
  return best.score >= 2.5 ? best : null;
}

/**
 * Looks for the card above `middle`, a point of the picture, where `along`
 * is the unit vector of the card's long side as far as it is known, and
 * `pixelsPerMm` the picture's scale there as far as it is known. `rolls` are
 * the rolls to try: all of them, or a few when the next frame will try the
 * rest. Gives four rough corners, top left first and clockwise, or null.
 */
export function lookForCard(image, middle, along, pixelsPerMm, rolls = ROLLS) {
  const level = Math.atan2(along.y, along.x);
  let best = null;
  for (const roll of rolls) {
    const tilted = { x: Math.cos(level + roll), y: Math.sin(level + roll) };
    const copy = copyAbove(image, middle, tilted, pixelsPerMm);
    const found = bestRectangle(copy);
    if (found && (!best || found.score > best.score)) {
      best = { ...found, place: copy.place };
    }
  }
  if (!best) return null;
  const { left, top, w, h, place } = best;
  return {
    score: best.score,
    corners: [
      place(left, top),
      place(left + w, top),
      place(left + w, top + h),
      place(left, top + h),
    ],
  };
}

/** Repeatable picks, so that the same picture gives the same answer. */
function picker() {
  let a = 12345;
  return (below) => {
    a = (Math.imul(a, 1103515245) + 12345) | 0;
    return ((a >>> 8) % 65536) % below;
  };
}

/**
 * Follows one side from `from` to `to`: at each step along it, the sharpest
 * change in colour within `reach` pixels to either side. A straight line is
 * fitted to the steps that agree, which leaves out fingers. Gives the line
 * as two points, and what share of the side agreed with it.
 */
function followSide(at, from, to, reach, pixelsPerMm) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const t = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  const n = { x: -t.y, y: t.x };
  const margin = CORNER_MM * pixelsPerMm;
  const spots = [];
  const count = Math.floor((length - 2 * margin) / 2);
  const span = Math.ceil(reach);
  const colour = new Float32Array((2 * span + 3) * 3);
  for (let k = 0; k <= count; k++) {
    const s = margin + 2 * k;
    const px = from.x + t.x * s;
    const py = from.y + t.y * s;
    for (let j = -span - 1; j <= span + 1; j++) {
      for (let c = 0; c < 3; c++) {
        colour[(j + span + 1) * 3 + c] = at(px + n.x * j, py + n.y * j, c);
      }
    }
    const change = (j) => {
      const i = (j + span + 1) * 3;
      return Math.hypot(
        colour[i + 3] - colour[i - 3],
        colour[i + 4] - colour[i - 2],
        colour[i + 5] - colour[i - 1],
      );
    };
    // The sharpest change that is sharper than its neighbours: a sharper one
    // at the end of the reach belongs to something beyond it.
    let peak = null;
    for (let j = -span + 1; j < span; j++) {
      const here = change(j);
      if (here < change(j - 1) || here < change(j + 1)) continue;
      if (peak === null || here > change(peak)) peak = j;
    }
    if (peak === null) continue;
    const height = change(peak);
    if (height < PLAIN) continue;
    const before = change(peak - 1);
    const after = change(peak + 1);
    const bend = before - 2 * height + after;
    const shift = bend < 0 ? (0.5 * (before - after)) / bend : 0;
    spots.push({ s, offset: peak + shift });
  }
  if (spots.length < 6) return null;

  const pick = picker();
  const NEAR = 0.8;
  let agreed = [];
  for (let attempt = 0; attempt < 80; attempt++) {
    const p = spots[pick(spots.length)];
    const q = spots[pick(spots.length)];
    if (Math.abs(p.s - q.s) < length / 5) continue;
    const slope = (q.offset - p.offset) / (q.s - p.s);
    const near = spots.filter(
      (o) => Math.abs(o.offset - p.offset - slope * (o.s - p.s)) < NEAR,
    );
    if (near.length > agreed.length) agreed = near;
  }
  if (agreed.length < 6) return null;
  const meanS = agreed.reduce((sum, o) => sum + o.s, 0) / agreed.length;
  const meanO = agreed.reduce((sum, o) => sum + o.offset, 0) / agreed.length;
  let top = 0;
  let bottom = 0;
  for (const o of agreed) {
    top += (o.s - meanS) * (o.offset - meanO);
    bottom += (o.s - meanS) ** 2;
  }
  const slope = top / bottom;
  const point = (s) => {
    const offset = meanO + slope * (s - meanS);
    return {
      x: from.x + t.x * s + n.x * offset,
      y: from.y + t.y * s + n.y * offset,
    };
  };
  return { a: point(0), b: point(length), share: agreed.length / (count + 1) };
}

function crossing(p, q) {
  const d1 = { x: p.b.x - p.a.x, y: p.b.y - p.a.y };
  const d2 = { x: q.b.x - q.a.x, y: q.b.y - q.a.y };
  const k =
    ((q.a.x - p.a.x) * d2.y - (q.a.y - p.a.y) * d2.x) /
    (d1.x * d2.y - d1.y * d2.x);
  return { x: p.a.x + d1.x * k, y: p.a.y + d1.y * k };
}

// A card's corners are rounded, so just inside where two of its sides would
// cross there is no card: that spot looks like what lies beyond the card, and
// unlike the card's rim a little farther along either side. Where a finger,
// a hand, or a stripe's edge crosses a side instead, the spot is the card's
// own print or the shadow on it. Spots are in millimetres along the two sides
// from their crossing.
const CORNER_GAP = [
  [0.5, 0.5],
  [0.35, 0.8],
  [0.8, 0.35],
];
const RIM = [
  [4.2, 0.6],
  [5.2, 0.6],
];
const BEYOND_RIM = [
  [4.2, -0.9],
  [5.2, -0.9],
];
// How unlike the rim the spot has to be, and how like what lies beyond, as
// shares of the difference between those two. A blurred picture mixes a
// little of the card into the spot, and a card's print can be of a colour
// between the two.
const UNLIKE_RIM = 0.6;
const LIKE_BEYOND = 0.35;
/**
 * Whether the card's own round corner is where two found sides cross at
 * `p`. `a` and `b` are one millimetre along each side into the card, in
 * pixels.
 */
function isOwnCorner(at, p, a, b) {
  const colour = (spots, swap) => {
    const sum = [0, 0, 0];
    for (const [u0, v0] of spots) {
      const [u, v] = swap ? [v0, u0] : [u0, v0];
      for (let c = 0; c < 3; c++) {
        sum[c] += at(p.x + a.x * u + b.x * v, p.y + a.y * u + b.y * v, c);
      }
    }
    return sum.map((value) => value / spots.length);
  };
  const apart = (p1, p2) =>
    Math.hypot(p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]);
  const gap = colour(CORNER_GAP);
  let likeBeyond = false;
  for (const swap of [false, true]) {
    const rim = colour(RIM, swap);
    const beyond = colour(BEYOND_RIM, swap);
    const edge = apart(rim, beyond);
    if (edge < PLAIN || apart(gap, rim) < UNLIKE_RIM * edge) return false;
    // A shadow may lie along one side of the card, so one side is enough.
    if (apart(gap, beyond) < LIKE_BEYOND * edge) likeBeyond = true;
  }
  return likeBeyond;
}

// How much of a short end has to lie on one straight line for it to count.
const END_SHARE = 0.6;

// A card's back has a dark stripe along a long side, and its edge is
// sharper than the card's own. The card's own long side is looked for this
// far beyond a found one that ends in no corner of the card's, in steps.
const STRIPE_REACH_MM = 18;
const STRIPE_STEP_MM = 2.5;

/**
 * Sharpens rough corners into exact ones, or gives null when a side cannot
 * be followed well. `reachMm` is how far off the rough corners may be.
 * `own` says of each corner whether it is the card's own round one: a side
 * with neither of its corners its own is not known to be the card's.
 */
export function followCard(image, corners, pixelsPerMm, reachMm) {
  const at = reader(image);
  let now = corners;
  let sides = [];
  for (const reach of [reachMm * pixelsPerMm, Math.max(3, pixelsPerMm)]) {
    sides = [0, 1, 2, 3].map((i) =>
      followSide(at, now[i], now[(i + 1) % 4], reach, pixelsPerMm),
    );
    if (sides.some((side) => !side)) return null;
    now = [0, 1, 2, 3].map((i) => crossing(sides[(i + 3) % 4], sides[i]));
  }
  const sorted = sides.map((side) => side.share).sort((a, b) => a - b);
  if (sorted[0] < 0.25 || sorted[1] < 0.5) return null;

  /** Whether each corner where these four sides cross is the card's own. */
  const ownCorners = (crossings) =>
    crossings.map((corner, i) => {
      // Corners 0 and 1 end the top long side, 1 and 2 the right short end.
      const onLongSide = i % 2 === 0 ? i + 1 : i - 1;
      const onShortEnd = 3 - i;
      const perMm = (j, mm) => ({
        x: (crossings[j].x - corner.x) / mm,
        y: (crossings[j].y - corner.y) / mm,
      });
      return isOwnCorner(
        at,
        corner,
        perMm(onLongSide, CARD.width),
        perMm(onShortEnd, CARD.height),
      );
    });
  // A short end that a finger hides half of shows two straight edges, the
  // card's and the finger's, and either could be followed.
  if (sides[1].share < END_SHARE || sides[3].share < END_SHARE) {
    return {
      corners: now,
      share: sorted[0],
      own: [false, false, false, false],
    };
  }
  let own = ownCorners(now);
  // Sides 0 and 2 are the long ones, from corner 0 to 1 and from 2 to 3.
  for (const long of [0, 2]) {
    if (own[long] || own[long + 1]) continue;
    const from = now[long];
    const to = now[long + 1];
    const across = now[3 - long];
    const tall = Math.hypot(from.x - across.x, from.y - across.y);
    const out = {
      x: (from.x - across.x) / tall,
      y: (from.y - across.y) / tall,
    };
    const perMm = tall / CARD.height;
    for (let mm = STRIPE_STEP_MM; mm <= STRIPE_REACH_MM; mm += STRIPE_STEP_MM) {
      const shift = (p) => ({
        x: p.x + out.x * mm * perMm,
        y: p.y + out.y * mm * perMm,
      });
      const side = followSide(
        at,
        shift(from),
        shift(to),
        (STRIPE_STEP_MM / 2) * perMm,
        pixelsPerMm,
      );
      if (!side || side.share < 0.5) continue;
      const tried = sides.with(long, side);
      const crossings = [0, 1, 2, 3].map((i) =>
        crossing(tried[(i + 3) % 4], tried[i]),
      );
      const triedOwn = ownCorners(crossings);
      if (triedOwn[long] || triedOwn[long + 1]) {
        sides = tried;
        now = crossings;
        own = triedOwn;
        break;
      }
    }
  }
  return { corners: now, share: sorted[0], own };
}
