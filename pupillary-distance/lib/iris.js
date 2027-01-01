// Finds the edges of the irises to a fraction of a pixel, starting from
// rough middles and a rough radius. Only the sides of an iris are used: the
// lids cover its top and bottom.

/** Reads a picture between its pixels. `image` is an ImageData. */
export function reader(image) {
  const { data, width, height } = image;
  /** Red and green together: every iris is dark in them, a blue one too. */
  const tone = (i) => (2 * data[i] + data[i + 1]) / 3;
  const at = (x, y, channel) => {
    const cx = Math.min(Math.max(x, 0), width - 1.001);
    const cy = Math.min(Math.max(y, 0), height - 1.001);
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const fx = cx - x0;
    const fy = cy - y0;
    const i = (y0 * width + x0) * 4;
    const j = i + width * 4;
    const value = channel === undefined ? tone : (k) => data[k + channel];
    return (
      (value(i) * (1 - fx) + value(i + 4) * fx) * (1 - fy) +
      (value(j) * (1 - fx) + value(j + 4) * fx) * fy
    );
  };
  return at;
}

const ARC_HALF = (30 * Math.PI) / 180;
const ARC_POINTS = 11;
// A glint or a lash spoils a few points of the rim, so the brightest and
// the darkest steps across it are left out.
const LEFT_OUT = 3;
// The rough radius may be off by this much, in tenths of itself. No wider:
// the edge of the pupil is as sharp as the edge of the iris, and must stay
// out of reach.
const RADII = [-2, -1, 0, 1, 2, 3];
const MOVES = 2;
const SHARP_ENOUGH = 0.7;

/**
 * Fits a ring to the edge of each of a person's two irises. Both rings get
 * one radius, since a person's irises are the same size: an eye whose edge
 * is half hidden or faint is then sized by the other. `starts` are two rough
 * middles, `radius` their rough radius, and `along` the direction from one
 * eye to the other as a unit vector. Gives for each eye its middle, the
 * radius, `edge`, the usual step in brightness across the rim, `sharp`,
 * from 0 for a blurred rim to 1, and `white`, how bright the white of the
 * eye is beside the iris, from 0 to 255.
 */
export function findIrises(image, starts, radius, along) {
  const at = reader(image);
  const roll = Math.atan2(along.y, along.x);
  const rays = [];
  for (const side of [0, Math.PI]) {
    for (let i = 0; i < ARC_POINTS; i++) {
      const angle = roll + side + ARC_HALF * ((2 * i) / (ARC_POINTS - 1) - 1);
      rays.push({ x: Math.cos(angle), y: Math.sin(angle) });
    }
  }
  const reach = Math.max(1, radius * 0.1);
  const steps = new Float32Array(rays.length);
  const edge = (x, y, r, width = reach) => {
    rays.forEach((ray, i) => {
      const outer = at(x + ray.x * (r + width), y + ray.y * (r + width));
      const inner = at(x + ray.x * (r - width), y + ray.y * (r - width));
      steps[i] = outer - inner;
    });
    steps.sort();
    let sum = 0;
    for (let i = LEFT_OUT; i < steps.length - LEFT_OUT; i++) sum += steps[i];
    return sum / (steps.length - 2 * LEFT_OUT);
  };

  let step = Math.max(0.5, radius / 10);
  /** The best middle near `centre` for a ring of radius `r`. */
  const bestMiddle = (centre, moves, r) => {
    let best = { x: centre.x, y: centre.y, edge: -Infinity };
    for (let dy = -moves; dy <= moves; dy++) {
      for (let dx = -moves; dx <= moves; dx++) {
        const x = centre.x + dx * step;
        const y = centre.y + dy * step;
        const found = edge(x, y, r);
        if (found > best.edge) best = { x, y, edge: found };
      }
    }
    return best;
  };
  const bothAt = (centres, moves, r) => {
    const eyes = centres.map((centre) => bestMiddle(centre, moves, r));
    return { eyes, r, edge: eyes[0].edge + eyes[1].edge };
  };
  // In a pale eye the pupil's edge can be the sharper one, so of the radii
  // with a sharp edge the widest is the iris. With no edge at all the steps
  // are negative, and the least bad is kept.
  const rings = RADII.map((dr) => bothAt(starts, MOVES, radius + dr * step));
  const sharpest = Math.max(...rings.map((ring) => ring.edge));
  const enough = Math.min(SHARP_ENOUGH * sharpest, sharpest);
  let best = rings.findLast((ring) => ring.edge >= enough);
  while (step > 0.12) {
    step /= 2;
    const around = [-1, 0, 1].map((dr) =>
      bothAt(best.eyes, 1, best.r + dr * step),
    );
    best = around.reduce((p, q) => (q.edge > p.edge ? q : p));
  }
  // A sharp rim has nearly its whole step within `reach`; a blurred one
  // spreads it wider.
  return best.eyes.map((eye) => {
    const whole = edge(eye.x, eye.y, best.r, 3 * reach);
    const beside = rays
      .map((ray) =>
        at(
          eye.x + ray.x * (best.r + 3 * reach),
          eye.y + ray.y * (best.r + 3 * reach),
        ),
      )
      .sort((p, q) => p - q);
    return {
      x: eye.x,
      y: eye.y,
      radius: best.r,
      edge: eye.edge,
      sharp: whole > 0 ? eye.edge / whole : 0,
      white: beside[beside.length >> 1],
    };
  });
}
