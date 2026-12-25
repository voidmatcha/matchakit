import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitMotion,
  fitSeekableMotion,
  playback,
  samplePlayback,
} from '@matchakit/motion-fit';
import { stepCuts } from '#motion-fit/steps.js';
import type { Part, Sample, SeekableResult, Validation, SegmentedMotion } from '@matchakit/motion-fit';
type Segmented = SegmentedMotion;
type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;

// No fold has access to the removed keyframe or its position. Reconstruct
// each prediction independently from the public, unvalidated solver.
function checkFolds({ training, keyframeTimesMs, fit }: SeekableResult) {
  let count = 0,
    overBudget = 0,
    insideBracket = 0,
    overBudgetInsideBracket = 0,
    widestBracketMs = 0;
  for (let phase = 0; phase < 3; phase++) {
    const train: Sample[] = [],
      test: Sample[] = [];
    training.forEach((s, i) => (i && i < training.length - 1 && i % 3 === phase ? test : train).push(s));
    const times = keyframeTimesMs.filter((ms) => train.some((s) => s.ms === ms));
    const model = fitMotion(train, { keyframeTimesMs: times, validate: false });
    const plan = playback(model);
    const brackets = (model.segments as Segmented).jumpBrackets ?? [];
    for (const { before, after } of brackets)
      widestBracketMs = Math.max(widestBracketMs, after.ms - before.ms);
    const errors = test.map(({ ms, px }) => {
      count++;
      const error = Math.abs(px - samplePlayback(plan, ms - model.startMs));
      const inside = brackets.some((b) => ms > b.before.ms && ms < b.after.ms);
      if (inside) insideBracket++;
      if (error > 0.5) {
        overBudget++;
        if (inside) overBudgetInsideBracket++;
      }
      return error;
    });
    assert.equal((fit.validation as Scored).folds[phase].maxErrorPx, Math.max(...errors));
  }
  assert.equal(count, training.length - 2);
  assert.deepEqual((fit.validation as Scored).prediction, {
    status: overBudget ? 'over-budget' : 'within-budget',
    overBudget,
    insideBracket,
    overBudgetInsideBracket,
    widestBracketMs,
  });
}

const join = 353.17;
const record = (late: boolean, maxSamples = 400) =>
  fitSeekableMotion({
    expectedTimesMs: Array.from({ length: 61 }, (_, i) => 13 + 15 * i),
    keyframeTimesMs: [133, join],
    maxSamples,
    measure: (ms) => ({
      ms,
      px: ms < 133 ? 0.1 * ms : ms < join || (late && ms === join) ? 13.3 : 111 + 0.1 * (ms - join),
    }),
  });

test('a missing join is estimated from its neighbors and an ambiguous miss still counts', async () => {
  const early = await record(false),
    late = await record(true);
  for (const r of [early, late]) {
    checkFolds(r);
    assert.equal(r.status, 'within-budget');
    assert.equal(r.fit.validation.status, 'unstable');
    assert(r.fit.validation.reasons.includes('unresolved-step-time'));
    assert.equal(r.edgeProbes.length, 2);
    assert(r.edgeProbes.every((p) => p.status === 'measured'));
    assert.equal(r.requestsMs.length, new Set(r.requestsMs).size);
    assert(r.reserved.timesMs.every((t) => r.schedule.holdout.includes(t) && !r.schedule.fit.includes(t)));
  }
  assert.equal((early.fit.validation as Scored).prediction.status, 'within-budget');
  assert.equal((late.fit.validation as Scored).prediction.status, 'over-budget');
  assert.equal((late.fit.validation as Scored).prediction.overBudgetInsideBracket, 1);
  assert((late.fit.validation as Scored).maxErrorPx > 97);
  const limited = await record(false, 127);
  assert.equal(limited.requestsMs.length, 127);
  assert(limited.edgeProbes.length === 2 && limited.edgeProbes.every((p) => p.status === 'budget'));
  assert.deepEqual(limited.reserved.timesMs, early.reserved.timesMs);
  assert(limited.schedule.holdout.every((t) => early.schedule.holdout.includes(t)));
  assert((limited.fit.validation as Scored).maxErrorPx > 97);
});

