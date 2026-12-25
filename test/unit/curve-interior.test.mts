import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, Part, SourceClock, SegmentedMotion } from '#motion-fit/types.js';

type Segmented = SegmentedMotion;
type StepsPart = Extract<Part, { selected: 'steps' }>;

function staircase(offset: number) {
  const progress = (ms: number) => (ms / 1000 - 0.001) / 0.4;
  const sourceClock: SourceClock = {
    delayMs: 1,
    durationMs: 400,
    offsets: [0, 0.15, 0.75, 1],
    progress: [0, progress(61), progress(301), 1],
  };
  const position = (ms: number) =>
    ms < 31 ? -25 : ms <= 61 ? 0 : ms >= 301 ? 40 : 10 * Math.floor(((progress(ms) - 0.15) / 0.6) * 4);
  const times = [0, 1, 2, 30.997, 31.003, 32, 60, 61, 62];
  for (const ms of [121, 181, 241]) times.push(ms - 1, ms - 0.003, ms + 0.003, ms + 1);
  times.push(300, 300.997, 301, 302, 350, 401);
  const samples = times.map((ms) => ({ ms, px: position(ms) + offset }));
  return { position, samples, sourceClock };
}

test('an interior staircase preserves calibrated cuts alongside a separate jump and a hold', () => {
  const { position, samples, sourceClock } = staircase(0);
  const fit = fitMotion(samples, { sourceClock });
  const plan = playback(JSON.parse(JSON.stringify(fit)));
  for (const ms of [121, 181, 241])
    for (const t of [ms - 0.00001, ms, ms + 0.00001])
      assert.equal(samplePlayback(plan, t), position(t), String(t));
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
  assert.equal(fit.acceptanceEligible, false);
});

test('keeps compact interpolation across a subpixel plateau', () => {
  const { samples, sourceClock } = staircase(-19.25);
  const fit = fitMotion(samples, { sourceClock });
  const plan = playback(fit);
  assert.ok(plan.parts.some((part) => part.css === 'steps(4, jump-none)'));
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
});

test('measured millisecond progress resolves a mixed staircase at adjacent clock ticks', () => {
  const offsets = [0, 0.1, 0.75, 1];
  const at = (ratio: number) => 2 + 303 * ratio;
  const progress = (ms: number) => (ms - 2) / 303;
  const sourceClock: SourceClock = {
    delayMs: 2,
    durationMs: 303,
    offsets,
    progress: offsets.map((ratio) => progress(at(ratio))),
  };
  const position = (ms: number) =>
    ms < 17 ? -30 : ms <= at(0.1) ? 0 : ms >= at(0.75) ? 50 : 10 * Math.floor(((progress(ms) - 0.1) / 0.65) * 5);
  const cuts = [1, 2, 3, 4].map((j) => at(0.1 + 0.65 * (j / 5)));
  const times = [0, 2, 3, 16.997, 17.003, 18, at(0.1) - 1, at(0.1), at(0.1) + 1];
  for (const ms of cuts) times.push(ms - 1, ms - 0.003, ms + 0.003, ms + 1);
  times.push(at(0.75) - 1, at(0.75) - 0.003, at(0.75), at(0.75) + 1, 305);
  const samples = times.map((ms) => ({ ms, px: position(ms) }));
  const fit = fitMotion(samples, { sourceClock });
  const plan = playback(JSON.parse(JSON.stringify(fit)));
  for (const ms of cuts) {
    const value = new Float64Array([ms]);
    const bits = new BigUint64Array(value.buffer);
    const center = bits[0];
    for (const delta of [0n, -1n, 1n]) {
      bits[0] = center + delta;
      assert.equal(samplePlayback(plan, value[0]), position(value[0]), String(value[0]));
    }
  }
  assert.equal(fit.acceptanceEligible, false);
});

