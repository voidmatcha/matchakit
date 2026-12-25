# Offline motion playground

From the workspace root, build and check the playground with the installed development dependencies.

```sh
node demo/build.mjs
UI_CLONE_CHROMIUM_PATH="/path/to/chrome" node demo/smoke.mjs
```

Open `demo/dist/index.html` directly in a browser. The file embeds its CSS and JavaScript and makes no network requests. The build consumes the installed workspace packages through their public exports.

The preview compares generated reference and candidate tracks at 49 shared timestamps. It exposes easing, duration and delay changes, the maximum and final position errors, a time scrubber, playback, a `fitLinear` error budget and capture timing examples. Reduced-motion preferences stop playback and retain manual inspection.

All inputs are known controls. They do not represent a fresh website recording. Capture timing does not inspect image loading or rendered pixels. The displayed fit has no independent holdout. The smoke check covers real package calls, DOM interactions, reduced motion and three viewport widths in Chrome.
