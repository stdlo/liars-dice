// Sounds and spoken words, made on the device: tones by the browser's own
// sound maker, and speech only by a voice that the browser says works
// without the network. Nothing is fetched or sent.

/**
 * Makes the page's voice. It has to be made inside a tap or a click, which
 * is when a browser lets a page start making sound. `tone(name)` plays
 * "step", "card", or "done"; `say(words)` speaks; `mute(off)` silences both.
 */
export function makeVoice() {
  const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  const audio = Audio ? new Audio() : null;
  const speech = globalThis.speechSynthesis ?? null;
  let muted = false;

  // Each tone is notes of a pitch in hertz, a start and a length in seconds.
  const TONES = {
    step: [[660, 0, 0.07]],
    card: [
      [660, 0, 0.12],
      [880, 0.13, 0.18],
    ],
    done: [
      [660, 0, 0.12],
      [880, 0.13, 0.12],
      [1320, 0.26, 0.35],
    ],
  };

  function tone(name) {
    if (muted || !audio) return;
    if (audio.state === "suspended") audio.resume();
    for (const [pitch, start, length] of TONES[name]) {
      const note = audio.createOscillator();
      const loud = audio.createGain();
      const from = audio.currentTime + start;
      note.frequency.value = pitch;
      loud.gain.setValueAtTime(0, from);
      loud.gain.linearRampToValueAtTime(0.25, from + 0.01);
      loud.gain.exponentialRampToValueAtTime(0.001, from + length);
      note.connect(loud).connect(audio.destination);
      note.start(from);
      note.stop(from + length + 0.02);
    }
  }

  /** A voice in the page's language that speaks without the network. */
  function ownVoice() {
    const voices = speech
      .getVoices()
      .filter((voice) => voice.localService && voice.lang.startsWith("en"));
    return voices.find((voice) => voice.default) ?? voices[0] ?? null;
  }

  // Some browsers let a page speak later only if it first spoke inside a
  // tap: a silent word does it.
  if (speech && ownVoice()) {
    const hush = new SpeechSynthesisUtterance(" ");
    hush.voice = ownVoice();
    hush.volume = 0;
    speech.speak(hush);
  }

  function say(words) {
    if (muted || !speech) return;
    const voice = ownVoice();
    if (!voice) return;
    const line = new SpeechSynthesisUtterance(words);
    line.voice = voice;
    line.lang = voice.lang;
    speech.cancel();
    speech.speak(line);
  }

  function mute(off) {
    muted = off;
    if (off) speech?.cancel();
  }

  return { tone, say, mute };
}
