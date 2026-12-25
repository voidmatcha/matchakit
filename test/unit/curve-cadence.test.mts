import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { SeekableResult, StepsFit, Insufficient, Validation } from '#motion-fit/types.js';

type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;
type Stepped = Exclude<StepsFit, Insufficient>;
type Variation = Extract<NonNullable<SeekableResult['stationary']>, { status: 'variation-observed' }>;

const expectedTimesMs = Array.from({ length: 25 }, (_, i) => i * 10);
const sourceClock = { delayMs: 0, durationMs: 240, offsets: [0, 1], progress: [0, 1] };
const seek = (fn: (ms: number) => number, maxSamples = 255) =>
  fitSeekableMotion({
    expectedTimesMs,
    sourceClock,
    maxSamples,
    measure: (ms) => ({ ms, px: fn(ms) }),
  });

test('off-cadence observations expose periodic errors without fitting the extra checks', async () => {
  const line = (ms: number) => 30 - ms;
  const limited = await seek(line, 49);
  const control = await seek(line, 65);
  assert.equal(control.status, 'within-budget');
  for (const cycles of [1, 2, 4, 8]) {
    const position = (ms: number) => line(ms) + 4 * Math.sin((cycles * Math.PI * ms) / 5);
    const result = await seek(position, 65);
    assert.equal(result.status, 'over-budget');
    assert(result.reserved.comparison!.maxErrorPx < 1e-9);
    assert.deepEqual(result.schedule, control.schedule);
    assert.deepEqual(result.schedule.fit, expectedTimesMs);
    assert.deepEqual(result.reserved.timesMs, limited.schedule.holdout);
    assert(result.reserved.timesMs.every((ms) => result.schedule.holdout.includes(ms)));
    const { holdout, ...fit } = result.fit;
    const { holdout: previous, ...original } = (await seek(position, 49)).fit;
    assert.deepEqual(fit, original);
    assert(holdout.comparison!.maxErrorPx > 0.5);
    assert.equal(previous.status, 'within-budget');
    assert.equal(result.requestsMs.length, new Set(result.requestsMs).size);
  }
});

test('off-cadence checks respect the last spare read and reveal a false rest pose', async () => {
  const pulse = (ms: number) => (ms % 5 === 0 ? 0 : 7);
  const limited = await seek(pulse, 49);
  assert.equal(limited.stationary!.status, 'constant-samples');
  const extra = await seek(pulse, 50);
  assert.equal(extra.requestsMs.length, 50);
  assert.equal(extra.status, 'no-fit');
  assert.equal(extra.stationary!.status, 'variation-observed');
  assert.equal((extra.stationary as Variation).firstChange.px, 7);
  assert.deepEqual(extra.training, limited.training);
});

test('mixed sides of an equal-step clock retain plateau support across omissions', async () => {
  for (const direction of [-1, 1]) {
    const count = 37;
    const durationMs = count * 10;
    const step = (ms: number) => direction * 10 * Math.floor(((ms / 1000) / (durationMs / 1000)) * count);
    const result = await fitSeekableMotion({
      expectedTimesMs: Array.from({ length: count + 1 }, (_, i) => i * 10),
      sourceClock: { ...sourceClock, durationMs },
      maxSamples: 1024,
      measure: (ms) => ({ ms, px: step(ms) }),
    });
    assert.equal(result.status, 'within-budget');
    assert((result.fit.sourceTiming!.validation as Scored).folds.every((f) => f.maxErrorPx <= 0.5));
    assert(result.reserved.timesMs.every((t) => result.schedule.holdout.includes(t)));
    assert(result.requestsMs.length <= 1024);
    assert.equal(result.requestsMs.length, new Set(result.requestsMs).size);
  }
});

test('on a regular clock, a first-cut read distinguishes a ramp from exact steps', async () => {
  const position = (ms: number) => -10 * Math.floor(ms / 10);
  const tight = await seek(position, 65);
  assert.equal(tight.status, 'over-budget');
  const full = await seek(position);
  assert.equal(full.status, 'within-budget');
  const plan = playback(full.fit);
  for (let i = 1; i < 24; i++)
    for (const delta of [-0.00001, 0, 0.00001]) {
      const ms = 10 * i + delta;
      assert.equal(samplePlayback(plan, ms), position(ms));
    }
  const ramp = await seek((ms) => -ms);
  assert.equal(ramp.status, 'within-budget');
  assert.equal(ramp.supportTimesMs!.length, 1);
  assert.equal(ramp.supportTimesMs![0], full.supportTimesMs![0]);
  assert(ramp.training.some(({ ms, px }) => ms === ramp.supportTimesMs![0] && px === -ms));
  assert.deepEqual(ramp.reserved.timesMs, full.reserved.timesMs);
  assert(full.requestsMs.length <= 255);
});

