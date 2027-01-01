// The page: opens the camera, feeds each frame to the finder, says what to
// change, and shows the number as it firms up.
import {
  focalOf,
  IRIS,
  measure,
  median,
  toHalf,
  upToHalf,
} from "./lib/estimate.js";
import { makeLooker } from "./lib/frame.js";
import { makePaperLooker } from "./lib/paper.js";

const $ = (id) => document.getElementById(id);

// What the phone fetches, in bytes, so that progress can be shown.
const MODEL = { path: "mediapipe/face_landmarker.task", bytes: 3_758_596 };
const WASM = {
  simd: { name: "vision_wasm_internal", bytes: 9_574_032 },
  plain: { name: "vision_wasm_nosimd_internal", bytes: 9_448_638 },
};

const HINTS = {
  noFace: "Show your whole face",
  dark: "More light on your face",
  closer: "A little closer",
  farther: "A little farther",
  middle: "Move to the middle of the picture",
  turn: "Turn to face the camera",
  level: "Hold the camera level with your eyes",
  look: "Look into the lens",
  wide: "Open your eyes wide",
  blur: "Hold still",
  still: "Hold still",
  card: "Hold a card flat on your forehead",
  flat: "Tilt the card up to face the camera",
  paperCard: "Show the whole card, long side level",
  paperFlat: "Hold the camera straight above the card",
  paperDots: "Show both dots, below the card",
};

// A number may be taken once there are this many good frames. The card is
// trusted once it was seen in this many, and the person has done enough
// once the far frames are this many times farther than the near ones.
const FIRST_FRAMES = 8;
const CARD_FRAMES = 12;
const FAR_ENOUGH = 1.7;
const ENOUGH_FRAMES = 60;
const PAPER_TAKES = 3;
const PAPER_FRAMES = 8;

// The words on the screen are what most frames of the last second asked for,
// and each stays this long at least, in milliseconds: one frame's trouble is
// gone before it can be read.
const WORDS_FROM = 1000;
const WORDS_STAY = 1800;

let finder = null;
let stream = null;
let mode = "face";
let running = false;
const readings = [];

function show(id, visible) {
  $(id).hidden = !visible;
}

function trouble(words) {
  $("trouble").textContent = words;
  show("trouble", Boolean(words));
}

async function fetchBytes(path, onBytes) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  const parts = [];
  const body = response.body.getReader();
  for (;;) {
    const { done, value } = await body.read();
    if (done) break;
    parts.push(value);
    onBytes(value.length);
  }
  return new Blob(parts, { type: response.headers.get("content-type") ?? "" });
}

/** Fetches the eye finder and starts it, showing how far along it is. */
async function loadFinder() {
  const vision = await import("./mediapipe/vision_bundle.js");
  const simd = await vision.FilesetResolver.isSimdSupported();
  const wasm = simd ? WASM.simd : WASM.plain;
  const total = MODEL.bytes + wasm.bytes;
  let got = 0;
  const onBytes = (count) => {
    got += count;
    const mb = (bytes) => (bytes / 1e6).toFixed(1);
    $("loading-words").textContent =
      `Getting the eye finder: ${mb(Math.min(got, total))} of ${mb(total)} MB`;
    $("loading-meter").style.width = `${Math.min(100, (100 * got) / total)}%`;
  };
  const binaryPath = `mediapipe/wasm/${wasm.name}.wasm`;
  const [model, binary] = await Promise.all([
    fetchBytes(MODEL.path, onBytes),
    fetchBytes(binaryPath, onBytes),
  ]);
  $("loading-words").textContent = "Starting the eye finder";
  const options = {
    baseOptions: {
      modelAssetBuffer: new Uint8Array(await model.arrayBuffer()),
      delegate: "CPU",
    },
    runningMode: "VIDEO",
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  };
  const loaderPath = `mediapipe/wasm/${wasm.name}.js`;
  const fetched = URL.createObjectURL(
    new Blob([binary], { type: "application/wasm" }),
  );
  try {
    return await vision.FaceLandmarker.createFromOptions(
      { wasmLoaderPath: loaderPath, wasmBinaryPath: fetched },
      options,
    );
  } catch {
    // Where a page may not read its own fetched bytes back by address, the
    // finder fetches the file itself.
    return await vision.FaceLandmarker.createFromOptions(
      { wasmLoaderPath: loaderPath, wasmBinaryPath: binaryPath },
      options,
    );
  } finally {
    URL.revokeObjectURL(fetched);
  }
}