test('a measured ten-step leg retains every integer level at source-clock crossings', () => {
  const progress = (ms: number) => (ms / 1000 - 0.001) / 0.4;
  const sourceClock: SourceClock = {
    delayMs: 1,
    durationMs: 400,
    offsets: [0, 0.15, 0.75, 1],
    progress: [0, progress(61), progress(301), 1],
  };
  const position = (ms: number) =>
    ms < 31 ? 27 : ms <= 61 ? 0 : ms >= 301 ? -90 : 0 - 9 * Math.floor(((progress(ms) - 0.15) / 0.6) * 10);
  const times = [0, 1, 2, 30.997, 31.003, 32, 60, 61, 62];
  const cuts = Array.from({ length: 9 }, (_, i) => 61 + 24 * (i + 1));
  for (const ms of cuts) times.push(ms - 1, ms - 0.003, ms + 0.003, ms + 1);
  times.push(300, 300.997, 301, 302, 350, 401);
  const samples = times.map((ms) => ({ ms, px: position(ms) }));
  const fit = fitMotion(samples, { sourceClock });
  const plan = playback(JSON.parse(JSON.stringify(fit)));
  for (const ms of cuts) assert.equal(samplePlayback(plan, ms), position(ms), String(ms));
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
  assert.equal(fit.acceptanceEligible, false);
});

function fractionalTrack() {
  const { samples, sourceClock } = staircase(0);
  const measured = (px: number) => Math.fround(50 + (px / 40) * (Math.fround(100.1) - 50));
  for (const row of samples) row.px = measured(row.px);
  return { samples, sourceClock, measured };
}

test('preserves repeated measured positions for fractional step heights', () => {
  const { samples, sourceClock, measured } = fractionalTrack();
  const fit = fitMotion(samples, { sourceClock });
  const plan = playback(JSON.parse(JSON.stringify(fit)));
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
  assert.equal(samplePlayback(plan, 181), measured(10));
});

test('rejects missing, inconsistent or reordered recorded levels', () => {
  const { samples, sourceClock } = fractionalTrack();
  const fit = fitMotion(samples, { sourceClock });
  const steps = ((fit.segments as Segmented).parts.find((part) => (part as StepsPart).steps?.sourceLevelsPx) as StepsPart).steps;
  const levels = steps.sourceLevelsPx!;
  for (const invalid of [[], levels.slice(1), [...levels].reverse(), [NaN, ...levels.slice(1)]]) {
    steps.sourceLevelsPx = invalid;
    assert.throws(() => playback(fit), /source step/);
  }
  steps.sourceLevelsPx = levels;
  delete steps.sourceCutsMs;
  assert.throws(() => playback(fit), /source step levels without cuts/);
});

test('retains compact interpolation for unequal steps and noisy readings', () => {
  for (const jitter of [false, true]) {
    const { samples, sourceClock } = staircase(0);
    for (const row of samples) {
      if (row.px === 20 && (!jitter || row.ms === 182)) row.px += 0.001;
    }
    const fit = fitMotion(samples, { sourceClock });
    assert.ok(playback(fit).parts.some((part) => part.css === 'steps(4, jump-none)'));
    assert.equal(fit.acceptanceEligible, false);
  }
});

function sharedMarkers(count: number, offset = 0) {
  const offsets = [0, 0.2, 0.75, 1];
  const sourceClock: SourceClock = { delayMs: 1, durationMs: 500, offsets, progress: offsets };
  const times = [0, 1, 2, 50.997, 51.003, 52, 100, 101, 102];
  const cuts = Array.from({ length: count - 1 }, (_, j) => 101 + 275 * ((j + 1) / count));
  for (const ms of cuts) times.push(ms - 1, ms - 0.003, ms + 0.003, ms + 1);
  times.push(375, 375.997, 376, 377, 501);
  const at = (t: number) => {
    if (t < 0.1) return offset - 30;
    if (t <= 0.2) return offset;
    if (t >= 0.75) return offset + 10 * count;
    return offset + 10 * Math.floor(((t - 0.2) / 0.55) * count);
  };
  const seconds = (ms: number) => (ms / 1000 - 0.001) / 0.5;
  const millis = (ms: number) => (ms - 1) / 500;
  const samples = times.map((ms) => ({ ms, px: at(seconds(ms)) }));
  const afterMs = 1.0010001;
  const activation = { beforeMs: 1.0009999, afterMs, progress: seconds(afterMs) };
  return { sourceClock, samples, cuts, seconds, millis, at, activation };
}