test('small perturbations of evenly spaced positions do not justify guessing a step grid', async () => {
  const result = await seek((ms) => -10 * Math.floor(ms / 10) + 0.00001 * Math.sin(ms));
  assert.equal(result.status, 'over-budget');
  assert.deepEqual(result.schedule.fit, expectedTimesMs);
  assert.deepEqual(result.supportTimesMs, []);
});

test('irregular seeds retain independent cut checks when two clocks agree on the plateaus', async () => {
  const period = 11.35;
  const count = 16;
  const durationMs = count * period;
  const seeds = [
    0,
    ...Array.from({ length: count - 1 }, (_, i) => (i + 1 + 0.13 * Math.sin(1.39 * i + 2)) * period),
    durationMs,
  ];
  const run = (level: (ms: number) => number) =>
    fitSeekableMotion({
      expectedTimesMs: seeds,
      sourceClock: { ...sourceClock, durationMs },
      maxSamples: 512,
      measure: (ms) => ({ ms, px: -5 * Math.floor(level(ms)) }),
    });
  const seconds = await run((ms) => (ms / 1000 / (durationMs / 1000)) * count);
  const direct = await run((ms) => ms / period);
  assert.equal(seconds.status, 'within-budget');
  assert.equal(direct.status, 'over-budget');
  assert.equal(direct.fit.holdout.comparison!.maxErrorPx, 5);
  assert.deepEqual(direct.training, seconds.training);
  assert.deepEqual(direct.schedule, seconds.schedule);
  assert.deepEqual(direct.fit.sourceTiming!.validation, seconds.fit.sourceTiming!.validation);
  for (let i = 1; i < count; i++) assert(direct.schedule.holdout.includes(i * period));
  assert(direct.requestsMs.length <= 512);
  assert.equal(new Set(direct.requestsMs).size, direct.requestsMs.length);
});

test('independent checks on both sides of a short grid expose displaced jumps', async () => {
  for (const sign of [-1, 1]) {
    const run = (shift: number) =>
      fitSeekableMotion({
        expectedTimesMs: [0, 11, 21, 30],
        sourceClock: { ...sourceClock, durationMs: 30 },
        maxSamples: 150,
        measure: (ms) => ({
          ms,
          px: sign * 5 * (ms === 30 ? 3 : Math.floor((ms / 10) * (1 + shift))),
        }),
      });
    const exact = await run(0);
    assert.equal(exact.status, 'within-budget');
    for (const shift of [-0.0001, 0.0001]) {
      const result = await run(shift);
      assert.equal(result.status, 'over-budget');
      assert.equal(result.reserved.comparison!.maxErrorPx, 0);
      assert.deepEqual(result.reserved.timesMs, exact.reserved.timesMs);
      assert.equal(new Set(result.requestsMs).size, result.requestsMs.length);
      assert(result.requestsMs.length <= 150);
    }
  }
});

test('a supported seconds clock can disagree with millisecond division on a regular staircase', async () => {
  for (const sign of [-1, 1]) {
    const durationMs = 490;
    const step = (ms: number) => sign * 10 * Math.floor((ms / 1000 / (durationMs / 1000)) * 49);
    const run = (fn: (ms: number) => number, maxSamples: number) =>
      fitSeekableMotion({
        expectedTimesMs: Array.from({ length: 50 }, (_, i) => i * 10),
        sourceClock: { ...sourceClock, durationMs },
        maxSamples,
        measure: (ms) => ({ ms, px: fn(ms) }),
      });
    const limited = await run(step, 115);
    const result = await run(step, 512);
    assert.equal(limited.status, 'over-budget');
    assert.equal(result.status, 'within-budget');
    assert.equal((result.fit.steps as Stepped).clock, 'seconds');
    assert((result.fit.validation as Scored).folds.every((f) => f.maxErrorPx <= 0.5));
    assert((result.fit.sourceTiming!.validation as Scored).folds.every((f) => f.maxErrorPx <= 0.5));
    const plan = playback(result.fit);
    for (let i = 1; i < 49; i++)
      for (const delta of [-0.00001, 0, 0.00001]) {
        const ms = i * 10 + delta;
        assert.equal(samplePlayback(plan, ms), step(ms));
      }
    for (const kind of ['fit', 'holdout'] as const)
      assert(limited.schedule[kind].every((t) => result.schedule[kind].includes(t)));
    const ramp = await run((t) => sign * t, 512);
    assert.equal(ramp.status, 'within-budget');
    assert.equal(ramp.fit.selected, 'linear');
    assert(ramp.supportTimesMs!.length <= 1);
  }
});

