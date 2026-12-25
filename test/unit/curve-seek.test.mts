import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitMotion,
  fitSeekableMotion,
  playback,
  samplePlayback,
} from '@matchakit/motion-fit';
import { contradictsCubic } from '#motion-fit/cubic.js';
import type { ObservedHold, SeekReading, SeekableResult, StepsFit, Validation, SegmentedMotion } from '@matchakit/motion-fit';
type Segmented = SegmentedMotion;
type Fitted = Exclude<StepsFit, { status: 'insufficient' }>;
type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;
type Measured = Extract<SeekableResult['joinProbes'][number], { status: 'measured' }>;

const clock = Array.from({ length: 51 }, (_, i) => 113 + i * 20);
const options = (fn: (ms: number) => number, maxSamples = 101) => ({
  expectedTimesMs: clock,
  maxSamples,
  measure: (ms: number) => ({ ms, px: fn(ms) }),
});

test('an independent seek that changes the subject invalidates the track', async () => {
  const spec = options((ms: number) => ms / 10);
  const stable = await fitSeekableMotion({
    ...spec, measure: (ms: number) => ({ ...spec.measure(ms), subjectKey: 'item' }),
  });
  assert.deepEqual(stable, await fitSeekableMotion(spec));
  await assert.rejects(fitSeekableMotion({
    ...spec,
    measure: (ms: number) => ({ ...spec.measure(ms), subjectKey: clock.includes(ms) ? 'item' : 'other' }),
  }), /subjectKey/);
});

test('fresh midpoints contradict a stable fit without changing it or its clock', async () => {
  const line = (ms: number) => (ms - 113) * 0.1;
  const a = await fitSeekableMotion(options(line));
  const b = await fitSeekableMotion(options((ms: number) => line(ms) + Math.max(0, 1 - Math.abs(ms - 223) / 3) * 8));
  assert.equal(a.status, 'within-budget');
  assert.equal(b.status, 'over-budget');
  assert.equal(b.fit.validation.status, 'stable');
  assert.equal(b.fit.holdout.comparison!.worstMs, 223);
  assert.equal(b.fit.holdout.comparison!.maxErrorPx, 8);
  assert.equal(b.fit.holdout.scheduleChecked, true);
  assert.equal(b.acceptanceEligible, false);
  assert.equal(b.requestsMs.length, 101);
  assert.deepEqual(b.requestsMs, [...clock, ...clock.slice(1).map((ms: number) => ms - 10)]);
  assert.deepEqual(a.training, b.training);
  const { holdout, ...model } = b.fit;
  assert.deepEqual(model, fitMotion(a.training));
  const flat = await fitSeekableMotion(options(() => 3));
  assert.equal(flat.status, 'no-fit');
});

test('measured keyframes split unlike step trains and preserve each independent reading', async () => {
  const start = 113,
    change = 540,
    end = 1113;
  const fn = (ms: number) =>
    ms < change
      ? -20 + 25 * Math.floor((5 * (ms - start)) / (change - start))
      : 105 - 35 * Math.min(4, 1 + Math.floor((4 * (ms - change)) / (end - change)));
  const r = await fitSeekableMotion({ ...options(fn, 451), keyframeTimesMs: [start, change, end] });
  assert.equal(r.status, 'within-budget');
  assert((r.fit.segments as Segmented).reasons.includes('estimated-step-grid'));
  assert((r.fit.segments as Segmented).reasons.includes('measured-keyframes'));
  assert(
    (r.fit.segments as Segmented).jumpBrackets!.every(
      ({ before, after, estimatedMs }) =>
        before.ms < estimatedMs && estimatedMs <= after.ms && after.ms - before.ms <= 0.01,
    ),
  );
  assert.notEqual(r.fit.validation.status, 'stable');
  assert.deepEqual(r.unresolvedIntervalsMs, []);
  assert(r.training.some((s) => s.ms === change && s.px === fn(change)));
  assert(r.refinements > 0 && r.requestsMs.length <= 451);
  assert.equal(r.requestsMs.length, new Set(r.requestsMs).size);
  assert.equal(r.holdout.length, r.training.length - 1);
  assert.deepEqual(
    r.fit,
    fitMotion(r.training, { keyframeTimesMs: r.keyframeTimesMs, holdout: r.holdout, schedule: r.schedule }),
  );
  const plan = playback(JSON.parse(JSON.stringify(r.fit)));
  for (let ms = start; ms <= end; ms++) assert(Math.abs(samplePlayback(plan, ms - start) - fn(ms)) < 1e-7);
});

