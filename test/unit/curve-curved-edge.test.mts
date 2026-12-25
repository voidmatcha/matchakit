import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSeekableMotion } from '@matchakit/motion-fit';

test('a curved approach can hide a pulse at the edge of a hold', async () => {
  for (const reverse of [false, true]) {
    const run = (pulse: boolean) =>
      fitSeekableMotion({
        expectedTimesMs: Array.from({ length: 31 }, (_, i) => i * 10),
        maxSamples: 80,
        measure(ms) {
          const t = reverse ? 300 - ms : ms;
          const x = Math.max(0, t - 44);
          const transient = pulse && Math.abs(t - 44) < 0.01 ? 3 : 0;
          return { ms, px: x * (0.04 + 0.0001 * x) + transient };
        },
      });
    const control = await run(false);
    const shifted = await run(true);
    assert.equal(control.status, 'within-budget');
    assert.equal(shifted.status, 'over-budget');
    assert.deepEqual(control.training, shifted.training);
    assert.deepEqual(control.reserved, shifted.reserved);
  }
});
