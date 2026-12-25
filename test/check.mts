import { fitLinear, assertMotion, type Sample } from '@matchakit/motion-fit';
import { compareMotion } from '@matchakit/motion-fit/compare';
import { probeMotion } from '@matchakit/motion-fit/probe';
import { assertMotion as subAssert } from '@matchakit/motion-fit/assert';
import { inspectCaptureTiming } from '@matchakit/capture-ready';
const samples: Sample[] = [
  { ms: 0, px: 0 },
  { ms: 1, px: 1 },
  { ms: 2, px: 2 },
];
fitLinear(samples);
compareMotion(samples, samples);
assertMotion(samples, samples, { maxErrorPx: 0 });
subAssert(samples, samples, { maxErrorPx: 0 });
inspectCaptureTiming({ requestedMs: 0, beforeMs: 1, afterMs: 2, earlyMs: 1, lateMs: 3 });
void probeMotion;
import * as publicProbe from '@matchakit/motion-fit/probe';
// @ts-expect-error Internal validation must remain private.
void publicProbe.checkKeys;
// @ts-expect-error Internal sampling helpers must remain private.
void publicProbe.seedClock;
import { fitMotion, explainFit } from '@matchakit/motion-fit';
import { inspectCapture, type CapturePage } from '@matchakit/capture-ready';
const result = explainFit(fitMotion(samples));
const diagnosticOnly: false = result.acceptanceEligible;
declare const page: CapturePage;
inspectCapture(page, { selector: '.hero' });
// @ts-expect-error Observations cannot be promoted to verified clone acceptance.
const verified: true = result.acceptanceEligible;
// @ts-expect-error The caller must give an explicit target selector.
inspectCapture(page, {});

import { planMotionReads, type MotionReadPlan } from '@matchakit/motion-fit';
const reads: MotionReadPlan = planMotionReads(samples, { seekable: true, reservedTimesMs: [0.5] });
const neverEligible: false = reads.acceptanceEligible;
// @ts-expect-error Only the independent schedule, never holdout positions.
planMotionReads(samples, { holdout: samples });
// @ts-expect-error Planned times are immutable.
reads.additionalTimesMs.push(100);

import { fitFrameDecay, projectFrameDecay, observeInputFrames } from '@matchakit/motion-fit';
const decay = fitFrameDecay(samples.map((row, frame) => ({ ...row, frame })));
if (decay.status === 'candidate') decay.sampleFrame(2);
// @ts-expect-error The frame index must be supplied independently of elapsed time.
fitFrameDecay(samples);
void observeInputFrames('wheel', () => [{ key: 'x', node: { isConnected: true }, value: 0 }]).then(run => {
  if (run.action.type === 'wheel' && run.previousRafMs !== null)
    projectFrameDecay(run.frames.map(r => r.rafMs), {
      startPx: 0, targetPx: run.action.deltaY, fraction: 0.1,
      clock: { previousRafMs: run.previousRafMs, intervalMs: 16.667, maxDeltaMs: 50 },
    });
});


import { projectWheelScroll, fitScrollLayer, projectScrollLayer, type WheelRule, type ScrollLayerRow } from '@matchakit/motion-fit';
const wheelRule: WheelRule = { wheelMultiplier: 1, roundTarget: true, lerp: 0.1 };
const wheelProjection = projectWheelScroll([0, 16, 16, 32] as const, {
  startPx: 0, targetPx: 0, limitPx: 1000, deltaY: 200, previousMs: 0,
}, wheelRule);
const scrollEligible: false = wheelProjection.acceptanceEligible;
// @ts-expect-error A duration rule and a decay rate cannot be mixed.
const mixedWheelRule: WheelRule = { ...wheelRule, durationMs: 1000, samples: [0, 1] };
// @ts-expect-error The predicted positions preserve observation order and are immutable.
wheelProjection.positions.push(90);
const layerRows: readonly ScrollLayerRow[] = [
  { scrollPx: 0, box: [0, 100, 40, 20] },
  { scrollPx: 100, box: [0, 0, 40, 20] },
];
const scrollLayer = fitScrollLayer(layerRows, [...layerRows].reverse());
const projectedBoxes = projectScrollLayer(scrollLayer, 'up', wheelProjection.positions);
const maybeBox: readonly [number, number, number, number] | null = projectedBoxes.boxes[0];
const layerEligible: false = projectedBoxes.acceptanceEligible;
// @ts-expect-error The direction must match a recorded wheel direction.
projectScrollLayer(scrollLayer, 'left', [0]);
// @ts-expect-error Missing geometry cannot be treated as an observed rectangle.
const observedBox: readonly [number, number, number, number] = projectedBoxes.boxes[0];


import { projectScrollTween } from '@matchakit/motion-fit';
const tweenFrames = [{ ms: 0, scrollPx: 11 }, { ms: 25, scrollPx: 11 }] as const;
const tweenState = { startPx: 0, scrollPx: 0 };
const tweenRule = { targetPx: 100, durationMs: 100, thresholdPx: 10, ease: 'power3.out', repeat: true } as const;
const tweenProjection = projectScrollTween(tweenFrames, tweenState, tweenRule);
const tweenEligible: false = tweenProjection.acceptanceEligible;
const finalTrigger: number = tweenProjection.lastTriggerPx;
const tweenSettled: boolean = tweenProjection.settled;
// @ts-expect-error Trigger indices are immutable observations.
tweenProjection.triggerIndices.push(1);
// @ts-expect-error Boundary restarts are only supported for one-shot rules.
projectScrollTween(tweenFrames, tweenState, { ...tweenRule, restartAtPx: 5 });
// @ts-expect-error The easing must be a supported source rule.
projectScrollTween(tweenFrames, tweenState, { ...tweenRule, ease: 'auto' });
projectScrollTween(tweenFrames, tweenState, { ...tweenRule, repeat: false, restartAtPx: 5 });