async function openCamera() {
  trouble("");
  $("open-camera").disabled = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: mode === "face" ? "user" : "environment",
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    });
  } catch (error) {
    $("open-camera").disabled = false;
    trouble(
      error.name === "NotAllowedError"
        ? "The camera is blocked. Allow it for this page in the browser’s settings, then press the button again."
        : "No camera could be opened. Is another app using it?",
    );
    return;
  }
  if (mode === "face" && !finder) {
    show("loading", true);
    try {
      finder = await loadFinder();
    } catch {
      stopCamera();
      show("loading", false);
      $("open-camera").disabled = false;
      trouble(
        "The eye finder could not load. Check the connection and press the button again. If it keeps failing, this browser may be too old for it.",
      );
      return;
    }
    show("loading", false);
  }
  $("open-camera").disabled = false;
  const video = $("video");
  video.srcObject = stream;
  video.classList.toggle("mirror", mode === "face");
  $("overlay").classList.toggle("mirror", mode === "face");
  await video.play();
  $("live").showModal();
  running = true;
  (mode === "face" ? watchFace : watchPaper)();
}

function stopCamera() {
  running = false;
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
  if ($("live").open) $("live").close();
}

/** Calls `onFrame` with each new frame of the video until it returns false. */
function eachFrame(onFrame) {
  const video = $("video");
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  const wait = (step) =>
    video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback(step)
      : requestAnimationFrame(step);
  const step = () => {
    if (!running) return;
    if (video.videoWidth) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      pen.drawImage(video, 0, 0);
      const image = pen.getImageData(0, 0, canvas.width, canvas.height);
      if (onFrame(image) === false) return;
    }
    wait(step);
  };
  wait(step);
}

function draw(canvas, image, found, withPicture) {
  canvas.width = image.width;
  canvas.height = image.height;
  const pen = canvas.getContext("2d");
  if (withPicture) pen.putImageData(image, 0, 0);
  if (!found) return;
  pen.strokeStyle = "#ffd02e";
  pen.lineWidth = Math.max(2, image.width / 400);
  const ring = (p, radius) => {
    pen.beginPath();
    pen.arc(p.x, p.y, radius, 0, 2 * Math.PI);
    pen.stroke();
  };
  if (found.eyes) {
    ring(found.eyes.right, found.eyes.right.radius);
    ring(found.eyes.left, found.eyes.left.radius);
  }
  for (const dot of found.dots ?? []) ring(dot, image.width / 80);
  if (found.card) {
    pen.beginPath();
    for (const corner of found.card) pen.lineTo(corner.x, corner.y);
    pen.closePath();
    pen.stroke();
  }
}

/** Says what to do, and changes it only once it is worth reading. */
function makeSayer() {
  let recent = [];
  let said = "";
  let since = 0;
  return (words) => {
    const now = performance.now();
    recent = recent.filter((asked) => now - asked.at < WORDS_FROM);
    if (words) recent.push({ words, at: now });
    const counts = new Map();
    for (const asked of recent) {
      counts.set(asked.words, (counts.get(asked.words) ?? 0) + 1);
    }
    const [most] = [...counts].sort((p, q) => q[1] - p[1])[0] ?? [said];
    if (most === said || (said && now - since < WORDS_STAY)) return;
    said = most;
    since = now;
    $("live-hint").textContent = said;
  };
}

const half = (mm) => toHalf(mm).toFixed(1);
const give = (mm) => upToHalf(mm).toFixed(1);

