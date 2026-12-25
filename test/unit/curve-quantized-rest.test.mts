import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';

test('repeated positions on a noisy rest do not hide a short excursion from optional checks', async () => {
  const expectedTimesMs = Array.from({ length: 51 }, (_, i) => 20 * i);
  const run = (height: number, refineRamps: boolean) => fitSeekableMotion({
    expectedTimesMs, maxSamples: 401, refineRamps,
    measure(ms) {
      const baseline = Math.max(0, Math.min(1, (ms - 100) / 100, (900 - ms) / 100)) * 35;
      const jitter = Math.floor(ms / 60) % 2 ? 0.125 : 0;
      const pulse = height * Math.max(0, 1 - Math.abs(ms - 427.5) / 1.4);
      return { ms, px: baseline + jitter + pulse, readbackMs: ms, resolutionMs: null };
    },
  });
  const prior = await run(12, false);
  const clean = await run(0, true);
  const hidden = await run(12, true);
  assert.equal(prior.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(hidden.status, 'over-budget');
  assert.deepEqual(hidden.requestsMs, clean.requestsMs);
  assert.deepEqual(hidden.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
  assert.deepEqual(hidden.training, prior.training);
  assert.deepEqual(hidden.reserved, prior.reserved);
  assert.deepEqual(hidden.fit.validation, prior.fit.validation);
  assert.equal(hidden.acquisition.status, 'unknown');
  assert.equal(hidden.acquisition.collisions.length, 0);
});
