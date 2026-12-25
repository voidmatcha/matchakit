# Advanced motion recipes

These setup-dependent recipes are not complete programs. Start with the [quick start](../README.md). Preserve failures and unavailable observations.

## Recording contract

Declare the schedule, identity, clock origin and error budget before recording. Preserve gaps and failures. Never select a nearby frame to improve a score. `expectedTimesMs` catches observations missing from both tracks.

These scalar comparison and fitting paths use an **exact common clock**, such as a repeatable seekable animation. When `readbackMs` is supplied, it must equal the requested `ms` (the exact numeric seconds-to-milliseconds round trip is also recognized). A request at 100 ms observed at 103.9 ms is conflicting clock evidence, not a sample at 100 ms. A declared `resolutionMs` does not permit drift. Reads of a running page do not satisfy this contract. Keep their real timestamps and use `/timing`. Do not round, relabel or drop readings.

Clock-free tracks, like the first README example, cannot prove when they were read. Subject identity may be absent throughout, but changing, blank or partial keys are invalid.

## Estimate a curve

Test a curve on times that were not used to find it.

Save as `fit.mjs`, then run `node fit.mjs`:

```js matchakit-smoke:mjs
import { fitMotion, explainFit } from '@matchakit/motion-fit';

// Generated observations, not a measurement of a real page.
const fitTimes = Array.from({ length: 21 }, (_, i) => i * 20);
const checkTimes = fitTimes.slice(0, -1).map(ms => ms + 10);
const point = ms => ({ ms, px: ms / 10, subjectKey: 'cart', readbackMs: ms, resolutionMs: 1 });
const fit = fitMotion(fitTimes.map(point), {
  maxErrorPx: 0.5,
  holdout: checkTimes.map(point),
  schedule: { fit: fitTimes, holdout: checkTimes },
});
console.log(explainFit(fit).status);
// Expected stdout: supported-observations
```

`explainFit` returns `no-fit`, `contradicted`, `unverified` or `supported-observations`. Support cannot exclude between-sample motion or establish clone fidelity.

## Diagnose live timing

When frame times differ, import `@matchakit/motion-fit/timing`. Record the same subject twice on the reference and once on the implementation. This generated example catches opposite motion even though both endpoints and the total distance agree.

```js matchakit-smoke:mjs
import { compareTimedMotion } from '@matchakit/motion-fit/timing';

const run = (id, inputMs, peak) => ({
  id, inputMs, inputEvent: 'pointerdown', subjectKey: 'card', unit: 'px', width: 800, height: 600,
  frames: [0, peak, 0].map((value, i) => ({ ms: inputMs + 25 * i, value })),
});
const result = compareTimedMotion({
  ref: run('a', 100, 5), repeat: run('b', 900, 5), impl: run('c', 300, -5),
}, {
  clock: 'input', inputEvent: 'pointerdown', targetsMs: [0, 50], maxGapMs: 25,
  limits: { position: 1, speed: 10, path: 1 },
});
const { interior } = result.pairs['ref-impl'];
console.log(result.status, interior.maximum, interior.worst?.ms);
// Expected stdout: different 10 25
```

