# 🍵 Matchakit

[![motion-fit on npm](https://img.shields.io/npm/v/@matchakit/motion-fit?label=motion-fit&style=flat-square&labelColor=17191c&color=17191c)](https://www.npmjs.com/package/@matchakit/motion-fit)
[![capture-ready on npm](https://img.shields.io/npm/v/@matchakit/capture-ready?label=capture-ready&style=flat-square&labelColor=17191c&color=17191c)](https://www.npmjs.com/package/@matchakit/capture-ready)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-17191c?style=flat-square&labelColor=17191c)](LICENSE.txt)

**Test how a page moves, not only how it ends up.** Matchakit is two small libraries for animation regression tests and screenshot diagnostics.

- Your screenshot test passes, but the menu now opens with a different feel. **motion-fit** shows where the movement differs, in pixels.
- Your screenshot test is flaky, and nobody knows whether the page was ready. **capture-ready** records what was still loading or moving.

Each package works on its own with Node 20+, ESM, CommonJS and TypeScript. Neither needs a runtime dependency, server or extension.

| Package | Use it for |
| --- | --- |
| [@matchakit/motion-fit](packages/motion-fit/README.md) | Compare recorded trajectories, assert regressions, estimate timing curves |
| [@matchakit/capture-ready](packages/capture-ready/README.md) | Inspect one capture target or check a screenshot interval |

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

Originally developed in ui-clone-skills. [Apache-2.0](LICENSE.txt).
