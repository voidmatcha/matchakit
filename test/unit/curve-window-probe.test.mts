import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, fitSeekableMotion } from '@matchakit/motion-fit';
import type { Insufficient, WindowFit } from '@matchakit/motion-fit';

type Windowed = Exclude<WindowFit, Insufficient>;

function approach(origin: number, maxSamples: number, reverse = false) {
  return {
    expectedTimesMs: Array.from({ length: 31 }, (_, i) => origin + 10 * i),
    maxSamples,
    measure(ms: number) {
      const elapsed = ms - origin;
      const x = Math.max(0, 257.95 - (reverse ? 300 - elapsed : elapsed));
      return { ms, px: x * (1.516 + 0.000637 * x) };
    },
  };
}

for (const reverse of [false, true]) {
  test('measure the inferred window ' + (reverse ? 'start' : 'end') + ' with spare reads', async () => {
    const limited = await fitSeekableMotion(approach(120, 63, reverse));
    const result = await fitSeekableMotion(approach(120, 64, reverse));
    assert.equal(result.fit.selected, 'windowed');
    const at = reverse ? (result.fit.windowed as Windowed).startMs : (result.fit.windowed as Windowed).endMs;
    assert.equal(result.status, 'over-budget');
    assert.equal(result.fit.holdout.comparison!.worstMs, at);
    assert.deepEqual(result.requestsMs, [...limited.requestsMs, at]);
    assert.equal(result.requestsMs.length, 64);
    assert.deepEqual(result.training, limited.training);
    assert.deepEqual(result.reserved, limited.reserved);
    assert.deepEqual(result.fit.validation, limited.fit.validation);
    assert.deepEqual(result.holdout.filter(r => r.ms !== at), limited.holdout);
    const { training, schedule, holdout } = result;
    assert.deepEqual(fitMotion(training, { schedule, holdout }).holdout, result.fit.holdout);
    assert.throws(() => fitMotion(training, { schedule, holdout: limited.holdout }), /count/);
  });
}

test('an unavailable or mistimed extra seek cannot become a checked observation', async () => {
  const options = approach(0, 80);
  const limited = await fitSeekableMotion(approach(0, 63));
  const [probe] = limited.holdBoundaryProbes!;
  assert.equal(probe!.status, 'budget');
  assert.equal(probe!.method, 'window');
  for (const bad of [{ ms: probe!.ms + 1 }, { reason: 'target-removed' }]) {
    await assert.rejects(
      fitSeekableMotion({
        ...options,
        measure: (ms) => (ms === probe!.ms ? { ...options.measure(ms), ...bad } : options.measure(ms)),
      }),
      /Invalid position or mismatched clock/,
    );
  }
});
