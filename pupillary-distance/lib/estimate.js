// Turns what was found in many frames into a pupillary distance and its range.
// Lengths are millimetres unless a name says pixels.

export const CARD = { width: 85.6, height: 53.98, corner: 3.18 };

// The width of the iris from white to white: Rüfer, Schröder, and Erb,
// "White-to-white corneal diameter: normal values in healthy humans obtained
// with the Orbscan II topography system", Cornea 24(3), 2005, pages 259 to
// 261. In 743 eyes of 390 people it was 11.77 ± 0.37 mm in men and
// 11.64 ± 0.47 mm in women, 11.71 ± 0.42 mm together, and normal from 10.70
// to 12.58 mm.
export const IRIS = { usual: 11.71, sd: 0.42 };

// From an eye's centre of rotation to the middle of its iris.
export const EYE_TURN_RADIUS = 10.5;

// How far the irises lie behind the middle of a card on the forehead, along
// the camera's line: the brow stands about a centimetre in front of the
// cornea, and the iris a few millimetres behind that. A hand may hold the card
// some way off the forehead too, so this is known only loosely. It matters less
// once the person has moved the phone, because frames at different distances
// measure it.
export const CARD_FRONT = { usual: 14, sd: 12 };

// A camera's focal length as a share of its picture's diagonal. Front cameras
// of phones and laptops see 63 to 90 degrees across the diagonal.
export const FOCAL = { perDiagonal: 0.63, sd: 0.11 };

// From an eye's centre of rotation to the plane of a pair of glasses.
const GLASSES_RADIUS = 27;
const READING_DISTANCE = 400;

// What the finders can be off by after any number of frames, as a share: the
// edge of a card or an iris is not where the brightness says to a fraction
// of a pixel, and a lens bends the picture a little. The width of an iris
// is the harder of the two to find.
const FINDER_SHARE = 0.006;
const IRIS_FINDER_SHARE = 0.02;
// A card rocks on a forehead, so it is never quite level with the eyes.
const ROCK_SHARE = 0.002;

// Distances are sorted into steps this wide, as a share of the distance.
const STEP = 0.06;
// Frames in one step share their errors, so a step never counts for more
// than this many frames, and a step of fewer than the least is a stray.
const STEP_FRAMES = 6;
const LEAST_FRAMES = 3;
// However many frames there are, an edge is not known to better than this
// part of a pixel, so small pictures of the card and the eyes count for less.
const PIXEL = 0.35;