test('a measured miss inside a jump bracket survives even if coarse replay passes', async () => {
  const fn = (ms: number) => (ms < 210.5 ? 10 : ms < 452.15 ? 24 : ms < 976.76 ? -15 : 2);
  const r = await fitSeekableMotion(options(fn, 301));
  assert.equal(r.status, 'over-budget');
  assert(!(r.fit.segments as Segmented).reasons.includes('estimated-step-grid'));
  assert(r.fit.holdout.comparison!.maxErrorPx > 0.5);
  assert.deepEqual(
    r.reserved.timesMs,
    clock.slice(1).map((ms: number) => ms - 10),
  );
  assert.equal(r.reserved.comparison!.maxErrorPx, 0);
  assert(r.training.every((s) => !r.reserved.timesMs.includes(s.ms)));
  const t = r.fit.holdout.comparison!.worstMs;
  assert((r.fit.segments as Segmented).jumpBrackets!.some(({ before, after }) => before.ms < t && t < after.ms));
  const limited = await fitSeekableMotion(options(fn, 105));
  assert.equal(limited.refinements, 2);
  assert.equal(limited.requestsMs.length, 105);
  assert.equal(limited.unresolvedIntervalsMs.length, 3);
  const ramp = await fitSeekableMotion(options((ms: number) => (ms > 193 && ms < 213 ? 16 : fn(ms)), 301));
  assert(ramp.training.some((r) => r.ms > 193 && r.ms < 213 && r.px === 16));
  assert(!(ramp.fit.segments as Segmented).jumpBrackets?.some(({ before, after }) => before.ms <= 203 && after.ms >= 203));
});

test('known clocks and the total budget are fixed before any caller callback', async () => {
  const times = [0, 12, 25],
    hints = [18];
  const result = await fitSeekableMotion({
    expectedTimesMs: times,
    keyframeTimesMs: hints,
    maxSamples: 7,
    measure: async (ms: number) => {
      times[1] = 13;
      hints[0] = 23;
      return { ms, px: ms };
    },
  });
  assert.deepEqual(result.requestsMs, [0, 12, 18, 25, 6, 15, 21.5]);
  const badTime = Number.MAX_SAFE_INTEGER;
  for (const mutation of [
    { expectedTimesMs: [0, 2] },
    { expectedTimesMs: [0, 0, 1] },
    { expectedTimesMs: [0, 1, 1.000001] },
    { expectedTimesMs: [0, badTime - 1, badTime] },
    { maxSamples: 100 },
    { maxSamples: 4097 },
    { maxSamples: 101, keyframeTimesMs: [124] },
    { keyframeTimesMs: [0] },
    { keyframeTimesMs: [NaN] },
    { maxErrorPx: -1 },
    { maxSamples: NaN },
    { measure: null },
    { extra: true },
  ]) {
    let reads = 0;
    await assert.rejects(fitSeekableMotion({ ...options(() => ++reads), ...mutation } as never));
    assert.equal(reads, 0);
  }
  for (const row of [{ ms: 113.1 }, { px: Infinity }, { reason: 'gap' }, { gapBefore: true }, { extra: 1 }])
    await assert.rejects(
      fitSeekableMotion({ ...options((ms: number) => ms), measure: (ms: number) => ({ ms, px: ms, ...row }) }),
    );
  await assert.rejects(
    fitSeekableMotion(
      options((ms: number) => {
        if (ms === 203) throw Error('seek failed');
        return ms;
      }),
    ),
    /seek failed/,
  );
  const train = clock.map((ms: number) => ({ ms, px: ms }));
  for (const hints of [[117], [153, 113], [153, 153], null])
    assert.throws(() => fitMotion(train, { keyframeTimesMs: hints as never }), /keyframeTimesMs/);
});

test('the cubic projection test admits overshoot and tolerance but rules out repeated turns', () => {
  const coord = (u: number, a: number, b: number) => 3 * u * (1 - u) * ((1 - u) * a + u * b) + u ** 3;
  for (const a of [0, 0.1, 0.6, 1])
    for (const b of [0, 0.3, 0.85, 1])
      for (const c of [-2, 0, 0.6, 2])
        for (const d of [-1, 0.2, 1, 3]) {
          const rows = Array.from({ length: 65 }, (_, i) => ({
            ms: 40 + coord(i / 64, a, b) * 675,
            px: 50 - 150 * coord(i / 64, c, d) + (i % 2 ? 0.25 : -0.25),
          }));
          assert.equal(contradictsCubic(rows, 0, 64, 0.25), false);
        }
  const rows = [0, 1, 32, 33, 64, 65, 96, 97, 128].map((px, ms) => ({ px, ms }));
  assert(contradictsCubic(rows, 0, 8, 0.5));
  assert(!contradictsCubic(rows, 0, 8, 16));
});