test('a delayed train needs a consistent period, supported end and matching displacements', () => {
  const samples = [
    [0, 50],
    [2, 50],
  ];
  for (let i = 1; i <= 4; i++)
    samples.push([10 * i + 3 - 0.03, 60 - 10 * i], [10 * i + 3 + 0.03, 50 - 10 * i]);
  samples.push([52.995, 10], [53, 0]);
  const rows = samples.map(([ms, px]) => ({ ms, px }));
  const cuts = stepCuts(rows, []);
  assert.equal(cuts.length, 5);
  assert(
    cuts
      .slice(0, -1)
      .every(
        (c, i) =>
          c.estimatedPeriod &&
          c.left.ms < c.atMs! &&
          c.atMs! <= c.right.ms &&
          Math.abs(c.atMs! - (13 + 10 * i)) < 1e-9,
      ),
  );
  for (const altered of [
    rows.map((r) => (r.ms === 53 ? { ...r, px: 4 } : r)),
    rows.map((r) => (Math.abs(r.ms - 23) < 1 ? { ...r, ms: r.ms + 0.7 } : r)),
    rows.map((r) => (Math.abs(r.ms - 33) < 1 ? { ...r, ms: r.ms < 33 ? 32 : 34 } : r)),
  ])
    assert(!stepCuts(altered, []).some((g) => g.estimatedPeriod));
  const reversed = rows.toReversed().map((r) => ({ ms: 53 - r.ms, px: r.px }));
  const backward = stepCuts(reversed, []);
  assert(!backward.some((g) => g.estimatedPeriod), 'a change at the first unobserved edge is not an anchor');
  const leading = [{ ms: 0, px: 0 }, ...reversed.map((r) => ({ ...r, ms: r.ms + 1 }))];
  const forward = stepCuts(leading, [1]);
  assert.deepEqual(
    forward.filter((g) => g.estimatedPeriod).map((g) => g.atMs),
    [11, 21, 31, 41],
  );
});

test('a gap wider than the acquisition target needs evidence from the complete grid', () => {
  const rows = [
    [0, 0],
    [5, 0],
    [19.97, 0],
    [20.03, 10],
    [24, 10],
    [39.97, 10],
    [40.03, 20],
    [50, 20],
    [59.999, 20],
    [60, 30],
  ].map(([ms, px]) => ({ ms, px }));
  const cuts = stepCuts(rows, []);
  assert.deepEqual(
    cuts.map((x) => x.atMs),
    [20, 40, undefined],
  );
  const shifted = rows.map((r) => (r.ms === 20.03 ? { ...r, ms: 19.99 } : r));
  assert(!stepCuts(shifted, []).some((g) => g.atMs !== undefined));
});

test('a missing terminal probe needs three aligned jumps and a continuous final plateau', () => {
  const samples = [
    [0, 0],
    [3, 0],
    [8, 0],
    [19.98, 0],
    [20.02, 7],
    [28, 7],
    [39.98, 7],
    [40.02, 14],
    [51, 14],
    [59.98, 14],
    [60.02, 21],
    [65, 21],
    [75, 21],
    [80, 28],
  ];
  const rows = samples.map(([ms, px]) => ({ ms, px }));
  const last = (r: Sample[]) => stepCuts(r, []).find((c) => c.estimatedTerminal);
  for (const sign of [-1, 1]) {
    const result = last(rows.map((r) => ({ ...r, px: r.px * sign })));
    assert.equal(result!.atMs, 80);
    assert.deepEqual(result!.left, { ms: 75, px: sign * 21 });
    assert.deepEqual(result!.right, { ms: 80, px: sign * 28 });
  }
  assert.equal(
    last(
      rows.slice(0, -3).concat([
        { ms: 75, px: 21 },
        { ms: 80, px: 34 },
      ]),
    ),
    undefined,
  );
  assert.equal(last(rows.map((r) => (r.ms === 65 ? { ...r, px: 20 } : r))), undefined);
  assert.equal(last(rows.map((r) => (r.ms === 75 ? { ...r, ms: 71 } : r))), undefined);
  const shorter = rows.slice(3).map((r) => ({ ...r, ms: r.ms - 19.98 }));
  assert.equal(last(shorter), undefined);
});

