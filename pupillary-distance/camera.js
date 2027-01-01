// The camera and the eye finder: opens them, and hands each frame of the
// video to whoever watches.

// What the phone fetches, in bytes, so that progress can be shown.
const MODEL = { path: "mediapipe/face_landmarker.task", bytes: 3_758_596 };
const WASM = {
  simd: { name: "vision_wasm_internal", bytes: 9_574_032 },
  plain: { name: "vision_wasm_nosimd_internal", bytes: 9_448_638 },
};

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

/**
 * Fetches the eye finder and starts it. `onProgress` is called with the
 * megabytes fetched so far and in all.
 */
export async function loadFinder(onProgress) {
  const vision = await import("./mediapipe/vision_bundle.js");
  const simd = await vision.FilesetResolver.isSimdSupported();
  const wasm = simd ? WASM.simd : WASM.plain;
  const total = MODEL.bytes + wasm.bytes;
  let got = 0;
  const onBytes = (count) => {
    got += count;
    onProgress(Math.min(got, total) / 1e6, total / 1e6);
  };
  const binaryPath = `mediapipe/wasm/${wasm.name}.wasm`;
  const [model, binary] = await Promise.all([
    fetchBytes(MODEL.path, onBytes),
    fetchBytes(binaryPath, onBytes),
  ]);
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

/** Opens the camera that faces the person, or the one that faces away. */
export const openStream = (facing) =>
  navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: facing,
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
  });

export function closeStream(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

/**
 * Calls `onFrame` with each new frame of the video as an ImageData, and the
 * time in milliseconds, until it returns false or `running()` does.
 */
export function eachFrame(video, running, onFrame) {
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  const wait = (step) =>
    video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback(step)
      : requestAnimationFrame(step);
  const step = () => {
    if (!running()) return;
    if (video.videoWidth) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      pen.drawImage(video, 0, 0);
      const image = pen.getImageData(0, 0, canvas.width, canvas.height);
      if (onFrame(image, performance.now()) === false) return;
    }
    wait(step);
  };
  wait(step);
}

/**
 * Draws what was found over a picture: rings on the irises, rings on the
 * paper check's dots, and a box on the card, in `colour`.
 */
export function draw(canvas, image, found, colour, withPicture) {
  canvas.width = image.width;
  canvas.height = image.height;
  const pen = canvas.getContext("2d");
  if (withPicture) pen.putImageData(image, 0, 0);
  if (!found) return;
  pen.strokeStyle = colour;
  pen.lineWidth = Math.max(2, image.width / 300);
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