function watchFace() {
  const look = makeLooker();
  const say = makeSayer();
  const frames = [];
  let kept = null;
  let away = true;
  let result = null;
  $("live-now").textContent = "";
  $("live-hint").textContent = "";
  $("live-meter").style.width = "0";
  show("live-done", false);
  $("live-done").onclick = () => finishFace(result, kept);

  eachFrame((image) => {
    const face = finder.detectForVideo(image, performance.now());
    const { hint, sample, found } = look(image, face);
    draw($("overlay"), image, found, false);
    if (hint === "closer") away = false;
    if (hint === "farther") away = true;
    if (sample) {
      frames.push(sample);
      if (sample.card) kept = { image, found };
      result = measure(frames, focalOf(image.width, image.height));
    }
    const carded = frames.filter((frame) => frame.card).length;
    let words = HINTS[hint];
    let done = 0;
    show("live-done", frames.length >= FIRST_FRAMES);
    if (result?.by === "card" && carded >= CARD_FRAMES) {
      done = Math.min(1, Math.log(result.span) / Math.log(FAR_ENOUGH));
      if (!hint) {
        words = away
          ? "Good. Now move the camera slowly away, as far as your arm reaches"
          : "Good. Now move the camera slowly nearer";
      }
      if (done >= 1 && carded >= ENOUGH_FRAMES) {
        finishFace(result, kept);
        return false;
      }
    } else if (!hint) {
      words = "Hold still";
    }
    say(words);
    $("live-meter").style.width = `${100 * done}%`;
    if (result && frames.length >= FIRST_FRAMES) {
      $("live-now").textContent =
        result.by === "card"
          ? `By the card: ${half(result.far)} mm, give or take ${give(result.give)}`
          : `First number, by your eyes alone: ${half(result.far)} mm, give or take ${give(result.give)}`;
    }
    return true;
  });
}

function scale(result) {
  const from = Math.floor((result.far - 9) / 2) * 2;
  const x = (mm) => 20 + ((mm - from) / 18) * 520;
  let marks = "";
  for (let mm = from; mm <= from + 18; mm += 2) {
    marks += `<path d="M${x(mm)} 30v10" stroke="#f1fbf7"/><text x="${x(mm)}" y="58" text-anchor="middle">${mm}</text>`;
  }
  const low = x(result.far - result.give);
  const high = x(result.far + result.give);
  $("scale").setAttribute(
    "aria-label",
    `A ruler from ${from} to ${from + 18} mm with the range marked.`,
  );
  $("scale").innerHTML =
    `<path d="M20 35h520" stroke="#f1fbf7"/>${marks}` +
    `<rect x="${low}" y="8" width="${high - low}" height="18" rx="4" fill="#ffd02e"/>` +
    `<path d="M${x(result.far)} 4v26" stroke="#10201b" stroke-width="3"/>`;
}

