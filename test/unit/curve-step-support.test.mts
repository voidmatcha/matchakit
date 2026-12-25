import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Validation } from '#motion-fit/types.js';

type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;

const expectedTimesMs = [...Array.from({ length: 21 }, (_, i) => i * 25), 1000];
const sourceClock = { delayMs: 0, durationMs: 1000, offsets: [0, 0.5, 1], progress: [0, 0.5, 1] };
const seek = (value: (ms: number) => number, maxSamples: number) =>
  fitSeekableMotion({ expectedTimesMs, sourceClock, maxSamples, measure: (ms) => ({ ms, px: value(ms) }) });

test('an isolated level between confirmed steps survives every source fold', async () => {
  for (const direction of [-1, 1]) {
    const value = (ms: number) =>
      ms < 500 ? ms / 5 : 100 + direction * 10 * Math.floor(((ms - 500) / 500) * 11);
    const result = await seek(value, 512);
    assert.equal(result.status, 'within-budget');
    assert((result.fit.sourceTiming!.validation as Scored).folds.every((f) => f.maxErrorPx <= 0.5));
    const plan = playback(result.fit);
    for (let i = 1; i < 11; i++) {
      for (const side of [-0.01, 0.01]) {
        const ms = 500 + 500 * (i / 11) + side;
        assert.ok(Math.abs(samplePlayback(plan, ms) - value(ms)) <= 0.5);
      }
    }
    assert.equal(result.acceptanceEligible, false);
  }
});

test('spare reads keep existing measurements and their original fold assignments', async () => {
  const value = (ms: number) => (ms < 500 ? ms / 5 : 100 - 10 * Math.floor(((ms - 500) / 500) * 11));
  const tight = await seek(value, 250);
  const full = await seek(value, 512);
  assert.equal(tight.status, 'over-budget');
  assert.ok(tight.requestsMs.length <= 250);
  assert.ok(full.requestsMs.length <= 512);
  assert.equal(new Set(full.requestsMs).size, full.requestsMs.length);
  assert.deepEqual(tight.reserved.timesMs, full.reserved.timesMs);
  for (const [i, row] of tight.training.entries()) {
    const j = full.training.findIndex((r) => r.ms === row.ms);
    assert.deepEqual(full.training[j], row);
    assert.equal(j % 3, i % 3);
  }
  for (const row of tight.holdout) assert.deepEqual(full.holdout.find((r) => r.ms === row.ms), row);
});
