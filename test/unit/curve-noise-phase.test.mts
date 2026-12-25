import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';

test('a second diagnostic phase catches noise-masked motion between existing checks', async () => {
  const expectedTimesMs = Array.from({ length: 41 }, (_, i) => i * 24);
  const run = (height: number, maxSamples: number, change?: (ms: number) => object) => fitSeekableMotion({
    expectedTimesMs, maxSamples, refineRamps: true,
    measure(ms) {
      const rest = Math.max(0, Math.min(96, ms - 24, 936 - ms)) + 0.04 * Math.sin(ms);
      const px = rest + height * Math.max(0, 1 - Math.abs(ms - 457.5) / 1.1);
      return { ms, px, readbackMs: ms, ...change?.(ms) };
    },
  });
  const prior = await run(15, 321);
  const clean = await run(0, 641);
  const pulse = await run(15, 641);
  assert.equal(prior.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(pulse.status, 'over-budget');
  assert.deepEqual(pulse.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
  assert.deepEqual(pulse.requestsMs, clean.requestsMs);
  assert.ok(pulse.requestsMs.length <= 641);
  assert.deepEqual(pulse.training, prior.training);
  assert.deepEqual(pulse.reserved, prior.reserved);
  assert.deepEqual(pulse.fit.validation, prior.fit.validation);
  assert.equal(pulse.acquisition.status, 'unknown');
  const last = pulse.requestsMs.at(-1);
  const changed = (row: object) => run(0, 641, (ms: number) => ms === last ? row : {});
  for (const bad of [{ px: NaN }, { ms: last! + 1 }, { gapBefore: true }])
    await assert.rejects(changed(bad), RangeError);
  const conflict = await changed({ readbackMs: 0 });
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.equal(conflict.status, 'partial');
});