test('a rounded open edge does not turn a supported wide step into a ramp', () => {
  const train = (delta: number) =>
    [
      [0, 0],
      [10, 0],
      [20 + delta, 0],
      [20.002, 10],
      [30, 10],
      [39.999, 10],
      [40, 20],
      [50, 20],
      [56, 20],
      [61, 30],
      [70, 30],
      [79.999, 30],
      [80, 40],
    ].map(([ms, px]) => ({ ms, px }));
  const rows = train(0);
  const fit = fitMotion(rows);
  const plan = playback(fit);
  assert.deepEqual([57, 59, 60, 60.5].map((ms) => samplePlayback(plan, ms)), [20, 20, 30, 30]);
  for (const { ms, px } of rows) assert.equal(samplePlayback(plan, ms), px);
  assert(fit.validation.reasons.includes('unresolved-step-time'));
  assert((fit.segments as Segmented).jumpBrackets!.some((b) => b.before.ms === 56 && b.after.ms === 61));
  assert(!stepCuts(train(1e-7), []).some((g) => g.atMs === 60));
});

test('a retained plateau after an omitted join cannot reset a supported staircase clock', () => {
  const times = [
    0, 10, 20, 30, 40, 48, 55, 57, 59.996, 60.002, 62, 68, 69.998, 70.016, 75,
    79.995, 80.006, 85, 89.997, 90.004, 95, 99.995, 100,
  ];
  const offsets = [0, 0.1, 0.5, 1];
  const sourceClock = { delayMs: 0, durationMs: 100, offsets, progress: [...offsets] };
  const rows = times.map((ms) => ({ ms, px: ms < 50 ? ms : 10 * Math.floor(ms / 10) }));
  const fit = fitMotion(rows, { sourceClock });
  const plan = playback(fit);
  for (const row of rows) assert(Math.abs(samplePlayback(plan, row.ms) - row.px) < 1e-10);
  assert.equal(samplePlayback(plan, 70.002), 70);
  assert.equal(samplePlayback(plan, 69.9999), 60);
  assert((fit.segments as Segmented).jumpBrackets!.some((b) => b.before.ms === 69.998 && b.after.ms === 70.016));
  assert(fit.sourceTiming!.unresolvedTimesMs.includes(50));
  assert.equal(fit.acceptanceEligible, false);
});

test('two flat runs around a missing join can constrain grids without treating a tiny shift as a jump', () => {
  const rows = [
    [0, 0], [5, 0], [19.98, 0], [20.01, 12], [39.99, 12], [40.03, 24],
    [55, 24], [59.99999, 24], [63, 24.125], [73, 24.125],
    [79.98, 24.125], [80.01, 36.125], [99.99, 36.125], [100.03, 48.125],
    [115, 48.125], [120, 48.125],
  ].map(([ms, px]) => ({ ms, px }));
  const cuts = stepCuts(rows, [], [60]);
  assert.deepEqual(cuts.map((g) => g.atMs), [20, 40, 80, 100]);
  assert(cuts.every((g) => g.sourceGrid!.includes(60) && g.left.ms < g.atMs! && g.atMs! <= g.right.ms));
  assert.equal(stepCuts(rows, [], [60, 61]).length, 0);
  assert.equal(stepCuts(rows.map((p) => p.ms === 55 ? { ...p, px: 23 } : p), [], [60]).length, 0);
});

test('validation reports unresolved jumps even if only a fold needs brackets', () => {
  const times = [0, 400, 1000];
  for (const [start, period] of [[0, 200], [400, 300]]) {
    times.push(start + period);
    for (const t of [start, start + period])
      times.push(t + period / 10, t + period / 5, t + period - 0.004, t + period - 0.002);
  }
  const rows = times.sort((a, b) => a - b).map((ms) => ({
    ms,
    px: ms < 400 ? 15 * Math.floor(ms / 200) : 30 - 20 * Math.floor((ms - 400) / 300),
  }));
  const fit = fitMotion(rows, { keyframeTimesMs: [400] });
  assert.deepEqual((fit.segments as Segmented).parts.map((p) => (p as Extract<Part, { selected: 'steps' }>).steps.count), [2, 2]);
  assert.equal((fit.segments as Segmented).jumpBrackets, undefined);
  assert((fit.validation as Scored).prediction.widestBracketMs > 0);
  assert(fit.validation.reasons.includes('unresolved-step-time'));
  assert.equal(fit.validation.status, 'unstable');
});
