import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit } from '@matchakit/motion-fit';

test('multiplication before division can move a jump without changing any retained level', () => {
  const durationMs = 960;
  const count = 7;
  const times = [
    0,
    ...Array.from({ length: count * 6 }, (_, i) => durationMs * ((i + 0.25) / (count * 6))),
    durationMs,
  ];
  for (const jumps of [count - 1, count]) {
    const value = (ms: number) => -20 * Math.min(jumps, Math.floor((count * ms) / durationMs));
    const samples = times.map((ms) => ({ ms, px: value(ms) }));
    const sourceClock = { delayMs: 0, durationMs, offsets: [0, 1], progress: [0, 1] };
    const fit = fitMotion(samples, { sourceClock });
    const plan = playback(fit);
    const ms = 411.4285714285714;
    assert.equal(Math.abs(samplePlayback(plan, ms) - value(ms)), 20);
    const covers = (cut: NonNullable<MotionFit['stepClockAmbiguity']>[number]) => cut.earliestMs <= ms && ms < cut.latestMs;
    assert.ok(fit.stepClockAmbiguity?.some(covers));
    const retained = [...samples, { ms, px: samplePlayback(plan, ms) }].sort((a, b) => a.ms - b.ms);
    const refit = fitMotion(retained, { sourceClock });
    assert.equal(refit.selected, 'steps');
    assert.ok(!refit.stepClockAmbiguity?.some(covers));
  }
});