test('activation progress distinguishes the timebase when all keyframe ratios coincide', () => {
  const { sourceClock, samples, cuts, seconds, millis, at, activation } = sharedMarkers(6);
  const compact = (fit: MotionFit) => playback(fit).parts.some((p) => p.css === 'steps(6, jump-none)');
  assert.ok(compact(fitMotion(samples, { sourceClock })));
  sourceClock.activation = { ...activation, progress: millis(activation.afterMs) };
  assert.ok(compact(fitMotion(samples, { sourceClock })));
  sourceClock.activation = activation;
  const fit = fitMotion(samples, { sourceClock });
  const plan = playback(fit);
  for (const ms of cuts) assert.equal(samplePlayback(plan, ms), at(seconds(ms)), String(ms));
  assert.equal(fit.acceptanceEligible, false);
});

test('keeps the measured grid when both transform endpoints were stored at single precision', () => {
  const { samples, sourceClock } = staircase(0);
  for (const row of samples) row.px = Math.fround(3.141 + (row.px / 40) * (100.1 - 3.141));
  const fit = fitMotion(samples, { sourceClock });
  const plan = playback(JSON.parse(JSON.stringify(fit)));
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
  assert.equal(samplePlayback(plan, 181), samples.find((row) => row.ms === 122)!.px);
  for (const row of samples) if (row.ms > 121 && row.ms < 181) row.px = Math.fround(row.px + 0.0001);
  const perturbed = fitMotion(samples, { sourceClock });
  assert.ok(playback(perturbed).parts.some((part) => part.css === 'steps(4, jump-none)'));
});

test('a second equal jump at the endpoint supports a measured two-step clock', () => {
  const { sourceClock } = staircase(0);
  const samples = [
    [0, -30], [1, -30], [2, -30], [30.997, -30], [31.003, 0],
    [32, 0], [60, 0], [61, 0], [62, 0], [180, 0], [180.997, 0],
    [181.003, 10], [182, 10], [300, 10], [300.997, 10],
    [301, 20], [302, 20], [350, 20], [401, 20],
  ].map(([ms, px]) => ({ ms, px }));
  const plan = playback(fitMotion(samples, { sourceClock }));
  assert.equal(samplePlayback(plan, 181), 0);
  assert.equal(samplePlayback(plan, 181.000001), 10);
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
});

test('reports when step clocks agree on observations but disagree between them', () => {
  const { sourceClock, samples, seconds, millis, at, activation } = sharedMarkers(11);
  for (const { ms, px } of samples) assert.equal(px, at(millis(ms)));
  const fit = fitMotion(samples, { sourceClock });
  const warnings = fit.sourceTiming!.stepClockAmbiguity;
  assert.ok(warnings?.length);
  for (const { earliestMs, latestMs, spreadPx } of warnings!) {
    const spread = (ms: number) => {
      const values = [at(seconds(ms)), at(millis(ms)), samplePlayback(playback(fit), ms)];
      return Math.max(...values) - Math.min(...values);
    };
    assert.equal(spread(earliestMs), spreadPx);
    assert.equal(spread(latestMs), 0);
    assert.ok(!samples.some(({ ms }) => earliestMs <= ms && ms < latestMs));
  }
  sourceClock.activation = activation;
  assert.equal(fitMotion(samples, { sourceClock }).sourceTiming!.stepClockAmbiguity, undefined);
});

test('activation alone leaves a small translation interpolated', () => {
  const { sourceClock, samples, activation } = sharedMarkers(6, -18.8349609375);
  sourceClock.activation = activation;
  const plan = playback(fitMotion(samples, { sourceClock }));
  assert.ok(plan.parts.some((p) => p.css === 'steps(6, jump-none)'));
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
});

test('an interior hold cannot hide an invalid one-step easing', () => {
  const { samples, sourceClock } = staircase(0);
  const fit = fitMotion(samples, { sourceClock });
  const part = (fit.segments as Segmented).parts.find((p) => (p as StepsPart).steps?.count === 1) as StepsPart;
  assert.equal(part.steps.css, 'steps(1, end)');
  const original = playback(fit);
  part.steps.css = 'steps( 1 , end )';
  const spaced = playback(fit);
  for (const { ms } of samples) assert.equal(samplePlayback(spaced, ms), samplePlayback(original, ms));
  for (const invalid of ['steps(01, end)', 'steps(0, end)', 'steps(1, start)', 'steps(1, end) extra']) {
    part.steps.css = invalid;
    assert.throws(() => playback(fit), RangeError);
  }
});
