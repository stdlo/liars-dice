// Looks at one frame of video: where the irises and the card are, whether
// the frame is good enough to count, and if not, what the person should
// change.
import { cardSize, CARD, focalOf, IRIS } from "./estimate.js";
import { findIrises } from "./iris.js";
import { followCard, lookForCard } from "./card.js";

// Face Landmarker's points: the middle and rim of each iris, and the bridge
// of the nose between the eyes.
const IRISES = [
  { centre: 468, rim: [469, 470, 471, 472] },
  { centre: 473, rim: [474, 475, 476, 477] },
];
const NOSE_BRIDGE = 168;
// The middles of the upper and lower lid of each eye.
const LIDS = [
  [159, 145],
  [386, 374],
];

const LIMITS = {
  turn: (8 * Math.PI) / 180,
  nod: (20 * Math.PI) / 180,
  blink: 0.45,
  lookAway: 0.55,
  smallIris: 15,
  // Lids nearer each other than this share of the iris's width hide too
  // much of its edge.
  narrowEye: 0.5,
  dark: 55,
  // How far from the middle a face may be, as a share of the picture's
  // half diagonal: a lens bends its edges.
  offCentre: 0.5,
  nearEdge: 0.06,
  // A frame is blurred when the eyes moved more than this share of an iris
  // since the frame before.
  moved: 0.12,
  softEdge: 9,
  blurred: 0.65,
  flatCard: 0.9,
  // The card's size by the irises, over its size by itself.
  cardFits: [0.82, 1.22],
};

/**
 * How far the head is turned to the side and nodded forward, in radians,
 * from Face Landmarker's matrix.
 */
function headTurn(matrix) {
  const forward = { x: matrix[8], y: matrix[9], z: matrix[10] };
  return {
    turn: Math.atan2(forward.x, forward.z),
    nod: -Math.asin(Math.max(-1, Math.min(1, forward.y))),
  };
}

function brightness(image, middle, radius) {
  const { data, width, height } = image;
  let sum = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy += 0.25) {
    for (let dx = -1; dx <= 1; dx += 0.25) {
      const x = Math.round(middle.x + dx * radius);
      const y = Math.round(middle.y + dy * radius);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const i = (y * width + x) * 4;
      sum += 0.3 * data[i] + 0.6 * data[i + 1] + 0.1 * data[i + 2];
      count++;
    }
  }
  return count ? sum / count : 0;
}

/**
 * Carries the card's corners from the frame before to where the eyes are
 * now, since the card moves with the head.
 */
function carry(corners, before, now) {
  const scale =
    Math.hypot(now.left.x - now.right.x, now.left.y - now.right.y) /
    Math.hypot(before.left.x - before.right.x, before.left.y - before.right.y);
  const angle =
    Math.atan2(now.left.y - now.right.y, now.left.x - now.right.x) -
    Math.atan2(before.left.y - before.right.y, before.left.x - before.right.x);
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  const from = {
    x: (before.left.x + before.right.x) / 2,
    y: (before.left.y + before.right.y) / 2,
  };
  const to = { x: (now.left.x + now.right.x) / 2, y: (now.left.y + now.right.y) / 2 };
  return corners.map((p) => ({
    x: to.x + (p.x - from.x) * cos - (p.y - from.y) * sin,
    y: to.y + (p.x - from.x) * sin + (p.y - from.y) * cos,
  }));
}

/**
 * Makes a looker that keeps what it needs from one frame to the next.
 * `look(image, face)` takes an ImageData and Face Landmarker's result for
 * it, and gives `hint` (what to change, or null), `sample` (the frame's
 * numbers when it counts), and `found` (what to draw over the picture).
 */
