// The page: opens the camera, asks for one thing at a time in large words,
// a picture, and a voice, and shows the number when it is done.
import { focalOf, measure } from "./lib/estimate.js";
import { makeLooker } from "./lib/frame.js";
import { DIM, isLightsDoing, makeGuide } from "./lib/guide.js";
import { makeVoice } from "./lib/sound.js";
import {
  closeStream,
  draw,
  eachFrame,
  loadFinder,
  openStream,
} from "./camera.js";
import { makePaperCheck, showPaperResult } from "./papercheck.js";
import { showReadings, showResult } from "./result.js";

const $ = (id) => document.getElementById(id);

// What is asked for: a few large words, a picture, and a spoken line.
const CUES = {
  card: {
    words: "Card on your forehead",
    picture: "card",
    say: "Hold the card on your forehead.",
  },
  farther: {
    words: "Slowly farther away",
    picture: "farther",
    say: "Good. Now slowly farther away.",
  },
  nearer: {
    words: "Slowly nearer",
    picture: "nearer",
    say: "Now slowly nearer.",
  },
  corners: {
    words: "Show the card’s four corners",
    picture: "corners",
    say: "Keep your fingers off the card’s corners.",
  },
  flat: {
    words: "Card flat, facing the camera",
    picture: "card",
    say: "Hold the card flat, facing the camera.",
  },
  dark: {
    words: "More light on your face",
    picture: "light",
    say: "It is the light. Face a window or a lamp.",
  },
  steady: { words: "Slower", picture: "steady", say: "Slower." },
  noFace: {
    words: "Show your whole face",
    picture: "face",
    say: "Show your whole face.",
  },
  tooFar: {
    words: "A little nearer",
    picture: "nearer",
    say: "A little nearer.",
  },
  tooNear: {
    words: "A little farther",
    picture: "farther",
    say: "A little farther.",
  },
  middle: {
    words: "Face in the middle",
    picture: "face",
    say: "Keep your face in the middle.",
  },
  turn: {
    words: "Face the camera",
    picture: "face",
    say: "Turn your head to face the camera.",
  },
  level: {
    words: "Camera at eye height",
    picture: "face",
    say: "Hold the camera level with your eyes.",
  },
  look: {
    words: "Look this way",
    picture: "eyes",
    say: "Look at the camera.",
  },
  wide: {
    words: "Open your eyes wide",
    picture: "eyes",
    say: "Open your eyes wide.",
  },
  done: { words: "Done", picture: "done", say: "Done." },
};

const FOUND = { counted: "#5dffa0", seen: "#ffd02e" };

let finder = null;
let stream = null;
let voice = null;
let mode = "face";
let running = false;

function show(id, visible) {
  $(id).hidden = !visible;
}

function trouble(words) {
  $("trouble").textContent = words;
  show("trouble", Boolean(words));
}

function showCue(words, picture) {
  if ($("live-hint").textContent !== words) $("live-hint").textContent = words;
  $("live-picture").setAttribute("href", `#picture-${picture}`);
}

function stopCamera() {
  running = false;
  closeStream(stream);
  stream = null;
  if ($("live").open) $("live").close();
}

async function start() {
  trouble("");
  // A browser lets a page start making sound only inside a tap.
  voice ??= makeVoice();
  voice.mute(!$("sound").checked);
  $("open-camera").disabled = true;
  try {
    stream = await openStream(mode === "face" ? "user" : "environment");
  } catch (error) {
    $("open-camera").disabled = false;
    trouble(
      error.name === "NotAllowedError"
        ? "The camera is blocked. Allow it for this page in the browser’s settings, then press the button again."
        : "No camera could be opened. Is another app using it?",
    );
    return;
  }
  const video = $("video");
  video.srcObject = stream;
  video.classList.toggle("mirror", mode === "face");
  $("overlay").classList.toggle("mirror", mode === "face");
  $("live-now").textContent = "";
  $("live-meter").style.width = "0";
  show("live-done", false);
  showCue("Getting ready", "face");
  await video.play();
  $("live").showModal();
  running = true;
  if (mode === "face" && !finder) {
    try {
      finder = await loadFinder((got, total) => {
        showCue(
          `Getting the eye finder: ${got.toFixed(1)} of ${total.toFixed(1)} MB`,
          "face",
        );
        $("live-meter").style.width = `${(100 * got) / total}%`;
      });
    } catch {
      stopCamera();
      $("open-camera").disabled = false;
      trouble(
        "The eye finder could not load. Check the connection and press the button again. If it keeps failing, this browser may be too old for it.",
      );
      return;
    }
  }
  $("open-camera").disabled = false;
  if (running) (mode === "face" ? watchFace : watchPaper)();
}

function watchFace() {
  const look = makeLooker();
  const guide = makeGuide();
  const frames = [];
  // How many frames the light spoiled, for the result's words on it.
  const light = { frames: 0, dim: 0, counted: [] };
  let kept = null;
  let result = null;
  let shown = null;
  $("live-meter").style.width = "0";
  const finish = () => {
    stopCamera();
    light.dimThroughout =
      light.counted.length > 0 &&
      light.counted.toSorted((a, b) => a - b)[light.counted.length >> 1] < DIM;
    showResult(result, kept, light);
  };
  $("live-done").onclick = finish;

  eachFrame(
    $("video"),
    () => running,
    (image, now) => {
      const seen = look(image, finder.detectForVideo(image, now), now);
      if (seen.sample) {
        frames.push(seen.sample);
        light.counted.push(seen.light);
        if (seen.sample.card) kept = { image, found: seen.found };
        result = measure(frames, focalOf(image.width, image.height));
      }
      const step = guide(seen, now, result);
      light.frames++;
      if (isLightsDoing(seen.hint, seen.light)) light.dim++;
      draw(
        $("overlay"),
        image,
        seen.found,
        seen.sample?.card ? FOUND.counted : FOUND.seen,
        false,
      );
      if (step.cue !== shown) {
        shown = step.cue;
        showCue(CUES[shown].words, CUES[shown].picture);
        voice.say(CUES[shown].say);
      }
      if (step.news === "card") voice.tone("card");
      else if (step.news === "step") voice.tone("step");
      $("live-meter").style.width = `${100 * step.progress}%`;
      show("live-done", step.mayStop);
      if (step.stage !== "done") return true;
      voice.tone("done");
      finish();
      return false;
    },
  );
}

function watchPaper() {
  const check = makePaperCheck();
  eachFrame(
    $("video"),
    () => running,
    (image, now) => {
      const step = check(image, now);
      draw($("overlay"), image, step.found, FOUND.seen, false);
      showCue(step.words, "paper");
      $("live-meter").style.width = `${100 * step.progress}%`;
      $("live-now").textContent = step.soFar;
      if (!step.takes) return true;
      voice.tone("done");
      stopCamera();
      showPaperResult(step.takes);
      return false;
    },
  );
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
  showReadings(mode === "face");
}

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => setMode(button.dataset.mode));
}
for (const button of document.querySelectorAll("[data-restart]")) {
  button.addEventListener("click", start);
}
$("open-camera").addEventListener("click", start);
$("sound").addEventListener("change", () => voice?.mute(!$("sound").checked));
$("live-stop").addEventListener("click", stopCamera);
$("live").addEventListener("cancel", stopCamera);
$("seen-close").addEventListener("click", () => $("seen-dialog").close());
