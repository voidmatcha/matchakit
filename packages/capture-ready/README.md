# @matchakit/capture-ready

Record what may have affected a screenshot at a particular moment. Inspect one target once, or check the screenshot interval on one monotonic clock. No polling, page edits or runtime dependencies.

```sh
npm install --save-dev @matchakit/capture-ready
```

Save the following example as `timing.cjs` and run `node timing.cjs`. It needs no browser. Its generated readings report a screenshot that finished 15 ms beyond the chosen window.

## Bound the capture interval

```js matchakit-smoke:cjs
const { inspectCaptureTiming } = require('@matchakit/capture-ready');
const timing = inspectCaptureTiming({
  requestedMs: 100, beforeMs: 101, afterMs: 125, earlyMs: 0, lateMs: 10,
});
console.log(timing.status, timing.reasons.join(','));
// Expected stdout: outside-window late-finish
```

Use one monotonic clock, one time origin and milliseconds for all three readings. Choose tolerances before capture. A missing, reversed or invalid reading is inconclusive. An invalid tolerance throws. Keep the original frame and report its timing even when the interval falls outside the window.

## Observe a target with Playwright

```js
import { inspectCapture } from '@matchakit/capture-ready';

export async function recordCard(page) {
  const observation = await inspectCapture(page, { selector: '.card', timeoutMs: 500 });
  console.log(observation.status, observation.reasons);
  return observation;
}
```

Supply an existing page and a selector matching one element in its document. The observation belongs to the instant of inspection. An observation after a failed test cannot establish the cause of that failure.

- `blocked` reports visible obstacles such as a failed image, hidden target or running animation.
- `inconclusive` records incomplete observations, including unavailable evaluation, ambiguous targets or CSS images with unknown readiness. Inspecting a CSS image URL does not establish a successful decode. The helper does not fetch the image again.
- `clear` means no covered blocker was observed. It guarantees neither a future stable frame nor visual correctness. Occlusion, arbitrary canvas drawing, cross-frame content and unseen state changes remain possible.

Call `recordCard(page)` from your existing Playwright test after navigation. For example, `await page.setContent('<article class="card">Ready</article>'); await recordCard(page);` prints `clear []` when that single target has no covered blockers. The application owns browser creation, navigation and screenshots; Matchakit inspects an existing page. Install Playwright separately if your project does not already use it.

The library supports Node 20 or newer, ESM and CommonJS with TypeScript declarations. Bundlers using the `browser` or `module` condition can include just the timing helper. Standard Node import and require share one runtime. All results have `diagnosticOnly: true` and `acceptanceEligible: false`.

## Changelog

[Changes in each version](https://github.com/voidmatcha/matchakit/blob/main/packages/capture-ready/CHANGELOG.md)

## License

[Apache-2.0](LICENSE.txt)
