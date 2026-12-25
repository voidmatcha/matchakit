import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';

// A sparse view of the first three turns can look like a damped spring.
// A joint fit is possible on the original clock.
function trace(step: number) {
  const knots = [[0, 0], [73, 0], [362, 210], [411, 210], [638, 53], [818, 105], [1000, 0]] as [number, number][];
  const rows = [{ ms: 0, px: 0 }];
  for (let t = step; rows.at(-1)!.ms < 1000; t += step) {
    const ms = Math.min(t, 1000);
    const i = knots.findIndex(([time]) => time >= ms);
    const [from, a] = knots[i - 1]!, [to, b] = knots[i]!;
    const x = (ms - from) / (to - from);
    const progress = i === knots.length - 1 ? x : sampleCubic(x, [0.31, 0.11, 0.76, 0.55]);
    rows.push({ ms, px: a + (b - a) * progress });
  }
  return rows;
}

test('a missing first fold does not discard later measured misses or imply a pooled score', () => {
  const samples = trace(19);
  const fit = fitMotion(samples);
  const { validation } = fit;
  assert.equal(validation.status, 'insufficient');
  assert.deepEqual(validation.reasons, ['missing-fold-fit']);
  assert.equal((validation as { prediction?: unknown }).prediction, undefined);
  assert.ok(validation.partial);
  const { missing, completed, scoredCount, unscoredCount, overBudget } = validation.partial;
  assert.deepEqual(missing.map((m) => m.phase), [0, 2]);
  assert.ok(missing.every((m) => m.segmentReason === 'decaying-oscillation'));
  assert.deepEqual(completed.map((f) => f.phase), [1]);
  const omitted = (_: unknown, i: number) => i > 0 && i < samples.length - 1 && i % 3 === 1;
  const testRows = samples.filter(omitted);
  const plan = playback(fitMotion(samples.filter((r, i) => !omitted(r, i)), { validate: false }));
  const errors = testRows.map(({ ms, px }) => Math.abs(px - samplePlayback(plan, ms)));
  assert.equal(scoredCount, testRows.length);
  assert.equal(unscoredCount, missing[0].sampleCount + missing[1].sampleCount);
  assert.equal(scoredCount + unscoredCount, samples.length - 2);
  assert.equal(overBudget, errors.filter((e) => e > fit.maxErrorPx).length);
  assert.ok(overBudget > 0);
  assert.equal(completed[0].maxErrorPx, Math.max(...errors));
  assert.equal(fit.acceptanceEligible, false);
});

test('retain zero coverage explicitly and omit diagnostics on disabled or complete checks', () => {
  const samples = trace(23);
  const v = fitMotion(samples).validation;
  assert.equal(v.status, 'insufficient');
  assert.ok(v.partial);
  assert.deepEqual(v.partial.missing.map((m) => m.phase), [0, 1, 2]);
  assert.equal(v.partial.unscoredCount, samples.length - 2);
  assert.equal(v.partial.scoredCount, 0);
  assert.deepEqual(v.partial.completed, []);
  assert.equal((v as { prediction?: unknown }).prediction, undefined);
  assert.deepEqual(fitMotion(samples, { validate: false }).validation, { status: 'unchecked', reasons: [] });
  const line = fitMotion(samples.map(({ ms }) => ({ ms, px: ms / 10 })));
  assert.equal(line.validation.status, 'stable');
  assert.equal((line.validation as { partial?: unknown }).partial, undefined);
});