The peak discrepancy is 10 px at 25 ms after input. Check both reference visits first. A variable reference or missing coverage prevents a match. [Timing inputs, interpolation and random exits](#diagnose-recordings-on-a-shared-clock) describe what the result can establish. Keep the exact-clock assertion for regression gates.

If a difference appears only at interpolated positions, [plan fresh readings](#plan-fresh-readings).

## Reconstruct input-driven decay

Keep the clock used by the controller. A fixed fraction per animation
callback and an elapsed-time decay can look identical at 60 Hz, yet
diverge when frames stall. Check the source update rule before replay.

Arm the probe in the page before sending one trusted wheel or pointer
action. The reader must find the same connected node for each key on
every callback. Keep the input observation separate from the numbered
frames. Check the action payload and its target against your test plan.
`targetKeys` lists exact node matches and can be empty for child targets.

```js
import { observeInputFrames, projectFrameDecay } from '@matchakit/motion-fit';

const node = document.querySelector('#scroller');
if (!node) throw Error('Missing scroller');
const pending = observeInputFrames('wheel', () => {
  return [{ key: 'scroll', node, value: node.scrollTop }];
}, 60);
// Send the planned wheel event from outside the page.
const run = await pending;
if (run.previousRafMs === null) throw Error('Missing pre-input display tick');
const predicted = projectFrameDecay(run.frames.map(r => r.rafMs), {
  startPx: run.input.px.scroll,
  targetPx: knownDestinationPx,
  fraction: 0.1,
  clock: { previousRafMs: run.previousRafMs, intervalMs: 16.667, maxDeltaMs: 50 },
  snapPx: 0.25,
});
```

Bind the intended node before arming. Inserting a sibling can change a
positional selector while the original node is still connected. On a new
visit, verify the target again using stable identity and visible content.
A detached node, timeout, invalid reading or second trusted input of the
armed type rejects the run. Save `error.partial` inside the page before
crossing the browser boundary. It contains the input when available,
the expected count and complete rows only. Keep this incomplete record
out of fitting and acceptance. Use a continuous recorder for gestures
that require multiple events.

Carry the unrounded position from one input to the next. Include every
tick in the gap between actions. If the initial state is unknown, repeat
with a documented setup action and verify that the initial pose settles.
Keep the original arbitrary-start result alongside that controlled test.
When several layers share a position and known scale factors, intersect
their rounding intervals before estimating an initial position. If the
intervals disagree, revisit the shared-state assumption.

The constants are examples. Establish the destination from the input,
bounds and prior state. Use `clock: 'per-frame'` only for an update rule
that advances once per observed callback. A pending target, a second
input or a missing update requires a separate investigation. Keep state
unrounded until the renderer writes it. Test the reconstructed element
on every recorded tick. Also measure input latency and wall-clock replay
independently. Display timestamps can precede the native input callback
within a tick. Never substitute the end of a layout read for a display tick.

For a single monotone decay with recorded update numbers, call
`fitFrameDecay(training)` on 8–256 observations with `frame`, `ms`, `px`
and one stable `subjectKey`. Preserve original frame numbers when splitting
the data. A candidate estimates retention and destination, and predicts
only integer updates inside the observed range with `sampleFrame(frame)`.
It requires six levels, at least 1 px displacement and at most 0.05 px
error on training and omitted interior observations. Confirm with withheld
frames. Report absent identity and clock evidence. No helper certifies
clone fidelity or creates measurements for missing frames.

## Plan fresh position readings

Call `planMotionReads(training, { seekable: true, sourceKeyframeTimesMs, reservedTimesMs })`
only on a deterministic source you can seek back and forth. Keep a single
nonempty `subjectKey` and an actual clock `readbackMs` on every training row.
Pass the independent check timestamps in `reservedTimesMs`. Preserve every
original observation and the original fit. Never infer positions from the
check set or shift a recording to make the times align.

- With source markers, request **all** missing positions, even for a flat
  track. Supply up to 129 ordered times within the track, obtained from
  the source independently of the error plot. The default extra read limit
  is eight. Set `maxExtraSamples` before recording to change the limit.
- Without markers, an unstable fit can
  request one midpoint per interval. This path uses 8 to 128 observations
  on an integer millisecond clock with a measured 1 ms resolution. Ties
  round up. The default extra read limit is 127.
- A `blocked` plan emits no reads. Inspect `reason` for a clock collision,
  reserved time, missing identity or insufficient budget. A
  `not-requested` plan cannot rule out an unseen pulse.
- For `requested`, seek and measure each `additionalTimesMs` entry,
  recheck time, identity and gaps, and merge with training in the exact
  order of `fitTimesMs`. Refit with the original source markers and unchanged
  independent checks. Record the additional cost and both outcomes. If any
  position cannot be read, leave the follow-up incomplete. Do not request
  another round automatically.

`explainFit` keeps missing source positions unverified even when the observed
samples agree. A measured contradiction still takes precedence.

## Compatibility

Node 20 or newer, ESM or CommonJS, with separate TypeScript declarations. Bundlers using the `browser` or `module` condition get native ESM for tree shaking. Standard Node import and require share one runtime. Import the small subpaths when you only need a comparison or assertion. Apache-2.0.


## Replay a wheel controller and a scroll-linked layer

`projectWheelScroll` takes the controller state captured before one wheel input,
its declared rule and every recorded controller timestamp. Preserve repeated
clock readings and pass the unrounded position and pending destination. An
elapsed-time rule requires the controller clock. Record wall-clock latency
separately when checking a reconstructed implementation.

```js
import { projectWheelScroll, fitScrollLayer, projectScrollLayer } from '@matchakit/motion-fit';

const scroll = projectWheelScroll([100, 116, 116, 133], {
  startPx: 0, targetPx: 0, limitPx: 2000, deltaY: 400, previousMs: 100,
}, { wheelMultiplier: 1, roundTarget: true, lerp: 0.1 });
const down = [0, 100, 200].map(scrollPx => ({ scrollPx, box: [20, 300 - scrollPx, 80, 60] }));
const layer = fitScrollLayer(down, [...down].reverse());
const boxes = projectScrollLayer(layer, 'down', scroll.positions);
```

The generated rows demonstrate a document-positioned box. Use independent
measurements in practice. Calibrate each subject on both directions and include
the pre-input observation. Establish its identity again on each visit.
Direction-specific curves return `null` outside their calibrated range. Lag is
chosen using omitted calibration rows. Fixed or document-positioned behavior
requires agreement in both directions. Evaluate every predicted box against a
separate capture. These helpers expose `diagnosticOnly: true` and
`acceptanceEligible: false` and cannot certify a whole-site match.


## Replay a scroll-triggered tween

`projectScrollTween` replays one monotone leg from a settled state using a
source-verified trigger rule and the recorded timestamps and scroll offsets.
It preserves strict threshold crossings and the prior tween value when an
incoming write schedules a replacement.

```js
import { projectScrollTween } from '@matchakit/motion-fit';

const frames = [10, 11, 26, 26, 26, 26, 26]
  .map((scrollPx, i) => ({ scrollPx, ms: i * 25 }));
const replay = projectScrollTween(frames, { startPx: 0, scrollPx: 0 }, {
  thresholdPx: 10, durationMs: 100, ease: 'linear', repeat: true, targetPx: 100,
});
// replay.positions is [0, 0, 25, 62.5, 75, 87.5, 100].
```

Replace the generated rows and rule with captured inputs and source evidence.
Keep each leg in one direction. Begin the next leg only when the previous
response settles and carry `lastTriggerPx` forward. A one-shot rule can declare
`restartAtPx` when the source restarts on crossing a descending boundary.
Missing source rules, an unsettled initial state or a mid-leg reversal need a
separate investigation. Predictions remain diagnostic. Evaluate them against
independent frames before drawing a fidelity conclusion.


## Replay a numeric scroll scrub

`projectScrollScrub` starts from settled progress and follows a clamped source
interval. It retargets after the current tick and preserves the remaining tail
when later scroll writes keep the same clamped goal.

```js
import { projectScrollScrub } from '@matchakit/motion-fit';

const frames = [110, 120, 130, 140, 150]
  .map((scrollPx, i) => ({ ms: 25 * i, scrollPx }));
const replay = projectScrollScrub(frames, 0, {
  startPx: 10, endPx: 110, durationMs: 100, ease: 'linear',
});
// replay.progress is [0, 0.25, 0.5, 0.75, 1].
```

Both scroll helpers accept `ScrollEase`. The exact `expo.out` variant is
`1 - 2 ** (-10 * t) * (1 - t) - (1 - t) ** 6 * t`, including a value of
`0.9765625` at `t = 0.5`. Confirm that definition in the observed source before
selecting it. Other exponential variants can disagree between the endpoints.
Use the source update clock, retain all ticks and report an unsettled tail.
The returned progress is diagnostic and needs independent rendered validation.


## Diagnose controlled scroll recordings

Matchakit is the canonical implementation of these APIs, migrated from
`ui-clone-skills/skills/visual-debug/scripts/motion-fit`. Import them from
`@matchakit/motion-fit`. The skill keeps its CLI, subject binding, capture
scripts and live browser orchestration; those are outside this package.
See `dist/types/index.d.ts` in the installed package for input and result types.

| API | Use and limits |
| --- | --- |
| `readEffectClock(animation)` | Read a normal single-iteration effect's local, uneased fraction. Keep its `ms` or `percent` unit. Mixed units, unsupported iteration rules, nonzero end delay and inactive unfilled intervals return `unmeasured`. It does not read geometry. |
| `replayScrollDelivery(input)` | Replay independently projected offsets against observed event order. Pass `inputMs`, post-input `timesMs`, `offsetsPx` including the initial offset, and `paired`, `marks`, `events`, `follow` from a controlled visit. Missing or off-grid logs stay `unmeasured`. |
| `fitScrollLeg(direction, training, confirmation)` | Fit one direction from separate visits of one stable subject. Each visit needs at least 16 rows and eight distinct monotone offsets, including the pre-input row. Check both `calibration` and `validation`; a missing or failing check yields `model: null`. |
| `compareScrollLayers({ plan, reference, candidate })` | Compare every scheduled box and document offset at a fixed 0.5 CSS px budget. Inspect coverage, failed and missing frames, absolute geometry and joint geometry/scroll results. |
| `compareScrollRepeats({ plan, captures })` | Compare every pair of two to eight separate visits. Retain failed visits as `null`. The common-prediction error bound requires complete role readings and identical scroll trajectories. |
| `inspectScrollPhases({ plan, capture, holdMs })` | Inspect callback/follow-up pairs at the same virtual time and document offset, with actual host waits recorded. Shifts and intervening trusted events establish order only. Score the original callback separately. |
| `fitScrollInertia(trials)` | Fit an experimental time-dependent model from 3–16 round trips at three or more distinct distances, one stable subject and identical cadence. Each monotone leg has 16–257 timed box rows starting at ms 0. |
| `projectScrollInertia(model, rows, options)` | Predict boxes from fresh timed offsets. Unsupported states remain `null`. For a model calibrated with return history, pass `{ history }` on the return leg. |

For comparisons, declare roles, wheel coordinates, vertical delta and elapsed
`timesMs` before capture. Captures contain `{ trace, subjects }` with fresh
identity bindings on each visit. The controlled clock must align the input,
previous display tick and initial reading, then every scheduled tick and read.
A projection candidate contains `{ kind: 'projection', timesMs, offsetsPx,
boxes }`; offsets and each role's boxes include the initial value, so their
length is `timesMs.length + 1`. Preserve unavailable values as `null`.
Neither a missing capture nor an unexercised scroller is a measured pass.

A single-direction model can be projected with `projectScrollLayer` only in
its calibrated direction and range. This generated positive control illustrates
the shapes; real confirmation and test visits must be independent:

```js
import { fitScrollLeg, projectScrollLayer } from '@matchakit/motion-fit';

const training = Array.from({ length: 16 }, (_, i) => ({
  scrollPx: i * 10, box: [20, 300 - i * 10, 80, 60],
}));
const confirmation = training.map(row => ({ ...row, box: [...row.box] }));
const result = fitScrollLeg('down', training, confirmation);
if (result.model) {
  const forecast = projectScrollLayer(result.model, 'down', [0, 25, 75, 150]);
  console.log(forecast.boxes);
}
```

For inertia, each row is `{ ms, scrollPx, box: [x, y, width, height] }`.
Supply `returnHistory` on every trial to carry state through the pause; it
contains timed offsets from the first input through the return input and the
exact downward prefix. Otherwise each leg assumes a settled start. Keep
predicted and measured histories separate. Inspect `validation.status`,
`validation.folds`, `unsupportedRanges` and `peakMiss`. Leave-one-distance-out
folds keep repeated distances together and serve model selection; they are
not independent validation. Test the chosen model on fresh visits.

Scroll reports, fits and replays expose `diagnosticOnly: true` and
`acceptanceEligible: false`. Conditional delivery replay uses an observed event
schedule and cannot repair a failed callback or replace a prospective forecast.
Phase reads must never replace the scored callback. Keep gaps and contradictions,
check initial layout separately from relative movement, and validate images and
rendered motion independently before drawing a fidelity conclusion.

## Diagnose recordings on a shared clock

Import `compareTimedMotion` and `inspectExit` from `@matchakit/motion-fit/timing`. The [live timing example](#diagnose-live-timing) uses page timestamps in milliseconds. Declare the window, limits and identity before recording.

- Use independent `id` values and the same `subjectKey`, viewport and unit. Include every measured frame in order. Mark missing subjects with `value: null`, breaks with `gapBefore: true`, and failed visits with `incomplete: true`. A copied log with a new ID cannot prove independence.
- With `clock: 'input'`, supply the measured event time as `inputMs` on each visit's elapsed clock. With `clock: 'wall'`, add epoch `wallMs` to each frame, supply absolute targets and declare `wallDriftMs`. Use 2–4096 increasing targets, up to 100,000 frames per visit and a positive `maxGapMs`. No phase search or gap filling is performed.
- Position uses the subject's units. Speed is signed displacement per second. Path adds all observed travel within a target interval, including reversals. For angles, `period: 360` assumes less than half a turn between observations. An exact half turn is ambiguous. Faster motion can alias.
- Each of `ref-repeat`, `ref-impl` and `repeat-impl` reports scheduled errors and coverage. Null errors are unknown. Within valid intervals, `interior` also tests the position limit at every distinct recorded time strictly between targets. If one side lacks that instant, it uses linear interpolation between adjacent readings within budget. Check `bothObserved`, `leftInterpolated`, `rightInterpolated`, `skippedIntervals` and the brackets at `worst`. No interior readings gives a null maximum. Sparse observations can hide motion or distort nonlinear and stepped transitions.
- Check `positionEvidence.direct` for times measured on both sides and `positionEvidence.interpolated` for times requiring an estimate. Each includes scheduled and interior positions once, with a separate count, exceedances, maximum and earliest worst time. A null maximum means no evidence in that group. A large estimated error warrants a denser capture.
- Missing evidence or two stationary references give `unresolved`. Disagreeing references give `reference-variable`. A stationary implementation against moving references or a limit breach gives `different`. A result of `within-limits` covers only the comparison made. All statuses have `acceptanceEligible: false`.

For a known one-way exit, run `inspectExit(frames, {ids, fromMs, toMs, maxGapMs})` on each visit. Each frame contains `{ms, present}` with stable outgoing IDs. Any order can be valid. Missing or ambiguous boundary observations give `unresolved`. Inspect `reentered`, `remaining` and `missing`. A `one-way` result covers observed frames only. Use up to 4096 IDs, 100,000 frames and two million listed identities per window.

### Plan fresh readings

For input-driven animation, declare `inputEvent` on the plan and every visit, for example `'pointerdown'`. Preserve the raw page timestamp `inputMs` of that event. The first frame may precede input, so inspect the signed `firstFrameOffsetMs`. Missing or mismatched labels under a declared event give `unresolved`. Older recordings without any event labels still run. The comparator cannot authenticate a label or detect a falsely supplied origin.

```js
import { planTimingReads } from '@matchakit/motion-fit/timing';

const result = planTimingReads(visits, plan, {
  maxExtraTimes: 8,
  reservedTimesMs: [150, 350],
  reservedMarginMs: 1,
});
console.log(result.report.status, result.requests);
```

Consider two recordings of the same quadratic motion. Both references sample at 0, 40 and 80 ms. The implementation samples at 0, 20, 60 and 80 ms. For `x = t² / 100`, the endpoints agree but interpolation creates a 4 px discrepancy. With a 2 px position limit and targets at 0 and 80 ms, all three intermediate times are worth measuring directly.

- Use only training traces. Keep held-out observations separate. A raw time matching a reservation throws before any positions are examined. The optional nonnegative margin also excludes nearby suggestions. Use the plan's clock for reservations and requests.
- Read `report` for the unchanged comparison. A missing or unusable trace blocks advice. For each pair and interval, a direct position breach suppresses interpolation advice. Other intervals can contribute up to three measured instants, ordered by excess over the position limit, then by earliest time. Each request names the side missing a direct reading and its original bracket.
- A pair interval with no common direct reading contributes to `sparseIntervals`. A zero-excess suggestion seeks coverage. When the time budget is tight, the planner keeps excesses first. It distributes spare reads across the window by picking the candidate farthest from the edges and already selected times. The edges guide selection and never create new readings. When neither side has a usable timestamp, the interval may have no suggestion. The default budget is eight distinct times, configurable from 1 to 256. Check `truncated` for omitted excesses or times.
- Rerun independent visits on a reproducible clock. Preserve original targets and all new readbacks. Live browser sampling can miss a requested time. Never relabel a readback or merge a follow-up into the original evidence. Keep held-out validation independent of the suggested times.

Frame gaps use raw elapsed timestamps and, where applicable, the separate wall clock. The same bounded arithmetic rule as the strict motion assertion handles an exact fractional cadence across the entire recording. It requires consecutive indices and a period equal to the gap budget. Irregular, quantized or very large timestamps can still produce unresolved gaps. Explicit breaks always take priority.