test('a runtime endpoint can round-trip through seconds without shifting any observation', async () => {
  const endpoint = 1001;
  const fromRuntime = (endpoint / 1000) * 1000;
  assert.notEqual(fromRuntime, endpoint);
  const inputs = {
    expectedTimesMs: [0, 500, endpoint],
    keyframeTimesMs: [0, fromRuntime],
    maxSamples: 5,
    measure: (ms: number) => ({ ms, px: ms }),
  };
  const result = await fitSeekableMotion(inputs);
  assert.deepEqual(result.sourceKeyframeTimesMs, [0, fromRuntime]);
  assert.deepEqual(result.keyframeTimesMs, [0, endpoint]);
  assert.deepEqual(result.requestsMs, [0, 500, endpoint, 250, 750.5]);
  await assert.rejects(fitSeekableMotion({ ...inputs, keyframeTimesMs: [endpoint + 1e-9] }));
  await assert.rejects(
    fitSeekableMotion({ ...inputs, measure: (ms: number) => ({ ms: ms === endpoint ? fromRuntime : ms, px: ms }) }),
  );
  assert.throws(() => fitMotion(result.training, { keyframeTimesMs: [fromRuntime] }));
});

test('a staircase can end directly in continuous travel without a final ramp', async () => {
  const move = (ms: number) =>
    ms < 430 ? ms / 4 : ms < 900 ? 107.5 - 21 * Math.floor(((ms - 430) * 5) / 470) : 2.5 + 0.15 * (ms - 900);
  const times = Array.from({ length: 101 }, (_, i) => i * 13);
  const r = await fitSeekableMotion({
    expectedTimesMs: times,
    keyframeTimesMs: [430, 900],
    measure: (ms: number) => ({ ms, px: move(ms) }),
    maxSamples: 550,
  });
  assert.equal(r.status, 'within-budget');
  // Repeat with only the internal jumps localized, preserving the last
  // wide observed interval before the original keyframe.
  const partial = r.training.filter(({ ms }) => ms <= 897 || ms >= 900);
  for (const f of [r.fit, fitMotion(partial), fitMotion(partial, { keyframeTimesMs: [430, 900] })]) {
    const plan = playback(f);
    assert.equal(((f.segments as Segmented).parts[1] as { steps: Fitted }).steps.css, 'steps(5, end)');
    assert.equal(plan.parts[1].css, 'steps(5, jump-none)');
    assert.equal(plan.parts[1].jumpToPx, 2.5);
    for (const ms of [741, 805.99, 806.01, 897.25, 899.999, 900, 900.001, 1123.5]) {
      assert(Math.abs(samplePlayback(plan, ms) - move(ms)) < 1e-8);
    }
  }
});

test('a step may finish just after a measured keyframe, even with a large clock origin', async () => {
  for (const start of [0, 10_000_000]) {
    const key = start + 431.3;
    const move = (ms: number) => (ms <= key ? (ms < start + 431.3 / 2 ? 10 : 40) : 70 - (ms - key) * 0.05);
    const times = Array.from({ length: 81 }, (_, i) => start + i * 10);
    const r = await fitSeekableMotion({
      expectedTimesMs: times,
      keyframeTimesMs: [key],
      maxSamples: 321,
      measure: (ms: number) => ({ ms, px: move(ms) }),
    });
    assert.equal(r.status, 'within-budget');
    assert.equal(r.joinProbes.length, 1);
    const probe = r.joinProbes[0];
    assert.equal(probe.status, 'measured');
    assert.equal(probe.ms, key);
    assert((probe as Measured).reading.ms > key && (probe as Measured).reading.ms < key + 0.0001);
    assert.equal(r.training.find((p) => p.ms === key)!.px, 40);
    assert((r.fit.segments as Segmented).reasons.includes('estimated-after-keyframe'));
    assert((r.fit.segments as Segmented).reasons.includes('estimated-step-grid'));
    const plan = playback(JSON.parse(JSON.stringify(r.fit)));
    for (const t of [key - 0.0001, key, key + 0.0001, key + 8, start + 789]) {
      assert(Math.abs(samplePlayback(plan, t - start) - move(t)) < 0.001);
    }
    assert.equal(r.requestsMs.length, new Set(r.requestsMs).size);
    const merged = [...times, key].sort((a, b) => a - b);
    assert.deepEqual(
      r.reserved.timesMs,
      merged.slice(1).map((ms, i) => merged[i] + (ms - merged[i]) / 2),
    );
    assert(r.reserved.timesMs.every((t) => r.schedule.holdout.includes(t) && !r.schedule.fit.includes(t)));
  }
});

