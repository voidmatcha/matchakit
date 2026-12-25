# @matchakit/motion-fit

**Catch the animation bugs that screenshots miss.** motion-fit compares how an element moves in two versions of a page, in pixels at each moment. It can also find the `cubic-bezier()` behind a movement you recorded.

```sh
npm install --save-dev @matchakit/motion-fit
```

No runtime dependencies. Node 20+, ESM, CommonJS and TypeScript.

## Why do screenshot tests miss animation changes?

They look at the end. Playwright's `toHaveScreenshot` [finishes finite CSS animations and transitions](https://playwright.dev/docs/api/class-pageassertions#page-assertions-to-have-screenshot-1-option-animations) before it takes the picture. Change `ease-in` to `linear` and that picture stays the same.

Here are two labels that both move 80 px in 500 ms, [measured in Chromium](https://github.com/voidmatcha/ui-clone-skills/blob/main/docs/compare-website-animations.md):

| Time | Original | Changed easing | Difference |
| --- | ---: | ---: | ---: |
| 0 ms | 0 px | 0 px | 0 px |
| **250 ms** | **25.23 px** | **40 px** | **14.77 px** |
| 500 ms | 80 px | 80 px | 0 px |

A screenshot of the last row passes. `assertMotion` fails on the middle one.

## What can I use it for?

| You want to | Use |
| --- | --- |
| Fail CI when a transition changes | [`assertMotion`](#check-a-motion-regression) |
| Compare two real pages with Playwright | [Record a page](#record-a-page) |
| Find the easing curve of an animation | [`fitMotion`](#how-do-i-find-the-cubic-bezier-of-an-animation) |
| Compare recordings with uneven frame times | [`compareTimedMotion`](docs/advanced-recipes.md#diagnose-live-timing) |

It does not compare colours or layout, so keep your screenshot tests. It also does not drive a browser: you bring the recordings.

## How do I find the cubic-bezier of an animation?

Pass in positions and times. These eleven come from a generated 600 ms movement:

```js matchakit-smoke:mjs
import { fitMotion } from '@matchakit/motion-fit';

const positions = [0, 119.008, 204.538, 248.289, 271.009, 283.824, 291.388, 295.87, 298.406, 299.649, 300];
const fit = fitMotion(positions.map((px, i) => ({ ms: i * 60, px })), { maxErrorPx: 0.5 });
console.log(fit.cubic.css.replace(/\d+\.\d+/g, n => Number(n).toFixed(2)));
// Expected stdout: cubic-bezier(0.20, 0.80, 0.20, 1.00)
```

Real recordings are noisier. [Check the curve against positions it has not seen](docs/advanced-recipes.md#estimate-a-curve) before you rely on it.

## Check a motion regression

Save this as `motion.mjs` and run `node motion.mjs`:

```js matchakit-smoke:mjs
import { assertMotion } from '@matchakit/motion-fit/assert';

const expectedTimesMs = [0, 50, 100, 150, 200];
const reference = expectedTimesMs.map(ms => ({ ms, px: ms / 10, subjectKey: 'cart' }));
const options = { expectedTimesMs, maxGapMs: 50, maxErrorPx: 0.5 };
const identical = reference.map(row => ({ ...row }));
console.log(assertMotion(reference, identical, options).maxErrorPx);
const shifted = reference.map(row => ({ ...row, px: row.px + 2 }));
try {
  assertMotion(reference, shifted, options);
  throw Error('Expected a motion regression');
} catch (error) {
  if (error.name !== 'MotionAssertionError') throw error;
  console.log(error.name);
}
// Expected stdout: 0 | MotionAssertionError
```

The generated control passes; a two-pixel regression throws `MotionAssertionError`. Invalid input throws a validation error. For a numerical diff, use `compareMotion` from `@matchakit/motion-fit/compare`.

## Record a page

A CSS transition, CSS animation or Web Animation can be paused and moved to an exact time, so two pages can be read at the same moments. This example uses Playwright, which you install yourself:

```js
import { chromium } from 'playwright';
import { assertMotion } from '@matchakit/motion-fit/assert';

const times = Array.from({ length: 31 }, (_, i) => i * 20);
const browser = await chromium.launch();

async function record(url) {
  const page = await browser.newPage();
  await page.goto(url);
  await page.click('#open'); // starts the transition
  return page.locator('.card').evaluate((node, times) => {
    const [animation] = node.getAnimations();
    animation.pause();
    return times.map(ms => {
      animation.currentTime = ms;
      return {
        ms, px: node.getBoundingClientRect().x, subjectKey: 'card',
        readbackMs: animation.currentTime, resolutionMs: 1,
      };
    });
  }, times);
}

try {
  const [before, after] = [await record(process.argv[2]), await record(process.argv[3])];
  const { maxErrorPx } = assertMotion(before, after, {
    expectedTimesMs: times, maxGapMs: 20, maxErrorPx: 0.5,
  });
  console.log('Largest difference:', maxErrorPx, 'px');
} finally {
  await browser.close();
}
```

Save it as `record.mjs` and pass two page URLs. Let `times` cover the whole movement. A script that moves the element on every frame has no such animation: [compare its live timing](docs/advanced-recipes.md#diagnose-live-timing) instead.

Both recordings must be read at the same planned times. If a frame is missing or late, keep the gap. Moving it to a nearby time hides the difference you are looking for. [Recording rules](docs/advanced-recipes.md#recording-contract)

## More

- [Check an estimated curve on fresh times](docs/advanced-recipes.md#estimate-a-curve)
- [Compare recordings with uneven frame times](docs/advanced-recipes.md#diagnose-live-timing)
- [Scroll, wheel and drag recipes](docs/advanced-recipes.md)
- Types: `dist/types/index.d.ts`

## Changelog

[Changes in each version](https://github.com/voidmatcha/matchakit/blob/main/packages/motion-fit/CHANGELOG.md)

## License

[Apache-2.0](LICENSE.txt)
