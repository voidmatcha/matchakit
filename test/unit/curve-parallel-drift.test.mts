import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Sample } from '@matchakit/motion-fit';

const expectedTimesMs = Array.from({ length: 34 }, (_, i) => i * 31 + Math.sin(i) * 4);
const start = 383.742;
const seek = (px: (ms: number) => number, refineRamps: boolean, maxSamples = 500) => fitSeekableMotion({
  expectedTimesMs, maxSamples, refineRamps,
  measure: (ms) => ({ ms, px: px(ms), readbackMs: ms, resolutionMs: null }),
});

for (const width of [0, 0.087, 8.96]) {
  test('resolve a change between parallel tracks with width ' + width, async () => {
    const value = (ms: number) => Math.fround(28 + ms * 0.11 -
      84 * (ms < start ? 0 : width ? Math.min(1, (ms - start) / width) : 1));
    const old = await seek(value, false);
    const result = await seek(value, true);
    assert.deepEqual(result.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
    assert.deepEqual(result.reserved.timesMs, old.reserved.timesMs);
    for (const [i, ms] of old.schedule.fit.entries()) assert.equal(result.schedule.fit.indexOf(ms) % 3, i % 3);
    for (const ms of old.schedule.holdout) assert.ok(result.schedule.holdout.includes(ms));
    assert.equal(result.training.length - 1, result.fit.holdout.coveredIntervals);
    assert.equal(result.acquisition.status, 'unknown');
    assert.equal(result.acceptanceEligible, false);
    assert.ok(result.requestsMs.length <= 500);
    const plan = playback(result.fit);
    const times = [start - 0.0001, start + width + 0.0001];
    if (width) for (let i = 1; i < 100; i++) times.push(start + width * i / 100);
    for (let ms = 0.137; ms < expectedTimesMs.at(-1)!; ms += 0.27) times.push(ms);
    const max = Math.max(...times.map((ms) => Math.abs(value(ms) - samplePlayback(plan, ms))));
    assert.ok(max <= 0.5, String(max));
  });
}

test('extra reads keep checks independent and cannot hide a clock conflict', async () => {
  const value = (ms: number) => 5 - ms * 0.06 + (ms < start ? 0 : 48);
  const base = await seek(value, false);
  const refined = await seek(value, true);
  const first = refined.requestsMs[base.requestsMs.length];
  assert.ok(Number.isFinite(first));
  const held = new Set(refined.schedule.holdout);
  const changed = await seek((ms) => value(ms) + (held.has(ms) ? 51 : 0), true);
  assert.deepEqual(changed.requestsMs, refined.requestsMs);
  assert.deepEqual(changed.training, refined.training);
  assert.deepEqual(changed.fit.validation, refined.fit.validation);
  assert.equal(changed.status, 'over-budget');
  const run = (extra: Partial<Sample>) => fitSeekableMotion({
    expectedTimesMs, maxSamples: 500, refineRamps: true,
    measure: (ms) => ({ ms, px: value(ms), readbackMs: ms, ...(ms === first ? extra : {}) }),
  });
  for (const invalid of [{ gapBefore: true }, { ms: first + 0.001 }, { px: NaN }])
    await assert.rejects(run(invalid), RangeError);
  const conflict = await run({ readbackMs: 0 });
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.notEqual(conflict.status, 'within-budget');
});
