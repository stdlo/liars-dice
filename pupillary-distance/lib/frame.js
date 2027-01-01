// Looks at one frame of video: where the irises and the card are, whether
// the frame is good enough to count, and if not, what the person should
// change.
import { cardSize, CARD, focalOf, IRIS } from "./estimate.js";
import { findIrises } from "./iris.js";
import { followCard, lookForCard, ROLLS } from "./card.js";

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
  // The whites of the eyes, from 0 to 255. Drawn faces read as well down to
  // 47 as in good light, with fewer frames.
  dark: 45,
  // A whole picture darker than this shows no face because it is dark.
  darkPicture: 40,
  // How far from the middle a face may be, as a share of the picture's
  // half diagonal: a lens bends its edges.
  offCentre: 0.5,
  nearEdge: 0.06,
  // A frame is smeared when the eyes move faster than this many iris widths
  // a second.
  speed: 3.6,
  softEdge: 9,
  blurred: 0.65,
  flatCard: 0.9,
  // A card never looks taller for its width than it is, but for what the
  // camera's nearness adds. One that does has an end hidden, or is turned.
  narrowCard: 1.04,
  // The card's size by the irises, over its size by itself.
  cardFits: [0.82, 1.22],
};

// Face Landmarker's turn of a head that is off to one side of the picture
// lies between the turn against the camera and the turn against the line
// from the lens to the face. On drawn heads, adding this share of the angle
// the face is off by gave the turn against that line, to within a quarter of
// the angle, for cameras that see 63 to 90 degrees.
const ASIDE_SHARE = 0.35;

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

/** How bright the whole picture is, 0 to 255, from a thin sample of it. */
function pictureLight(image) {
  const { data } = image;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4 * 997) {
    sum += 0.3 * data[i] + 0.6 * data[i + 1] + 0.1 * data[i + 2];
    count++;
  }
  return sum / count;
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
  const to = {
    x: (now.left.x + now.right.x) / 2,
    y: (now.left.y + now.right.y) / 2,
  };
  return corners.map((p) => ({
    x: to.x + (p.x - from.x) * cos - (p.y - from.y) * sin,
    y: to.y + (p.x - from.x) * sin + (p.y - from.y) * cos,
  }));
}

/**
 * Makes a looker that keeps what it needs from one frame to the next.
 * `look(image, face, now)` takes an ImageData, Face Landmarker's result for
 * it, and the time in milliseconds, and gives `hint` (what to change, or
 * null), `sample` (the frame's numbers when it counts), `found` (what to
 * draw over the picture), and `light` (how bright the whites of the eyes
 * are, 0 to 255: skin differs between people, and they do not).
 */
export function makeLooker() {
  let last = null;
  // Looking for a card at every roll takes long, and a frame that waits is
  // a frame not seen: each frame without a card tries the next roll.
  let looks = 0;

  return function look(image, face, now) {
    const points = face.faceLandmarks?.[0];
    if (!points) {
      last = null;
      const hint = pictureLight(image) < LIMITS.darkPicture ? "dark" : "noFace";
      return { hint, sample: null, found: null, light: null };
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
    const light = (right.white + left.white) / 2;
    const stop = (hint) => {
      last = { eyes, card: null, sidesOwn: false, at: now };
      return { hint, sample: null, found, light };
    };

    if (light < LIMITS.dark) return stop("dark");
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
    // Only a look to the side counts: it moves both pupils one way, and so
    // the two sides. A look down at the screen does not move them apart.
    const away = Math.max(shapes.eyeLookOutLeft, shapes.eyeLookOutRight);
    if (away > LIMITS.lookAway) return stop("look");

    const pixelsPerMm = iris / IRIS.usual;
    let card = null;
    if (last?.card) {
      const carried = carry(last.card, last.eyes, eyes);
      card = followCard(image, carried, pixelsPerMm, 2.5);
    }
    if (!card) {
      const roll = ROLLS[looks++ % ROLLS.length];
      const seen = lookForCard(image, middle, along, pixelsPerMm, [roll]);
      card = seen && followCard(image, seen.corners, pixelsPerMm, 3.5);
    }
    let size = null;
    let cardHint = "card";
    let sidesOwn = false;
    if (card) {
      size = cardSize(card.corners);
      const fits = size.width / (CARD.width * pixelsPerMm);
      if (fits < LIMITS.cardFits[0] || fits > LIMITS.cardFits[1]) {
        card = null;
      } else {
        found.card = card.corners;
        // Each of the card's four sides has to end in a corner of the card's
        // own: a side that ends under a finger or at a stripe is not known
        // to be the card's. And in two frames running: a card's print can
        // look like a corner in one frame, and seldom does in the next.
        const [topLeft, topRight, bottomRight, bottomLeft] = card.own;
        sidesOwn =
          (topLeft || topRight) &&
          (bottomLeft || bottomRight) &&
          (topLeft || bottomLeft) &&
          (topRight || bottomRight);
        const shaped =
          size.flat >= LIMITS.flatCard && size.upright <= LIMITS.narrowCard;
        if (!sidesOwn || !last?.sidesOwn) cardHint = "corners";
        else cardHint = shaped ? null : "flat";
      }
    }

    const moved = last
      ? Math.max(
          Math.hypot(last.eyes.right.x - right.x, last.eyes.right.y - right.y),
          Math.hypot(last.eyes.left.x - left.x, last.eyes.left.y - left.y),
        )
      : 0;
    const still =
      last !== null && moved < (LIMITS.speed * iris * (now - last.at)) / 1000;
    const sharp =
      Math.min(right.edge, left.edge) > LIMITS.softEdge &&
      Math.min(right.sharp, left.sharp) > LIMITS.blurred;
    last = { eyes, card: card?.corners ?? null, sidesOwn, at: now };
    if (!sharp) return { hint: "blur", sample: null, found, light };
    if (!still)
      return { hint: cardHint ?? "still", sample: null, found, light };

    const nose = pixel(NOSE_BRIDGE);
    const rightShare =
      ((nose.x - right.x) * along.x + (nose.y - right.y) * along.y) /
      Math.hypot(left.x - right.x, left.y - right.y);
    const aside = Math.atan((middle.x - width / 2) / focalOf(width, height));
    // The head's turn from the line to the lens.
    const turn = pose.turn + ASIDE_SHARE * aside;
    // A turned head shows the gap between the pupils shorter than it is.
    const pupils =
      Math.hypot(left.x - right.x, left.y - right.y) / Math.cos(turn);
    const sample = { pupils, iris, rightShare, turn, aside };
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
    return { hint: cardHint, sample, found, light };
  };
}