test('join diagnostics distinguish missing budget, insufficient resolution and smooth departures', async () => {
  const times = [0, 10, 20, 25, 30, 40, 50, 60, 70];
  const run = (expectedTimesMs: number[], maxSamples: number) =>
    fitSeekableMotion({
      expectedTimesMs,
      keyframeTimesMs: [20],
      maxSamples,
      measure: (ms: number) => ({ ms, px: Math.max(0, ms - 20) }),
    });
  const limited = await run(times, 17);
  assert.deepEqual(limited.joinProbes, [{ ms: 20, side: 'after', status: 'budget' }]);
  assert.equal(limited.requestsMs.length, 17);
  const coarse = await run([0, 10, 20, 20.00001, ...times.slice(3)], 31);
  assert.deepEqual(coarse.joinProbes, [{ ms: 20, side: 'after', status: 'resolution' }]);
  const smooth = await run(times, 31);
  assert.equal(smooth.joinProbes[0].status, 'measured');
  assert(!(smooth.fit.segments as Segmented)?.reasons?.includes('estimated-after-keyframe'));
  assert.deepEqual(smooth.reserved.timesMs, limited.reserved.timesMs);
});

test('step grid inference respects the open endpoint and cannot move a genuine off-grid jump', async () => {
  const { stepCuts } = await import('#motion-fit/steps.js');
  const detect = (delta: number) => {
    const rows = [
      [0, 0],
      [10, 0],
      [20 + delta, 0],
      [20.002, 10],
      [30, 10],
      [39.999, 10],
      [40, 20],
      [51, 20],
      [59.999, 20],
      [60, 30],
    ].map(([ms, px]) => ({ ms, px }));
    return stepCuts(rows, []);
  };
  const rounded = detect(0);
  assert(rounded[0].atMs! > 20 && rounded[0].atMs! <= 20.002);
  assert.equal(rounded[1].atMs, 40);
  const shifted = detect(1e-7);
  assert(shifted.every((g) => g.atMs === undefined));
  const pair = [
    [0, 0],
    [10, 0],
    [19.999, 0],
    [20.001, 10],
    [25, 10],
    [39.999, 10],
    [40, 38],
  ].map(([ms, px]) => ({ ms, px }));
  assert(stepCuts(pair, []).every((g) => g.atMs === undefined));
});

test('an incoming curve keeps its own endpoint before a start step', async () => {
  const join = 387.3,
    total = 1000;
  const move = (ms: number) =>
    ms < join
      ? 12 + 0.1 * ms
      : 12 + 0.1 * join + 40 * Math.min(4, 1 + Math.floor(((ms - join) * 4) / (total - join)));
  const result = await fitSeekableMotion({
    expectedTimesMs: Array.from({ length: 101 }, (_, i) => i * 10),
    keyframeTimesMs: [join],
    maxSamples: 512,
    measure: (ms: number) => ({ ms, px: move(ms) }),
  });
  assert.equal(result.status, 'within-budget');
  const probe = result.joinProbes[0];
  assert.equal(probe.side, 'before');
  assert((probe as Measured).reading.ms < join && (probe as Measured).reading.ms > join - 0.0001);
  assert((result.fit.segments as Segmented).reasons.includes('measured-before-keyframe'));
  const plan = playback(result.fit);
  for (const ms of [join - 4, join - 0.0001, join, join + 0.0001, join + 4, 652, 899])
    assert(Math.abs(samplePlayback(plan, ms) - move(ms)) < 0.001);
});

