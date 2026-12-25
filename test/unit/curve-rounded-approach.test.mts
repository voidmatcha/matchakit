import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSeekableMotion } from '@matchakit/motion-fit';

function staircase(direction: number, pulse: boolean, maxSamples = 512) {
  const start = 1000;
  const cut = start + start / 3;
  return fitSeekableMotion({
    expectedTimesMs: [...Array.from({ length: 21 }, (_, i) => 50 * i), 1035, 2000],
    sourceClock: { delayMs: 0, durationMs: 2000, offsets: [0, 0.5, 1], progress: [0, 0.5, 1] },
    maxSamples,
    measure(ms) {
      const distance =
        ms < start ? 128 * (1 - ms / start) ** 2 : 12 * Math.floor(((ms - start) / start) * 9);
      const excursion = pulse && Math.abs(ms - cut) < 0.0002 ? 6 : 0;
      return { ms, px: direction * (256 - distance + excursion) };
    },
  });
}

for (const direction of [1, -1]) {
  test(`check step sides after a rounded approach in direction ${direction}`, async () => {
    const clean = await staircase(direction, false);
    const hidden = await staircase(direction, true);
    const start = clean.training.findIndex(({ ms }) => ms === 1000);
    assert.equal(clean.training[start - 1].px, clean.training[start].px);
    assert.equal(clean.status, 'within-budget');
    assert.equal(hidden.status, 'over-budget');
    assert.deepEqual(hidden.training, clean.training);
    assert.deepEqual(hidden.reserved, clean.reserved);
    assert.deepEqual(hidden.fit.validation, clean.fit.validation);
    const delta = hidden.holdout.map(({ ms, px }, i) => {
      assert.equal(ms, clean.holdout[i].ms);
      return Math.abs(px - clean.holdout[i].px);
    });
    assert.equal(Math.max(...delta), 6);
    assert.equal(new Set(hidden.requestsMs).size, hidden.requestsMs.length);
  });
}

test('rounded approach respects a tight acquisition budget', async () => {
  const result = await staircase(1, true, 295);
  assert.ok(result.requestsMs.length <= 295);
  assert.equal(result.requestsMs.length, result.training.length + result.holdout.length);
});
