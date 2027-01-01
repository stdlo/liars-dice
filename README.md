# Toybox

Little web pages that each do one thing: <https://stdlo.github.io/toybox/>

- [Liar's dice](https://stdlo.github.io/toybox/liars-dice/): a cup of dice for playing in person.
- [Pupillary distance](https://stdlo.github.io/toybox/pupillary-distance/): the distance between your pupils, by your camera and a bank card. Your video never leaves your device. It finds eyes with [MediaPipe Face Landmarker](pupillary-distance/mediapipe/NOTICE.txt), © Google, Apache License 2.0.

Each page is a folder with an `index.html`. To add one, add its folder, a tile for it in the `index.html` here, and a line above. Pages serves what is on `main`.

To run them here: `python3 -m http.server`, then <http://localhost:8000>.