test('stationary diagnostics require exact agreement across all reserved readings', async () => {
  for (const hints of [[], [213, 413, 613]]) {
    const flat = await fitSeekableMotion({ ...options(() => 19), keyframeTimesMs: hints });
    assert.equal(flat.status, 'no-fit');
    assert.equal(flat.fit.selected, null);
    assert.equal(flat.stationary!.status, 'constant-samples');
    assert.equal((flat.stationary as ObservedHold).acceptanceEligible, false);
    const rest = playback(flat.stationary as ObservedHold);
    assert.equal(samplePlayback(rest, 0), 19);
    assert.equal(samplePlayback(rest, 999), 19);
    const moved = await fitSeekableMotion({
      ...options((ms: number) => (ms === 223 ? 19.001 : 19)),
      keyframeTimesMs: hints,
    });
    assert.equal(moved.status, 'no-fit');
    assert.deepEqual(moved.stationary, {
      status: 'variation-observed',
      firstChange: { ms: 223, px: 19.001 },
    });
    assert.throws(() => playback(moved.stationary as never));
  }
});

test('a single jump can land at a keyframe and continue directly into a curve', async () => {
  const start = 342.7,
    end = 627.75;
  const move = (ms: number) => (ms < start ? 0.15 * ms : ms < end ? 0.15 * start : -40 + 0.17 * (ms - end));
  const recording = await fitSeekableMotion({
    expectedTimesMs: Array.from({ length: 101 }, (_, i) => i * 10),
    keyframeTimesMs: [start, end],
    maxSamples: 260,
    measure: (ms: number) => ({ ms, px: move(ms) }),
  });
  assert.equal(recording.status, 'within-budget');
  assert(recording.joinProbes.some((r) => r.ms === end && r.side === 'before' && r.status === 'measured'));
  const plan = playback(recording.fit);
  for (const ms of [start - 0.001, start, start + 0.001, 614, end - 0.0001, end, end + 0.0001, 705])
    assert(Math.abs(samplePlayback(plan, ms) - move(ms)) < 0.001);
});

test('an isolated terminal jump needs a measured plateau close to the endpoint', async () => {
  const end = clock.at(-1)!;
  const move = (ms: number) => (ms < end ? 5 : 105);
  const confirmed = await fitSeekableMotion({ ...options(move, 103), keyframeTimesMs: [end] });
  assert.equal(confirmed.status, 'within-budget');
  assert.equal(confirmed.joinProbes[0].side, 'before');
  const plan = playback(confirmed.fit);
  assert.equal(plan.parts.at(-1)!.css, 'steps(1, end)');
  assert.equal(samplePlayback(plan, 999.99), 5);
  assert.equal(samplePlayback(plan, 1000), 105);
  const unknown = await fitSeekableMotion({ ...options(move), keyframeTimesMs: [end] });
  assert.equal(unknown.joinProbes[0].status, 'budget');
  assert.notEqual(unknown.status, 'within-budget');
  const ramp = await fitSeekableMotion({
    ...options((ms: number) => 5 + 100 * Math.max(0, ms - end + 1), 103),
    keyframeTimesMs: [end],
  });
  assert(!(ramp.fit.segments as Segmented).jumpBrackets?.length);
});

test('a delayed two-step start needs matching heights for a shared clock', async () => {
  const start = 275.125,
    end = 875.625,
    second = (start + end) / 2;
  for (const height of [50, 40]) {
    const move = (ms: number) =>
      ms <= start + 0.0009 ? 0 : ms < second ? 50 : ms < end ? 50 + height : 50 + height - 0.2 * (ms - end);
    const r = await fitSeekableMotion({ ...options(move, 251), keyframeTimesMs: [start, end] });
    assert.deepEqual(
      r.joinProbes.filter((p) => p.ms === start).map((p) => p.side),
      ['before', 'after', 'after'],
    );
    const [first, next] = (r.fit.segments as Segmented).jumpBrackets!;
    assert(first.before.ms > start && first.after.ms < start + 0.01);
    assert.equal(first.estimatedMs, first.after.ms);
    assert.equal(r.requestsMs.length, new Set(r.requestsMs).size);
    assert.equal((r.fit.segments as Segmented).reasons.includes('estimated-step-grid'), height === 50);
    if (height === 50) {
      assert.equal(r.status, 'within-budget');
      assert.equal(next.estimatedMs, second);
      const plan = playback(r.fit);
      for (const ms of [start, start + 0.0002, start + 0.005, second - 0.0001, second, second + 0.0001])
        assert.equal(samplePlayback(plan, ms - clock[0]), move(ms));
    }
  }
});