function finishFace(result, kept) {
  stopCamera();
  if (!result) return;
  $("far").textContent = half(result.far);
  $("give").textContent = give(result.give);
  const low = half(toHalf(result.far) - upToHalf(result.give));
  const high = half(toHalf(result.far) + upToHalf(result.give));
  $("range").textContent =
    result.by === "card"
      ? `Between ${low} and ${high} mm. A prescription that is not between them is unlikely, if the card lay flat on the forehead with its short ends clear. “Check what it found” shows whether the box is on the card’s own edges.`
      : `Between ${low} and ${high} mm, by your eyes alone. Hold up a card for a closer number.`;
  scale(result);
  $("right").textContent = half(result.right);
  $("left").textContent = half(result.left);
  $("near").textContent = half(result.near);
  const checks = [];
  if (result.by === "card") {
    checks.push(
      `<li><b>${half(result.far)} mm</b><span>By the card, 85.6 mm wide, seen from ${result.span.toFixed(1)} times as far at the end as at the start.</span></li>`,
    );
  }
  checks.push(
    `<li><b>${half(result.irisPd)} mm</b><span>By your irises alone, taken as ${IRIS.usual} mm wide like most people’s. Give or take ${give(result.irisGive)}.</span></li>`,
  );
  if (result.by === "card") {
    checks.push(
      `<li class="${result.scalesAgree ? "" : "off"}"><b>${result.irisWidth.toFixed(1)} mm</b><span>Your iris, measured by the card. Nearly everyone’s is between 10.7 and 12.6.</span></li>`,
    );
  }
  $("checks").innerHTML = checks.join("");
  $("disagree").textContent =
    result.by === "card" && !result.scalesAgree
      ? "The card and your eyes disagree. Is it a bank card, flat on your forehead, with its whole outline in view? Measure again."
      : "";
  show("disagree", result.by === "card" && !result.scalesAgree);
  show("show-seen", Boolean(kept));
  $("show-seen").onclick = () => {
    draw($("seen-canvas"), kept.image, kept.found, true);
    $("seen-dialog").showModal();
  };
  if (result.by === "card") readings.push(result);
  showReadings();
  show("face-result", true);
  $("face-result").focus();
}

function showReadings() {
  show("history", readings.length > 1);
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

function watchPaper() {
  const look = makePaperLooker();
  const say = makeSayer();
  const takes = [];
  let gaps = [];
  let lastCard = null;
  let waitForMove = false;
  $("live-now").textContent = "";
  $("live-hint").textContent = "";
  show("live-done", false);

  eachFrame((image) => {
    const { hint, sample, found } = look(image);
    draw($("overlay"), image, found, false);
    let words = HINTS[hint] ?? "Hold still";
    if (sample && waitForMove) {
      if (Math.abs(sample.card / lastCard - 1) > 0.06) waitForMove = false;
      else words = "Good. Now move the camera a little nearer or farther";
    } else if (sample) {
      gaps.push(sample.gap);
      if (gaps.length >= PAPER_FRAMES) {
        takes.push(median(gaps));
        gaps = [];
        lastCard = sample.card;
        waitForMove = true;
      }
    }
    say(words);
    $("live-meter").style.width =
      `${(100 * (takes.length + gaps.length / PAPER_FRAMES)) / PAPER_TAKES}%`;
    $("live-now").textContent = takes
      .map((take) => `${take.toFixed(1)} mm`)
      .join(", ");
    if (takes.length < PAPER_TAKES) return true;
    finishPaper(takes);
    return false;
  });
}

function finishPaper(takes) {
  stopCamera();
  const spread = Math.max(...takes) - Math.min(...takes);
  $("paper-measured").textContent = median(takes).toFixed(1);
  $("paper-words").textContent =
    spread <= 0.5
      ? "Three measurements agree. Your ruler should say the same, to about half a millimetre. This proves the card as a ruler and the measuring in the picture, not the finding of eyes."
      : `The three measurements differ by ${spread.toFixed(1)} mm, which is too much. Lay the sheet flat, give it more light, and check again.`;
  $("paper-takes").innerHTML = takes
    .map((take, i) => `<li><b>${take.toFixed(1)} mm</b><span>Take ${i + 1}</span></li>`)
    .join("");
  show("paper-result", true);
  $("paper-result").focus();
}

function setMode(next) {
  mode = next;
  for (const button of document.querySelectorAll("[data-mode]")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  show("setup-face", mode === "face");
  show("setup-paper", mode === "paper");
  show("face-result", false);
  show("paper-result", false);
  show("history", mode === "face" && readings.length > 1);
}

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => setMode(button.dataset.mode));
}
for (const button of document.querySelectorAll("[data-restart]")) {
  button.addEventListener("click", openCamera);
}
$("open-camera").addEventListener("click", openCamera);
$("live-stop").addEventListener("click", stopCamera);
$("live").addEventListener("cancel", stopCamera);
$("seen-close").addEventListener("click", () => $("seen-dialog").close());
