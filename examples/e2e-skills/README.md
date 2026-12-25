# Optional diagnostics for an E2E failure

Install `@matchakit/capture-ready` in the test project and copy
`after-failure.mjs` beside the test. Register the hook after the existing
assertions. Keep normal Playwright retries, timeouts and assertions unchanged.

```js
import { test } from '@playwright/test';
import { attachAfterFailure } from './after-failure.mjs';

test.afterEach(async ({ page }, testInfo) => {
  await attachAfterFailure(page, testInfo, '.card');
});
```

The optional attachment records the page after an unexpected failure. It
cannot classify the earlier cause. A `clear` result cannot establish a test
pass. Missing dependencies, closed pages and reporter errors preserve the
original failure.

## Assert a separate motion regression

Install `@matchakit/motion-fit` only for tests that already collect compatible,
independent time-position samples. The standalone `motion-regression.mjs`
example calls the public assertion API without starting or controlling a browser.

```js
import { assertRecordedMotion } from './motion-regression.mjs';
assertRecordedMotion(reference, candidate, {
  maxErrorPx: 0.5, maxGapMs: 25, expectedTimesMs: [0, 25, 50, 75, 100],
});
```

Both arrays need every planned sample. Incomplete evidence is an error. Use
fresh browser recordings to establish runtime behavior. Fitting a curve alone
cannot verify the whole page or classify the original test failure.

## Local integration evidence

`examples/e2e-skills/verify.py` accepts a local e2e-skills checkout and its prepared
example dependencies. It copies the original optimistic-write app and test
and appends only the optional after-failure hook. It runs one original test
with no retries in six controls, preserving failed requests and successful
writes. The source hash is verified again after execution. Dependency and
reporter versions belong to that copied example.

```sh
python3 examples/e2e-skills/verify.py --source /path/to/e2e-skills \
  --dependencies /path/to/prepared/react-optimistic-write/node_modules \
  --archives /path/to/matchakit/package-archives
```

Supply `UI_CLONE_CHROMIUM_PATH` when system Chrome is elsewhere. Execution
requires Node and the source example's installed Playwright dependencies.
No changes are made to the source checkout. Logs and a summary are written
in `artifacts/e2e`.

The helper's failure-preservation controls are executable with
`node --test examples/e2e-skills/after-failure.test.mjs`. They cover expected
failures, interrupted tests, a closed page and a closed reporter. The browser
experiment runs each case once to keep the local loop bounded. Increase
repetition in a separate trial when measuring intermittency.
