import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSeekableMotion } from '@matchakit/motion-fit';
import type { Validation } from '@matchakit/motion-fit';

test('keeps support on both sides when a staircase cut nearly coincides with a seed', async () => {
  for (const shift of [-0.001, 0.001]) {
    const durationMs = 2400;
    const offsets = [0, (480 + shift) / durationMs, (1380 + shift) / durationMs, 1];
    const expectedTimesMs = Array.from({ length: 61 }, (_, i) => i * 40);
    const result = await fitSeekableMotion({
      expectedTimesMs,
      sourceClock: { delayMs: 0, durationMs, offsets, progress: offsets },
      maxSamples: 768,
      measure(ms) {
        const level = Math.max(0, Math.min(10, Math.floor((ms - 480 - shift) / 90)));
        return { ms, px: 12 * level };
      },
    });
    assert.equal(result.status, 'within-budget');
    assert.equal(new Set(result.requestsMs).size, result.requestsMs.length);
    assert.ok(result.requestsMs.length <= 768);
    assert.ok((result.fit.sourceTiming!.validation as Extract<Validation, { status: 'stable' | 'unstable' }>).folds.every((f) => f.maxErrorPx <= 0.5));
  }
});

test('a hidden pulse next to a seed-aligned jump stays visible to independent checks', async () => {
  const offsets = [0, 480.001 / 2400, 1380.001 / 2400, 1];
  const result = await fitSeekableMotion({
    expectedTimesMs: Array.from({ length: 61 }, (_, i) => i * 40),
    sourceClock: { delayMs: 0, durationMs: 2400, offsets, progress: offsets },
    maxSamples: 768,
    measure(ms) {
      const level = Math.max(0, Math.min(10, Math.floor((ms - 480.001) / 90)));
      return { ms, px: 12 * level + (ms > 829 && ms < 831 ? 4 : 0) };
    },
  });
  assert.equal(result.status, 'over-budget');
  assert.equal(result.fit.holdout.comparison!.worstMs, 830);
  assert.ok(!result.training.some(({ ms }) => ms === 830));
  assert.equal(result.acceptanceEligible, false);
});