export function median(values) {
  const sorted = Float64Array.from(values).sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The usual distance from the median, scaled to stand for one deviation. */
export function scatter(values) {
  const middle = median(values);
  return 1.4826 * median(values.map((v) => Math.abs(v - middle)));
}

export const focalOf = (width, height) =>
  FOCAL.perDiagonal * Math.hypot(width, height);

/**
 * The size of a card from its four corners, top left first and clockwise.
 * `width` is what its long side would span in pixels if it faced the camera:
 * a tilt shortens a card in one direction only, so the longer of its two
 * stretches is its true scale. `flat` is the shorter over the longer, 1 when
 * the card faces the camera. `upright` is how tall it looks for its width,
 * over how tall a card is for its width.
 */
export function cardSize([a, b, c, d]) {
  const halfW = CARD.width / 2;
  const halfH = CARD.height / 2;
  const m11 = (b.x + c.x - a.x - d.x) / (4 * halfW);
  const m21 = (b.y + c.y - a.y - d.y) / (4 * halfW);
  const m12 = (c.x + d.x - a.x - b.x) / (4 * halfH);
  const m22 = (c.y + d.y - a.y - b.y) / (4 * halfH);
  const sum = m11 ** 2 + m12 ** 2 + m21 ** 2 + m22 ** 2;
  const gap = Math.hypot(
    m11 ** 2 + m12 ** 2 - m21 ** 2 - m22 ** 2,
    2 * (m11 * m21 + m12 * m22),
  );
  const long = Math.sqrt((sum + gap) / 2);
  const short = Math.sqrt(Math.max(sum - gap, 0) / 2);
  return {
    width: long * CARD.width,
    flat: short / long,
    upright: Math.hypot(m12, m22) / Math.hypot(m11, m21),
  };
}

/**
 * Sorts frames into steps of distance and gives each step's median.
 * `x` is nearness, one over the distance, `y` what is measured there,
 * `lift` what a nod of the head adds to it, and `fine` how finely the
 * picture's pixels resolve it, as a share.
 */
function steps(points) {
  const groups = new Map();
  for (const point of points) {
    const key = Math.round(Math.log(point.x) / STEP);
    groups.set(key, [...(groups.get(key) ?? []), point]);
  }
  const offs = [];
  for (const group of groups.values()) {
    const middle = median(group.map((p) => p.y));
    if (group.length > 1) offs.push(...group.map((p) => p.y / middle - 1));
  }
  const share = offs.length > 3 ? scatter(offs) : 0;
  const all = [...groups.values()];
  const full = all.filter((group) => group.length >= LEAST_FRAMES);
  return (full.length > 0 ? full : all).map((group) => {
    const y = median(group.map((p) => p.y));
    const counted = Math.min(group.length, STEP_FRAMES);
    const fine = median(group.map((p) => p.fine));
    return {
      x: median(group.map((p) => p.x)),
      y,
      lift: median(group.map((p) => p.lift)),
      sd: y * Math.hypot(share / Math.sqrt(counted), fine),
    };
  });
}

/**
 * Fits y = a (1 + k x + lift) to the steps, where k is known beforehand only as
 * about `usual` give or take `sd`. Near and far steps together measure k,
 * and the less they span, the more the answer leans on what was known.
 * Gives a and its deviation with k's doubt inside it.
 */
function fitToFar(points, usual, sd) {
  const data = steps(points);
  const GRID = 121;
  const tryAll = (stretch) => {
    const tries = [];
    for (let i = 0; i < GRID; i++) {
      const k = usual + sd * ((i / (GRID - 1)) * 8 - 4);
      let top = 0;
      let bottom = 0;
      for (const { x, y, lift, sd: s } of data) {
        const g = 1 + k * x + lift;
        top += (y * g) / (s * stretch) ** 2;
        bottom += g ** 2 / (s * stretch) ** 2;
      }
      const a = top / bottom;
      let misfit = 0;
      for (const { x, y, lift, sd: s } of data) {
        misfit += ((y - a * (1 + k * x + lift)) / (s * stretch)) ** 2;
      }
      tries.push({ k, a, bottom, misfit, known: ((k - usual) / sd) ** 2 });
    }
    return tries;
  };
  // When the steps lie farther from the line than their own scatter
  // explains, something else moved between them, and all count for less.
  const first = tryAll(1);
  const loose = Math.min(...first.map((t) => t.misfit + t.known));
  const closest = first.find((t) => t.misfit + t.known === loose);
  const spare = data.length - 2;
  const stretch = spare > 0 ? Math.max(1, Math.sqrt(closest.misfit / spare)) : 1;
  const tries = tryAll(stretch);
  const least = Math.min(...tries.map((t) => t.misfit + t.known));
  let total = 0;
  let mean = 0;
  let square = 0;
  let kMean = 0;
  for (const t of tries) {
    const weight =
      Math.exp((least - t.misfit - t.known) / 2) / Math.sqrt(t.bottom);
    total += weight;
    mean += weight * t.a;
    square += weight * (t.a ** 2 + 1 / t.bottom);
    kMean += weight * t.k;
  }
  mean /= total;
  return {
    a: mean,
    sd: Math.sqrt(Math.max(square / total - mean ** 2, 0)),
    k: kMean / total,
    span:
      Math.max(...data.map((d) => d.x)) / Math.min(...data.map((d) => d.x)),
  };
}

/**
 * The far pupillary distance by the card. Each frame has the card's `card`
 * width and the `pupils` gap in pixels. Seen from a distance z, the card's
 * width over the pupils' gap is (85.6 / PD) (1 + k / z), where k is how far
 * the eyes' centres of rotation lie behind the card: the pupils sit deeper
 * than the card, and eyes on a near lens turn in, and both fade as 1 / z.
 * A head nodded forward by `nod` brings a card that sits `cardUp` above the
 * eyes nearer still, by cardUp sin(nod).
 */
export function byCard(frames, focal) {
  const points = frames.map((f) => {
    const x = f.card / (CARD.width * focal);
    return {
      x,
      y: f.card / f.pupils,
      lift: f.cardUp * Math.sin(f.nod) * x,
      fine: PIXEL * Math.hypot(1 / f.card, 1 / f.pupils),
    };
  });
  const usual = CARD_FRONT.usual + EYE_TURN_RADIUS;
  const sd = Math.hypot(CARD_FRONT.sd, usual * (FOCAL.sd / FOCAL.perDiagonal));
  const fit = fitToFar(points, usual, sd);
  const pd = CARD.width / fit.a;
  return {
    pd,
    sd: pd * Math.hypot(fit.sd / fit.a, FINDER_SHARE, ROCK_SHARE),
    span: fit.span,
    behind: fit.k,
  };
}

/**
 * The far pupillary distance by the iris alone, taken as the usual width.
 * The iris lies in the pupils' plane, so only the turning in is corrected.
 */
export function byIris(frames, focal) {
  const ratios = frames.map((f) => {
    const distance = (focal * IRIS.usual) / f.iris;
    return (f.pupils / f.iris) * (1 + EYE_TURN_RADIUS / distance);
  });
  const pd = IRIS.usual * median(ratios);
  return { pd, sd: pd * Math.hypot(IRIS.sd / IRIS.usual, IRIS_FINDER_SHARE) };
}

/** This person's iris width, by the card and the distance it found. */
export function irisByCard(frames, focal, behind) {
  const front = behind - EYE_TURN_RADIUS;
  return median(
    frames.map((f) => {
      const nearness = f.card / (CARD.width * focal);
      return ((CARD.width * f.iris) / f.card) * (1 + front * nearness);
    }),
  );
}

export const toHalf = (mm) => Math.round(mm * 2) / 2;
/** A range is never said narrower than it is. */
export const upToHalf = (mm) => Math.ceil(mm * 2 - 1e-9) / 2;

// How far a frame's iris may be from the usual one, as a share.
const STEADY = 0.07;

/** How many deviations a stated range reaches to each side. */
const REACH = 2;

// No range by the card is narrower than this to each side: how a lens bends
// the picture and how the card was held are not in the fit.
const LEAST_GIVE = 1.5;

/**
 * Everything the page shows. `frames` are the good frames so far, each with
 * `pupils` and `iris` in pixels, `rightShare` (how much of the gap is on the
 * person's right of the nose), and `card` when a card was found in it.
 */
export function measure(all, focal) {
  if (all.length === 0) return null;
  // A person's irises are as wide in every frame, so a frame where they
  // come out much wider or narrower against the pupils' gap than in most
  // was found wrongly, and a card sized by them too.
  const usual = median(all.map((f) => f.iris / f.pupils));
  const frames = all.filter(
    (f) => Math.abs(f.iris / f.pupils / usual - 1) < STEADY,
  );
  const withCard = frames.filter((f) => f.card);
  const iris = byIris(frames, focal);
  const card = withCard.length >= 5 ? byCard(withCard, focal) : null;
  const best = card ?? iris;
  const rightShare = median(frames.map((f) => f.rightShare));
  const result = {
    far: best.pd,
    give: card ? Math.max(LEAST_GIVE, REACH * card.sd) : REACH * iris.sd,
    near:
      (best.pd * READING_DISTANCE) / (READING_DISTANCE + GLASSES_RADIUS),
    right: best.pd * rightShare,
    left: best.pd * (1 - rightShare),
    by: card ? "card" : "iris",
    irisPd: iris.pd,
    irisGive: REACH * iris.sd,
    distance: (focal * IRIS.usual) / median(frames.map((f) => f.iris)),
  };
  if (card) {
    const width = irisByCard(withCard, focal, card.behind);
    Object.assign(result, {
      span: card.span,
      irisWidth: width,
      scalesAgree: Math.abs(width - IRIS.usual) <= 2.5 * IRIS.sd,
    });
  }
  return result;
}
