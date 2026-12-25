import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Holdout } from '@matchakit/motion-fit';

const expectedTimesMs = Array.from({ length: 29 }, (_, i) => 35 * i + 3 * Math.sin(i));
const base = (ms: number) => 30 - ms * 0.045 + 0.04 * Math.sin(ms / 27);
const options = { expectedTimesMs, maxSamples: 510, refineRamps: true };

test('follow a short excursion or ramp on a drifting baseline', async () => {
  for (const returns of [true, false]) {
    const value = (ms: number) => base(ms) + 75 * Math.max(0, Math.min(1, (ms - 367) / 63, returns ? (480 - ms) / 50 : 1));
    const result = await fitSeekableMotion({ ...options, measure: (ms) => ({ ms, px: value(ms) }) });
    const plan = playback(result.fit);
    let peak = 0;
    for (let ms = 0.38; ms < expectedTimesMs.at(-1)!; ms += 0.53)
      peak = Math.max(peak, Math.abs(value(ms) - samplePlayback(plan, ms)));
    assert.ok(peak <= 0.5, String(peak));
    assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
    assert.ok(result.requestsMs.length <= options.maxSamples);
    const held = new Set(result.schedule.holdout);
    const changed = await fitSeekableMotion({
      ...options, measure: (ms) => ({ ms, px: value(ms) + (held.has(ms) ? 90 : 0) }),
    });
    assert.deepEqual(changed.requestsMs, result.requestsMs);
    assert.deepEqual(changed.training, result.training);
    assert.deepEqual(changed.fit.validation, result.fit.validation);
    assert.equal((changed.fit.holdout as Extract<Holdout, { status: 'over-budget' }>).misses.total, held.size);
  }
});

test('a noisy endpoint cannot hide a short leg from optional coverage checks', async () => {
  const expectedTimesMs = Array.from({ length: 21 }, (_, i) => i * 40);
  const measure = (ms: number) => ({ ms, px: 0.08 * ms + 0.4 * Math.cos(ms * Math.PI / 200) +
    36 * Math.max(0, 1 - Math.abs(ms - 290) / 5) });
  const opts = { expectedTimesMs, maxSamples: 220, measure };
  const original = await fitSeekableMotion(opts);
  const checked = await fitSeekableMotion({ ...opts, refineRamps: true });
  assert.equal(checked.status, 'over-budget');
  assert.ok(checked.holdout.some((r) => Math.abs(r.ms - 290) < 5 && r.px > 40));
  assert.deepEqual(checked.training, original.training);
  assert.deepEqual(checked.requestsMs.slice(0, original.requestsMs.length), original.requestsMs);
  assert.deepEqual(checked.fit.validation, original.fit.validation);
});