test('a period division that disagrees at unobserved cuts remains ambiguous', () => {
  const period = 7.59;
  const position = (t: number) => 7 * Math.floor(t / period);
  const times = [0];
  const omitted = [7 * period, 14 * period];
  for (let i = 1; i <= 18; i++) {
    const t = i * period;
    times.push(t - 0.002, t - 0.001);
    if (!omitted.includes(t)) times.push(t);
    if (i < 18) times.push(t + 0.001, t + 0.002);
  }
  const samples = times.map((ms) => ({ ms, px: position(ms) }));
  const fit = fitMotion(samples);
  assert.equal(fit.validation.status, 'unstable');
  assert(fit.validation.reasons.includes('unresolved-step-time'));
  assert.equal(fit.sampleCount, samples.length);
  const plan = playback(fit);
  for (const ms of omitted) assert.equal(samplePlayback(plan, ms), position(ms));
});

test('identical observed levels can leave a whole jump uncertain on a fractional clock', () => {
  const period = 13.33;
  const durationMs = 5 * period;
  const times = [0];
  for (let i = 1; i <= 5; i++)
    times.push((i - 0.9) * period, (i - 0.1) * period);
  times.push(durationMs);
  for (const sign of [-1, 1]) {
    const position = (ms: number) => sign * 7 * Math.floor(ms / period);
    const rows = times.map((ms) => ({ ms, px: position(ms) }));
    const options = { sourceClock: { ...sourceClock, durationMs } };
    const fit = fitMotion(rows, options);
    assert.equal(fit.selected, 'steps');
    const cuts = fit.stepClockAmbiguity;
    assert(cuts?.length);
    const plan = playback(fit);
    for (const ms of [period, 2 * period, 4 * period]) {
      assert.equal(Math.abs(samplePlayback(plan, ms) - position(ms)), 7);
      assert(cuts.some((c) => c.earliestMs <= ms && ms < c.latestMs && c.spreadPx === 7));
    }
    for (const { earliestMs, latestMs } of cuts) {
      assert(earliestMs < latestMs);
      assert(!times.some((ms) => ms >= earliestMs && ms < latestMs));
    }
    const holdout = [period, 2 * period].map((ms) => ({ ms, px: position(ms) }));
    const checked = fitMotion(rows, { ...options, holdout });
    assert.deepEqual(checked.stepClockAmbiguity, cuts);
    assert.equal(checked.holdout!.status, 'over-budget');
    assert.deepEqual(checked.validation, fit.validation);
    assert.equal(checked.acceptanceEligible, false);
  }
});

test('jump-none ambiguity uses elapsed time and the number of actual jumps', () => {
  function fit(period: number) {
    const times = [0];
    for (let i = 0; i < 5; i++) times.push((i + 0.1) * period, (i + 0.9) * period);
    times.push(5 * period);
    return fitMotion(times.map((t) => ({ ms: 10000 + t, px: -7 * Math.min(4, Math.floor(t / period)) })));
  }
  const exact = fit(16);
  assert.equal((exact.steps as Stepped).css, 'steps(5, jump-none)');
  assert.equal(exact.stepClockAmbiguity, undefined);
  const shifted = fit(13.33);
  assert.equal((shifted.steps as Stepped).css, 'steps(5, jump-none)');
  assert(shifted.stepClockAmbiguity?.length);
  for (const { index, earliestMs, latestMs, spreadPx } of shifted.stepClockAmbiguity) {
    assert(index > 0 && index < 5);
    assert(0 < earliestMs && earliestMs < latestMs && latestMs < shifted.durationMs);
    assert.equal(spreadPx, 7);
  }
});