test('a sparsely observed staircase needs measured repeats, and a ramp stays continuous', async () => {
  const expectedTimesMs = Array.from({ length: 18 }, (_, i) => i * 10);
  const run = (f: (ms: number) => number, maxSamples = 501) =>
    fitSeekableMotion({
      expectedTimesMs,
      maxSamples,
      keyframeTimesMs: [0, 170],
      measure: (ms: number) => ({ ms, px: f(ms) }),
    });
  const step = (ms: number) => 45 - 9 * Math.floor(ms / 17);
  const r = await run(step);
  assert.equal(r.status, 'within-budget');
  assert.equal((r.fit.steps as Fitted).css, 'steps(10, end)');
  assert.equal(r.plateauProbes.length, 3);
  for (const p of r.plateauProbes) {
    assert.equal(p.status, 'measured');
    assert.equal((p as Measured).reading.px, step(p.ms));
    assert(r.schedule.fit.includes((p as Measured).reading.ms));
  }
  assert.equal(r.requestsMs.length, new Set(r.requestsMs).size);
  const limited = await run(step, 35);
  assert(limited.plateauProbes.every((p) => p.status === 'budget'));
  assert.equal(limited.requestsMs.length, 35);
  assert.deepEqual(limited.reserved.timesMs, r.reserved.timesMs);
  assert(r.reserved.timesMs.every((ms: number) => r.schedule.holdout.includes(ms) && !r.schedule.fit.includes(ms)));
  const ramp = await run((ms: number) => Math.max(0, ms - 20));
  assert.equal((ramp.plateauProbes[0] as Measured).reading.px, 7.5);
  assert.equal(ramp.status, 'within-budget');
  assert.notEqual(ramp.fit.selected, 'steps');
  assert(!(ramp.fit.segments as Segmented).jumpBrackets?.length);
});

test('only confirmed plateaus extend a search across consecutive single-seed levels', async () => {
  const expectedTimesMs = Array.from({ length: 12 }, (_, i) => i * 10);
  const run = (f: (ms: number) => number) =>
    fitSeekableMotion({
      expectedTimesMs,
      maxSamples: 301,
      keyframeTimesMs: [0, 110],
      measure: (ms: number) => ({ ms, px: f(ms) }),
    });
  for (const count of [8, 9, 10]) {
    const r = await run((ms: number) => 45 - 9 * Math.floor((ms * count) / 110));
    assert.equal(r.status, 'within-budget');
    assert.equal((r.fit.steps as Fitted).count, count);
    assert(r.plateauProbes.some((p) => p.ms === 100 && p.status === 'measured'));
    assert(r.requestsMs.length <= 301);
    assert.equal(new Set(r.requestsMs).size, r.requestsMs.length);
    assert.deepEqual(
      r.reserved.timesMs,
      expectedTimesMs.slice(1).map((ms: number) => ms - 5),
    );
    assert(r.reserved.timesMs.every((ms: number) => r.schedule.holdout.includes(ms) && !r.schedule.fit.includes(ms)));
  }
  const continuous = await run((ms: number) => Math.max(0, ms - 10));
  assert.deepEqual(
    continuous.plateauProbes.map((p) => p.ms),
    [20],
  );
  assert.equal(continuous.status, 'within-budget');
});

test('short legs use spare capacity without replacing a reserved diagnostic', async () => {
  const offsets = [0, 0.4, 0.41, 1];
  const sourceClock = { delayMs: 0, durationMs: 1000, offsets, progress: [...offsets] };
  const position = (ms: number) =>
    ms <= 400 ? ms / 10 : ms >= 410 ? 80 + (ms - 410) / 10 : 40 + 40 * ((ms - 400) / 10) ** 3;
  const opts = {
    expectedTimesMs: Array.from({ length: 21 }, (_, i) => 50 * i),
    maxSamples: 400,
    measure: (ms: number) => ({ ms, px: position(ms) }),
  };
  const original = await fitSeekableMotion({ ...opts, sourceKeyframeTimesMs: offsets.map((x) => x * 1000) });
  const tight = await fitSeekableMotion({ ...opts, sourceClock, maxSamples: 43 });
  assert.equal(original.status, 'over-budget');
  assert.equal(tight.status, 'over-budget');
  assert.equal(tight.requestsMs.length, 43);
  assert.deepEqual(tight.supportTimesMs, []);
  const observed: number[] = [];
  const r = await fitSeekableMotion({
    ...opts,
    sourceClock,
    measure: (ms: number) => {
      observed.push(ms);
      return opts.measure(ms);
    },
  });
  assert.equal(r.status, 'within-budget');
  assert(r.supportTimesMs!.some((t) => t > 400 && t < 410));
  assert.deepEqual(observed, r.requestsMs);
  assert.equal(observed.length, new Set(observed).size);
  assert(observed.length <= opts.maxSamples);
  for (const ms of r.supportTimesMs!) assert(r.training.some((p) => p.ms === ms && p.px === position(ms)));
  assert.deepEqual(r.reserved.timesMs, original.reserved.timesMs);
  for (const group of ['fit', 'holdout'] as const)
    for (const ms of original.schedule[group]) assert(r.schedule[group].includes(ms));
  assert(!r.schedule.holdout.some((t) => r.schedule.fit.includes(t)));
  assert.equal(r.fit.acceptanceEligible, false);
});

