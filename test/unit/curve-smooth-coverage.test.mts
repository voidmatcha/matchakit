import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Sample } from '@matchakit/motion-fit';

const expectedTimesMs = Array.from({ length: 25 }, (_, i) => i * 40);
const smooth = (ms: number) => 15 + 0.04 * ms + 0.00013 * ms * ms;
const leg = (ms: number) => 18 * Math.max(0, 1 - Math.abs(ms - 375) / 3);
const seek = (refineRamps: boolean, excursion: boolean, extra?: (ms: number) => Partial<Sample>) => fitSeekableMotion({
  expectedTimesMs, maxSamples: 240, refineRamps,
  measure: (ms) => ({ ms, px: smooth(ms) + (excursion ? leg(ms) : 0), readbackMs: ms, ...extra?.(ms) }),
});

test('an apparently smooth monotone track can hide a short return', async () => {
  const initial = await seek(false, true);
  const clean = await seek(true, false);
  const changed = await seek(true, true);
  assert.equal(initial.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(changed.status, 'over-budget');
  assert.ok(changed.holdout.some(({ ms }) => leg(ms) > 0.5));
  assert.deepEqual(changed.requestsMs, clean.requestsMs);
  assert.deepEqual(changed.requestsMs.slice(0, initial.requestsMs.length), initial.requestsMs);
  assert.deepEqual(changed.training, initial.training);
  assert.deepEqual(changed.fit.validation, initial.fit.validation);
  assert.deepEqual(changed.reserved, initial.reserved);
  assert.ok(changed.requestsMs.length <= 240);
  assert.equal(changed.acquisition.status, 'unknown');
  assert.equal(changed.acceptanceEligible, false);
});

test('additional smooth checks retain invalid measurements and clock conflicts as failures', async () => {
  const base = await seek(false, false);
  const extra = await seek(true, false);
  const t = extra.requestsMs[base.requestsMs.length]!;
  assert.ok(Number.isFinite(t));
  for (const bad of [{ gapBefore: true }, { reason: 'lost' }, { ms: t + 0.001 }, { px: NaN }])
    await assert.rejects(seek(true, false, (ms) => ms === t ? bad : {}), RangeError);
  const conflict = await seek(true, false, (ms) => ms === t ? { readbackMs: 0 } : {});
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.notEqual(conflict.status, 'within-budget');
});

test('extra training on a smooth run resolves a short return without consulting checks', async () => {
  const run = (checks = new Set<number>()) => fitSeekableMotion({
    expectedTimesMs, maxSamples: 800, refineRamps: true,
    measure: (ms) => ({ ms, px: smooth(ms) + leg(ms) + (checks.has(ms) ? 5 : 0), readbackMs: ms }),
  });
  const result = await run();
  assert.ok(result.training.some(({ ms }) => leg(ms) > 1));
  assert.equal(result.status, 'within-budget');
  const plan = playback(result.fit);
  for (let ms = 369.031; ms < 381; ms += 0.071)
    assert.ok(Math.abs(samplePlayback(plan, ms) - smooth(ms) - leg(ms)) <= 0.5);
  const altered = await run(new Set(result.schedule.holdout));
  assert.deepEqual(result.training, altered.training);
  assert.deepEqual(result.requestsMs, altered.requestsMs);
  assert.deepEqual(result.fit.validation, altered.fit.validation);
  assert.equal(altered.status, 'over-budget');
});

test('check a brief return between smooth reversals without steering the fit', async () => {
  const times = Array.from({ length: 49 }, (_, i) => i * 20);
  const run = (refineRamps: boolean, height: number) => fitSeekableMotion({
    expectedTimesMs: times, maxSamples: 480, refineRamps,
    measure(ms) {
      const px = 7 * Math.sin(1.17 * 2 * Math.PI * ms / 960 + 0.23);
      return { ms, px: px + height * Math.max(0, 1 - Math.abs(ms - 374) / 3.1), readbackMs: ms };
    },
  });
  const initial = await run(false, 17);
  const clean = await run(true, 0);
  const detected = await run(true, 17);
  assert.equal(initial.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(detected.status, 'over-budget');
  assert.deepEqual(detected.requestsMs.slice(0, initial.requestsMs.length), initial.requestsMs);
  assert.deepEqual(detected.requestsMs, clean.requestsMs);
  assert.deepEqual(detected.training, initial.training);
  assert.deepEqual(detected.fit.segments, initial.fit.segments);
  assert.deepEqual(detected.fit.validation, initial.fit.validation);
  assert.deepEqual(detected.reserved, initial.reserved);
});