import { projectScrollScrub, type ScrollEase } from '@matchakit/motion-fit';
const sourceExpo: ScrollEase = 'expo.out';
const scrubProjection = projectScrollScrub(tweenFrames, 0, {
  startPx: 10, endPx: 110, durationMs: 100, ease: sourceExpo,
});
const scrubEligible: false = scrubProjection.acceptanceEligible;
const scrubSettled: boolean = scrubProjection.settled;
// @ts-expect-error Projected progress is immutable.
scrubProjection.progress.push(1);
// @ts-expect-error A source curve must use a supported easing definition.
const unknownScrollEase: ScrollEase = 'expo.in';
projectScrollTween(tweenFrames, tweenState, { ...tweenRule, ease: sourceExpo });


import {
  readEffectClock, replayScrollDelivery, fitScrollLeg, fitScrollInertia, projectScrollInertia,
  compareScrollLayers, compareScrollRepeats, inspectScrollPhases,
  type ScrollCapture, type ScrollPhaseCapture, type ScrollTrialPlan, type ScrollInertiaTrial,
} from '@matchakit/motion-fit';
const effectClock = readEffectClock({ currentTime: 20, effect: { getComputedTiming: () => ({ duration: 40 }) } });
if (effectClock.status === 'measured') {
  const localFraction: number = effectClock.fraction;
} else {
  const missingFraction: null = effectClock.fraction;
}
const oneWay = fitScrollLeg('down', layerRows, [...layerRows]);
if (oneWay.model) projectScrollLayer(oneWay.model, 'down', [0, 1]);
// @ts-expect-error A rejected leg cannot be projected without narrowing its nullable model.
projectScrollLayer(oneWay.model, 'down', [0]);
// @ts-expect-error Only measured wheel directions are supported.
fitScrollLeg('left', layerRows, layerRows);
declare const reportPlan: ScrollTrialPlan;
declare const measuredCapture: ScrollCapture;
declare const phaseCapture: ScrollPhaseCapture;
declare const inertiaTrials: readonly ScrollInertiaTrial[];
const inertiaModel = fitScrollInertia(inertiaTrials);
const inertiaBoxes = projectScrollInertia(inertiaModel, [{ ms: 0, scrollPx: 0 }]);
const maybeInertiaBox: readonly [number, number, number, number] | null = inertiaBoxes.boxes[0];
const inertiaNotIndependent: false = inertiaModel.validation.independent;
// @ts-expect-error Measured inertia support cannot be mutated by a consumer.
inertiaModel.knots.push(100);
const scrollReport = compareScrollLayers({ plan: reportPlan, reference: measuredCapture, candidate: measuredCapture });
const repeatReport = compareScrollRepeats({ plan: reportPlan, captures: [measuredCapture, null] });
const phaseReport = inspectScrollPhases({ plan: reportPlan, holdMs: 56, capture: phaseCapture });
const phaseNeverVisual: 'unmeasured' = phaseReport.visual;
const replay = replayScrollDelivery({
  inputMs: 0, timesMs: [16], offsetsPx: [0, 1], paired: true,
  marks: phaseCapture.marks, events: phaseCapture.events, follow: phaseCapture.follow,
});
if (replay.status === 'replayed') {
  const callbackOffsets: number[] = replay.callback;
} else {
  const unavailableOffsets: null = replay.callback;
}
// @ts-expect-error Reports never certify rendered clone acceptance.
const scrollReportAccepted: true = scrollReport.acceptanceEligible;

import { compareTimedMotion, inspectExit, planTimingReads, type TimingPlan } from '@matchakit/motion-fit/timing';
const comparisonPlan = {
  clock: 'input', targetsMs: [0, 20], maxGapMs: 20,
  limits: { position: 1, speed: 3, path: 1 },
} as const satisfies TimingPlan;
const advice = planTimingReads({}, {...comparisonPlan, inputEvent:'pointerdown'},
  {maxExtraTimes:4, reservedTimesMs:[10], reservedMarginMs:1});
const requestedTime: number | undefined = advice.requests.at(0)?.ms;
const partial = compareTimedMotion({ ref: null }, comparisonPlan);
const interiorMs: number | undefined = partial.pairs['ref-impl'].interior.worst?.ms;
const diagnostic: false = partial.acceptanceEligible;
const exit = inspectExit([{ms: 0, present: null}], { ids: ['a'], fromMs: 0, toMs: 20, maxGapMs: 20 });
const eligible: false = exit.acceptanceEligible;
// @ts-expect-error A wall clock must declare its drift allowance.
compareTimedMotion({}, { ...comparisonPlan, clock: 'wall' });
// @ts-expect-error A diagnostic cannot be used as an acceptance signal.
const passed: true = partial.acceptanceEligible;

import { recordMotion } from '@matchakit/motion-fit/playwright';
declare const motionLocator: import('@matchakit/motion-fit/playwright').MotionLocator;
const recorded: Promise<Sample[]> = recordMotion(motionLocator, { expectedTimesMs: [0, 50, 100], axis: 'y' });
void recorded.then((rows) => assertMotion(rows, rows, { maxErrorPx: 0 }));
// @ts-expect-error The planned times are required.
recordMotion(motionLocator, {});