test('short-leg support keeps a singleton plateau before the endpoint jump', async () => {
  const expectedTimesMs = Array.from({ length: 10 }, (_, i) => (100 * i) / 9);
  for (const sign of [-1, 1]) {
    const step = (ms: number) => sign * 12 * Math.floor(ms / 10);
    const result = await fitSeekableMotion({
      expectedTimesMs,
      sourceClock: { delayMs: 0, durationMs: 100, offsets: [0, 1], progress: [0, 1] },
      maxSamples: 501,
      measure: (ms: number) => ({ ms, px: step(ms) }),
    });
    const replay = playback(result.fit);
    for (const ms of [81, 89, 91, 97, 100]) assert.equal(samplePlayback(replay, ms), step(ms));
    assert((result.fit.sourceTiming!.validation as Scored).folds.every((fold) => fold.maxErrorPx <= 0.5));
    assert.equal(result.status, 'within-budget');
    assert(result.reserved.timesMs.every((ms: number) => result.schedule.holdout.includes(ms)));
    assert.equal(new Set(result.requestsMs).size, result.requestsMs.length);
  }
});

test('a double displacement at the end prompts measured support for both missing cuts', async () => {
  const expectedTimesMs = [0, ...Array.from({ length: 13 }, (_, i) => 4 + i * 10), 140];
  for (const sign of [-1, 1]) {
    const step = (ms: number) => sign * 7 * Math.floor(ms / 10);
    const options = {
      expectedTimesMs,
      sourceClock: { delayMs: 0, durationMs: 140, offsets: [0, 1], progress: [0, 1] },
      maxSamples: 401,
      measure: (ms: number) => ({ ms, px: step(ms) }),
    };
    const r = await fitSeekableMotion(options);
    const plan = playback(r.fit);
    for (const ms of [119, 121, 129, 131, 139, 140]) assert.equal(samplePlayback(plan, ms), step(ms));
    assert.equal(r.status, 'within-budget');
    assert((r.fit.sourceTiming!.validation as Scored).folds.every((f) => f.maxErrorPx <= 0.5));
    assert(r.training.filter((p) => p.px === sign * 91).length >= 2);
    assert(r.reserved.timesMs.every((ms: number) => r.schedule.holdout.includes(ms)));
    assert.equal(new Set(r.requestsMs).size, r.requestsMs.length);
    // With no spare reads the unresolved ramp must remain visible.
    const tight = await fitSeekableMotion({ ...options, maxSamples: r.requestsMs.length - 20 });
    assert.equal(tight.status, 'over-budget');
    assert.deepEqual(tight.supportTimesMs, []);
    for (const group of ['fit', 'holdout'] as const)
      for (const ms of tight.schedule[group]) assert(r.schedule[group].includes(ms));
    // A shifted final jump contradicts the predicted period. Retain all
    // measurements and let the independent observations expose the miss.
    const shifted = await fitSeekableMotion({
      ...options,
      measure: (ms: number) => ({ ms, px: ms >= 130 && ms < 137 ? sign * 84 : step(ms) }),
    });
    assert.equal(shifted.status, 'over-budget');
    assert(shifted.training.some(({ ms, px }) => ms > 130 && ms < 137 && px === sign * 84));
    assert(r.requestsMs.length <= options.maxSamples);
  }
});

