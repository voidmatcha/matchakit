# 🍵 Matchakit

[![motion-fit on npm](https://img.shields.io/npm/v/@matchakit/motion-fit?label=motion-fit&style=flat-square&labelColor=17191c&color=17191c)](https://www.npmjs.com/package/@matchakit/motion-fit)
[![capture-ready on npm](https://img.shields.io/npm/v/@matchakit/capture-ready?label=capture-ready&style=flat-square&labelColor=17191c&color=17191c)](https://www.npmjs.com/package/@matchakit/capture-ready)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-17191c?style=flat-square&labelColor=17191c)](LICENSE.txt)

**Small JavaScript libraries that come with proof.** Each one does a single job, installs on its own and ships the checks behind its claims.

## Packages

**Test how a page moves and when it is ready**

| Package | Use it when |
| --- | --- |
| [@matchakit/motion-fit](packages/motion-fit/README.md) | A screenshot test passes, but the menu opens with a different feel. It shows where the movement differs, in pixels, and finds the easing. |
| [@matchakit/capture-ready](packages/capture-ready/README.md) | You capture a frame mid-animation. It records whether the images had loaded and how late the picture was. |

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

After installing motion-fit, save as `motion.mjs` and run `node motion.mjs`:

```js matchakit-smoke:mjs
import { assertMotion } from '@matchakit/motion-fit/assert';

const expectedTimesMs = [0, 50, 100];
const reference = expectedTimesMs.map(ms => ({ ms, px: ms / 10, subjectKey: 'cart' }));
const candidate = reference.map(row => ({ ...row }));
console.log(assertMotion(reference, candidate, {
  expectedTimesMs, maxGapMs: 50, maxErrorPx: 0.5,
}).maxErrorPx);
// Expected stdout: 0
```

The generated control prints `0`. Next, [record two real pages](packages/motion-fit/README.md#record-a-page). Continue with [a failing regression and fitting example](packages/motion-fit/README.md), or [capture timing and Playwright diagnostics](packages/capture-ready/README.md). Real motion recordings must satisfy the [exact-clock input contract](packages/motion-fit/docs/advanced-recipes.md#recording-contract); ordinary live-browser reads may not.

## Examples and checks

- [Live timing](packages/motion-fit/docs/advanced-recipes.md#diagnose-live-timing) — compare irregular recordings and catch mid-transition drift.
- [Interactive demo](demo/README.md) — drag the timeline to see how easing, delay and duration change the error.
- [Vitest](examples/vitest/motion.test.js) — catch a point missing from both recordings.
- [Playwright](examples/e2e-skills/README.md) — attach capture diagnostics to a failed test.
- [Seekable motion](examples/seekable-motion/README.md) — refine an uncertain fit.
- [Skill integration](examples/ui-clone-skills/README.md) — check a disposable host against both packages.
- [Benchmarks](bench/README.md) and [development](docs/development.md) — build, verify and inspect bundle sizes.

Choose target identities, clocks and pixel budgets before capture. Keep every scheduled sample. A motion assertion covers only those samples. A clear capture or a curve fit alone cannot establish page fidelity.

## License

[Apache-2.0](LICENSE.txt)