test('unmarked straight and stationary samples also need off-cadence validation', async () => {
  for (const origin of [0, 2 ** 31]) {
    const clock = expectedTimesMs.map((t) => t + origin);
    for (const slope of [-1, 0, 1]) {
      const run = (spare: number, amplitude: number) =>
        fitSeekableMotion({
          expectedTimesMs: clock,
          maxSamples: 49 + spare,
          measure(ms) {
            const t = ms - origin;
            return { ms, px: slope * t + amplitude * Math.sin(Math.PI * (t % 5) / 5) };
          },
        });
      const base = await run(0, 3);
      assert.equal(base.status, slope ? 'within-budget' : 'no-fit');
      if (!slope) assert.equal(base.stationary!.status, 'constant-samples');
      for (const spare of [1, 7, 16, 20]) {
        const extra = await run(spare, 3);
        const line = await run(spare, 0);
        assert.equal(extra.status, slope ? 'over-budget' : 'no-fit');
        assert.equal(line.status, slope ? 'within-budget' : 'no-fit');
        if (!slope) {
          assert.equal(extra.stationary!.status, 'variation-observed');
          assert.equal(line.stationary!.status, 'constant-samples');
        }
        assert.deepEqual(extra.training, base.training);
        assert.deepEqual(extra.reserved, base.reserved);
        assert.deepEqual(extra.fit.validation, base.fit.validation);
        assert.deepEqual(extra.requestsMs, line.requestsMs);
        assert.deepEqual(extra.requestsMs, clock.concat(extra.schedule.holdout));
        assert.equal(new Set(extra.requestsMs).size, 49 + Math.min(spare, 16));
      }
    }
  }
});

test('adding spare reads retains earlier off-cadence checks on a fixed ordinary clock', async () => {
  for (const size of [7, 13, 24]) {
    const clock = Array.from({ length: size + 1 }, (_, i) => 12.5 * i);
    let previous: number[] = [];
    for (let spare = 0; spare <= 16; spare++) {
      const r = await fitSeekableMotion({
        expectedTimesMs: clock,
        maxSamples: 2 * size + 1 + spare,
        measure: (ms) => ({ ms, px: 19 }),
      });
      assert(previous.every((ms) => r.requestsMs.includes(ms)));
      previous = r.requestsMs;
    }
  }
});

test('subpixel level changes can evade every midpoint and internal fold', async () => {
  const times = Array.from({ length: 19 }, (_, i) => i * 10);
  for (const direction of [-1, 1]) {
    const run = (maxSamples: number) =>
      fitSeekableMotion({
        expectedTimesMs: times,
        maxSamples,
        measure(ms) {
          const level = Math.max(0, Math.min(5, Math.floor((ms - 4) / 36) + 1));
          return { ms, px: direction * 0.625 * level };
        },
      });
    const base = await run(37);
    const checked = await run(53);
    assert.equal(base.status, 'within-budget');
    assert.equal(base.fit.validation.status, 'stable');
    assert.equal(checked.status, 'over-budget');
    assert.deepEqual(checked.reserved, base.reserved);
    assert.deepEqual(checked.training, base.training);
    assert.deepEqual(checked.fit.validation, base.fit.validation);
    assert(checked.requestsMs.length <= 53);
    assert.equal(new Set(checked.requestsMs).size, checked.requestsMs.length);
    assert.deepEqual(checked.requestsMs, times.concat(checked.schedule.holdout));
  }
});

test('plateau checks spend spare reads in pairs without losing earlier checks', async () => {
  for (const origin of [0, 2 ** 31]) {
    const times = Array.from({ length: 25 }, (_, i) => origin + i * 10);
    let previous: number[] = [];
    for (let spare = 0; spare <= 17; spare++) {
      const r = await fitSeekableMotion({
        expectedTimesMs: times,
        maxSamples: 49 + spare,
        measure: (ms) => ({ ms, px: Math.floor((ms - origin) / 20) ** 2 / 24 }),
      });
      assert(previous.every((ms) => r.requestsMs.includes(ms)));
      assert.equal(new Set(r.requestsMs).size, 49 + 2 * Math.floor(spare / 2));
      assert.deepEqual(r.requestsMs, times.concat(r.schedule.holdout));
      previous = r.requestsMs;
    }
  }
});