test('unused reads expose a missed reversal without moving a seed or reserved midpoint', async () => {
  const expectedTimesMs = Array.from({ length: 25 }, (_, i) => (1000 * i) / 24);
  const measure = (ms: number) => ({
    ms,
    px: ms < 555 ? 55 * (1 - (1 - ms / 555) ** 4) : 55 - (32 * (ms - 555)) / 445,
  });
  const acquire = (maxSamples: number) => fitSeekableMotion({ expectedTimesMs, measure, maxSamples });
  const limited = await acquire(49);
  const checked = await acquire(57);
  assert.equal(limited.status, 'within-budget');
  assert.equal(checked.status, 'over-budget');
  assert.deepEqual(checked.training, limited.training);
  assert.deepEqual(checked.reserved, limited.reserved);
  assert.deepEqual(checked.fit.validation, limited.fit.validation);
  const { holdout: extra, ...after } = checked.fit;
  const { holdout: prior, ...before } = limited.fit;
  assert.deepEqual(after, before);
  assert.ok(extra.comparison!.maxErrorPx > prior.comparison!.maxErrorPx);
  assert.equal(checked.requestsMs.length, 57);
  assert.equal(new Set(checked.requestsMs).size, checked.requestsMs.length);
  assert(checked.schedule.holdout.every((ms: number) => !checked.schedule.fit.includes(ms)));
  assert(checked.fit.holdout.comparison!.maxErrorPx > 0.5);
});

test('a quantized step followed by a ramp can move inside a narrow bracket', async () => {
  const duration = 501.35;
  const expectedTimesMs = Array.from({ length: 45 }, (_, i) => (1000 * i) / 44);
  const measure = (ms: number) => {
    const t = Math.round(ms / 0.1) * 0.1;
    const px = t < duration
      ? (100 * Math.floor((t * 3) / duration)) / 3
      : 100 - (40 * (t - duration)) / (1000 - duration);
    return { ms, px };
  };
  const result = await fitSeekableMotion({
    expectedTimesMs,
    measure,
    maxSamples: 241,
    keyframeTimesMs: [0, duration, 1000],
  });
  assert.ok(result.reserved.comparison!.maxErrorPx < 0.5);
  assert.equal(result.status, 'over-budget');
  assert.ok(result.fit.holdout.comparison!.maxErrorPx > 30);
  assert.ok(result.requestsMs.length <= 241);
});

test('turn checks respect clock resolution, pair budgets and every requested time', async () => {
  for (const start of [0, 2 ** 31]) {
    const expectedTimesMs = [0, 5, 11, 17, 20].map((t) => t + start);
    for (const spare of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      const calls: number[] = [];
      const result = await fitSeekableMotion({
        expectedTimesMs,
        maxSamples: 9 + spare,
        measure(ms) {
          calls.push(ms);
          return { ms, px: Math.abs(ms - start - 11) };
        },
      });
      assert.deepEqual(calls, result.requestsMs);
      assert.deepEqual(result.schedule.fit, expectedTimesMs);
      assert.equal(calls.length, 9 + Math.min(10, spare - (spare % 2)));
      assert.deepEqual(result.schedule.holdout, calls.slice(expectedTimesMs.length));
      assert.ok(result.reserved.timesMs.every((t) => result.schedule.holdout.includes(t)));
    }
  }
  const tiny = await fitSeekableMotion({
    expectedTimesMs: [0, 0.000003, 0.000006],
    maxSamples: 13,
    measure: (ms: number) => ({ ms, px: ms === 0.000003 ? 1 : 0 }),
  });
  assert.equal(tiny.requestsMs.length, 5);
});

test('a narrow peak between sixths is checked without rewinding or refitting', async () => {
  const expectedTimesMs = Array.from({ length: 25 }, (_, i) => 12 * i);
  for (const sign of [-1, 1]) {
    const run = (spare: number) =>
      fitSeekableMotion({
        expectedTimesMs,
        maxSamples: 49 + spare,
        measure(ms) {
          const pulse = Math.max(0, 1 - Math.abs(ms - 147));
          return { ms, px: sign * (Math.abs(ms - 144) - pulse) };
        },
      });
    const prior = await run(8);
    const extra = await run(10);
    assert.equal(prior.status, 'within-budget');
    assert.equal(extra.status, 'over-budget');
    assert.equal(extra.fit.holdout.comparison!.worstMs, 147);
    assert.deepEqual(extra.reserved, prior.reserved);
    assert.deepEqual(extra.fit.validation, prior.fit.validation);
    assert.deepEqual(extra.fit.segments, prior.fit.segments);
    assert(prior.requestsMs.every((ms: number) => extra.requestsMs.includes(ms)));
    assert.deepEqual(extra.requestsMs, expectedTimesMs.concat(extra.schedule.holdout));
    assert(extra.schedule.holdout.every((ms, i, times) => !i || ms > times[i - 1]));
  }
});
