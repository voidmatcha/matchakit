# 🍵 Matchakit

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-17191c?style=flat-square&labelColor=17191c)](LICENSE.txt)

**Small JavaScript libraries that come with proof.** Each one does a single job, installs on its own and ships the checks behind its claims.

## Packages

**Test how a page moves and when it is ready**

| Package | Version | Use it when |
| --- | --- | --- |
| [@matchakit/motion-fit](packages/motion-fit/README.md) | [![npm](https://img.shields.io/npm/v/@matchakit/motion-fit?label=&style=flat-square&color=17191c)](https://www.npmjs.com/package/@matchakit/motion-fit) | A screenshot test passes, but the menu opens with a different feel. It shows where the movement differs, in pixels, and finds the easing. |
| [@matchakit/capture-ready](packages/capture-ready/README.md) | [![npm](https://img.shields.io/npm/v/@matchakit/capture-ready?label=&style=flat-square&color=17191c)](https://www.npmjs.com/package/@matchakit/capture-ready) | You capture a frame mid-animation. It records whether the images had loaded and how late the picture was. |

These two are the start. Matchakit is meant to grow into other small gaps in everyday web work, one package at a time.

## What every package keeps to

- **One job, one install.** Take only the package you need. There is no core package to add first.
- **Claims you can rerun.** Tests and benchmarks are in this repository, together with what they do not cover.
- **Works where you work.** ESM, CommonJS and TypeScript types, with no runtime dependencies.

## Install one package

```sh
npm install --save-dev @matchakit/motion-fit
# Or, for screenshot diagnostics:
npm install --save-dev @matchakit/capture-ready
```

Two movements can start and end together and still differ on the way. Save this as `motion.mjs` and run `node motion.mjs`:

```js matchakit-smoke:mjs
import { compareMotion } from '@matchakit/motion-fit/compare';

// Horizontal position, in pixels, every 100 ms.
const before = [0, 16, 32, 48, 64, 80].map((px, i) => ({ ms: i * 100, px }));
const after = [0, 5, 17.2, 34.3, 55.3, 80].map((px, i) => ({ ms: i * 100, px }));

const { maxErrorPx, worstMs } = compareMotion(before, after);
console.log(`${maxErrorPx.toFixed(1)} px apart at ${worstMs} ms`);
// Expected stdout: 14.8 px apart at 200 ms
```

Next, [record two real pages with Playwright](packages/motion-fit/README.md#record-a-page) or [check when a screenshot was taken](packages/capture-ready/README.md).

## Examples and checks

- [Live timing](packages/motion-fit/docs/advanced-recipes.md#diagnose-live-timing) — compare irregular recordings and catch mid-transition drift.
- [Interactive demo](demo/README.md) — drag the timeline to see how easing, delay and duration change the error.
- [Vitest](examples/vitest/motion.test.js) — catch a point missing from both recordings.
- [Playwright](examples/e2e-skills/README.md) — attach capture diagnostics to a failed test.
- [Seekable motion](examples/seekable-motion/README.md) — refine an uncertain fit.
- [Benchmarks](bench/README.md) and [development](docs/development.md) — build, verify and inspect bundle sizes.

## License

[Apache-2.0](LICENSE.txt)