export function makeLooker() {
  let last = null;

  return function look(image, face) {
    const points = face.faceLandmarks?.[0];
    if (!points) {
      last = null;
      return { hint: "noFace", sample: null, found: null };
    }
    const { width, height } = image;
    const pixel = (i) => ({ x: points[i].x * width, y: points[i].y * height });
    const rough = IRISES.map(({ centre, rim }) => {
      const c = pixel(centre);
      const radius =
        rim.reduce((sum, i) => {
          const p = pixel(i);
          return sum + Math.hypot(p.x - c.x, p.y - c.y);
        }, 0) / rim.length;
      return { ...c, radius };
    }).sort((p, q) => p.x - q.x);
    const gap = Math.hypot(rough[1].x - rough[0].x, rough[1].y - rough[0].y);
    const along = {
      x: (rough[1].x - rough[0].x) / gap,
      y: (rough[1].y - rough[0].y) / gap,
    };
    const [right, left] = findIrises(
      image,
      rough,
      (rough[0].radius + rough[1].radius) / 2,
      along,
    );
    const eyes = { right, left };
    const found = { eyes, card: null };
    const middle = { x: (right.x + left.x) / 2, y: (right.y + left.y) / 2 };
    const iris = right.radius + left.radius;
    const stop = (hint) => {
      last = { eyes, card: null };
      return { hint, sample: null, found };
    };

    if (brightness(image, middle, gap) < LIMITS.dark) return stop("dark");
    if (iris < LIMITS.smallIris) return stop("closer");
    const open = Math.min(
      ...LIDS.map(([upper, lower]) => {
        const [p, q] = [pixel(upper), pixel(lower)];
        return Math.hypot(p.x - q.x, p.y - q.y);
      }),
    );
    if (open < LIMITS.narrowEye * iris) return stop("wide");
    const edge = LIMITS.nearEdge * Math.min(width, height);
    // The whole card has to be in the picture, and enough of the face.
    if (
      middle.x - gap * 1.25 < edge ||
      middle.x + gap * 1.25 > width - edge ||
      middle.y - gap * 1.5 < edge ||
      middle.y + gap * 1.2 > height - edge
    ) {
      return stop("farther");
    }
    const off =
      Math.hypot(middle.x - width / 2, middle.y - gap / 2 - height / 2) /
      (Math.hypot(width, height) / 2);
    if (off > LIMITS.offCentre) return stop("middle");

    const pose = headTurn(face.facialTransformationMatrixes[0].data);
    if (Math.abs(pose.turn) > LIMITS.turn) return stop("turn");
    if (Math.abs(pose.nod) > LIMITS.nod) return stop("level");
    const shapes = Object.fromEntries(
      face.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]),
    );
    if (Math.max(shapes.eyeBlinkLeft, shapes.eyeBlinkRight) > LIMITS.blink) {
      return stop("blink");
    }
    const away = Math.max(
      shapes.eyeLookOutLeft,
      shapes.eyeLookOutRight,
      shapes.eyeLookUpLeft,
      shapes.eyeLookDownLeft,
    );
    if (away > LIMITS.lookAway) return stop("look");

    const pixelsPerMm = iris / IRIS.usual;
    let card = null;
    if (last?.card) {
      const carried = carry(last.card, last.eyes, eyes);
      card = followCard(image, carried, pixelsPerMm, 2.5);
    }
    if (!card) {
      const seen = lookForCard(image, middle, along, pixelsPerMm);
      card = seen && followCard(image, seen.corners, pixelsPerMm, 3.5);
    }
    let size = null;
    let cardHint = "card";
    if (card) {
      size = cardSize(card.corners);
      const fits = size.width / (CARD.width * pixelsPerMm);
      if (fits < LIMITS.cardFits[0] || fits > LIMITS.cardFits[1]) {
        card = null;
      } else {
        found.card = card.corners;
        cardHint = size.flat < LIMITS.flatCard ? "flat" : null;
      }
    }

    const moved = last
      ? Math.max(
          Math.hypot(last.eyes.right.x - right.x, last.eyes.right.y - right.y),
          Math.hypot(last.eyes.left.x - left.x, last.eyes.left.y - left.y),
        )
      : Infinity;
    const still = moved < LIMITS.moved * iris;
    const sharp =
      Math.min(right.edge, left.edge) > LIMITS.softEdge &&
      Math.min(right.sharp, left.sharp) > LIMITS.blurred;
    last = { eyes, card: card?.corners ?? null };
    if (!sharp) return { hint: "blur", sample: null, found };
    if (!still) return { hint: cardHint ?? "still", sample: null, found };

    const nose = pixel(NOSE_BRIDGE);
    const rightShare =
      ((nose.x - right.x) * along.x + (nose.y - right.y) * along.y) /
      Math.hypot(left.x - right.x, left.y - right.y);
    // A turned head shows the gap between the pupils shorter than it is.
    const pupils =
      Math.hypot(left.x - right.x, left.y - right.y) /
      Math.cos(pose.turn);
    const sample = { pupils, iris, rightShare };
    if (card && cardHint === null) {
      const centre = {
        x: (card.corners[0].x + card.corners[2].x) / 2,
        y: (card.corners[0].y + card.corners[2].y) / 2,
      };
      const up =
        (middle.x - centre.x) * -along.y + (middle.y - centre.y) * along.x;
      Object.assign(sample, {
        card: size.width,
        cardUp: (up * CARD.width) / size.width,
        // The nod against the way the camera points, not against the line from
        // the lens to the face: a face high or low in the picture differs.
        nod:
          pose.nod +
          Math.atan((height / 2 - middle.y) / focalOf(width, height)),
      });
    }
    return { hint: cardHint, sample, found };
  };
}
