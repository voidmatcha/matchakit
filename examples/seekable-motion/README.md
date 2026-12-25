# Request extra positions on a seekable clock

Use this example for a paused, repeatable track whose position can be
read at an exact millisecond in either direction. A live scroll, an active
pointer gesture or a video with uncertain frame times cannot supply these
readings. Keep the initial fit and its verdict alongside any follow-up.

After installing `@matchakit/motion-fit`, copy
[schedule.mjs](schedule.mjs) into the consumer. Supply 8 to 128 training
rows with one stable subject and exactly the five fields below. Use
nonnegative integer timestamps at least 2 ms apart, a 1 ms clock and a
matching time readback. The position is a finite CSS pixel value.

```js
import { midpointRequests } from './schedule.mjs';

const initial = Array.from({ length: 21 }, (_, i) => ({
  ms: 100 + i * 45,
  readbackMs: 100 + i * 45,
  resolutionMs: 1,
  subjectKey: 'card',
  px: 140 * Math.sin(2 * Math.PI * i / 20),
}));

const request = midpointRequests(initial, { seekable: true });
console.log(request.reason, request.times);
```

The example requests one midpoint in **every** adjacent interval only
when the base fit is unstable and the optional interpolator declines the
track. It uses a fixed maximum error of 0.5 CSS pixels. Midpoints round up
to the nearest millisecond on ties. At most 127 extra positions are
requested in one call. An empty plan gives no evidence of accuracy.
A pulse can start and end entirely between two observations.

Plan the training times and reserve an independent check before measuring.
Keep all reserved times out of both training rounds. If a requested time
overlaps a reserved time, stop and plan a new experiment. Never promote
a reserved sample into training. Measure each requested time independently,
verify its clock and subject, keep every original training sample, then
fit once more on the combined time-ordered training track. Leave missing
measurements unresolved. Compare both results on the untouched check.
Report extra reads, any failures and both fits separately.

This example schedules reads only. It has no browser controls, automatic
retries or authority to approve a clone.

## Locate a discrete change

Use [steps.mjs](steps.mjs) when the original state machine independently
establishes abrupt changes between constant values. A tab index is one
example. A moving or fading card needs its own continuous track. Keep the
original fit and its failure record, even if the additional reads succeed.

Supply 3 to 128 rows in the format above. The clock must distinguish
adjacent milliseconds. Pass any known source times and the reserved check
times before reading. The function asks for missing marker positions, then
bisects intervals whose end values differ until the readings are 1 ms
apart. It defaults to 128 extra reads. It never reads a reserved position.

```js
import { fitMotion } from '@matchakit/motion-fit';
import { readStepBoundaries } from './steps.mjs';

const point = ms => ({
  ms, px: ms < 13 ? 0 : ms < 29 ? 100 : -10,
  readbackMs: ms, resolutionMs: 1, subjectKey: 'tab',
});
const seed = [0, 20, 40].map(point);
const trace = await readStepBoundaries(seed, {
  seekable: true,
  knownDiscrete: true,
  measure: point,
  reservedTimesMs: [2, 37],
});
if (trace.status === 'observed') console.log(fitMotion(trace.rows).selected);
```

`observed` describes the requested reads only. Equal endpoints can hide a
complete excursion. Missing keyframes, motion inside one clock tick and
unobserved states remain possible. Preserve separate holdouts and compare
the full event sequence. A blocked request or a changed subject leaves
only a diagnostic trace. Invalid inputs and failed callbacks can throw.

Fractional source markers block acquisition by default. With
`bracketSubticks: true`, the example requests the integer positions on
both sides, leaving the original time in `sourceBrackets`. For example,
a marker at 62.00000000000001 ms requests 62 and 63 ms. Neither reading
establishes the position at the marker itself. Multiple markers may share
a bracket and hide intervening states. Reserved clock positions must
still be integers. Keep each complete request within the read budget.
