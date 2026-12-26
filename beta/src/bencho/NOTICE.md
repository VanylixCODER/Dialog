# Bencho

`Switch`, `Toasts`, `Field`, `Code`, `ReactionBar`/`Count` and `Wave` in this folder are adapted from the free
blocks of Bencho (https://bencho.dev): liq-toggle, toast-stack, label-input, one-time-code,
emoji-reactions and huddle. The originals are self-running demos; here they take real values,
use Dialog's theme colours and corners, and respect reduced motion.

`sounds.ts` is Bencho's free sound library, unchanged. Its Beacon and Plop are rebuilt from cuelume
(https://cuelume.dev), MIT, Copyright (c) 2026 Daniel Belyi. The microphone, headphones, camera and
screen sounds in `public/src/sounds` are rendered from it (`scripts/render-sounds.mjs`). The public pages use `slingshot`, `eye-tracker`, `image-compare`,
`dock`, `tilt` and `rolling-counter`, rewritten without React in `public/js/site-play.js`.

MIT License

Copyright (c) 2026 Lorenzo Cabra

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

Not covered by this licence: the Bencho name and the goat mark, and the
photographs shown on bencho.dev (none are included here). Third-party
material keeps its own licence; see THIRD_PARTY.md.
