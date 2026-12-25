# @matchakit/capture-ready

Find out whether a screenshot was taken too early or too late: images still loading, an animation still running, or a picture that finished after the moment you wanted. It looks once, changes nothing on the page and has no runtime dependencies.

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

Call `recordCard(page)` in your Playwright test right before the screenshot. The selector must match one element.

| Status | Meaning |
| --- | --- |
| `clear` | Nothing it checks was in the way. It does not compare the picture itself. |
| `blocked` | Something visible was in the way, such as a failed image, a hidden element or a running animation. |
| `inconclusive` | It could not tell, for example because the selector matched two elements. |

`reasons` names each cause. Install Playwright separately if your project does not use it yet.

Works with Node 20 or newer, ESM, CommonJS and TypeScript.

## Changelog

[Changes in each version](https://github.com/voidmatcha/matchakit/blob/main/packages/capture-ready/CHANGELOG.md)

## License

[Apache-2.0](LICENSE.txt)
