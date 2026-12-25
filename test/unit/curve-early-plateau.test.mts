import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, Holdout, Comparison, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & { segments: Segmented; holdout: Holdout & { comparison: Comparison } };

function delayedStop(gap: number, sign: number, spacing: number) {
  const times = [40, 90, ...Array.from({ length: 5 }, (_, i) => 160 + i * spacing)];
  const samples = [{ ms: 0, px: 0 }];
  const fineTimesMs: number[] = [], holdout: { ms: number; px: number }[] = [];
  let px = 0;
  for (const [index, at] of times.entries()) {
    const next = px + sign * (index < 3 ? 30 : -19);
    for (const dt of [-0.0049, -0.0048, -0.0042, -0.004, 0.004, 0.0042, 0.0048, 0.0049]) {
      const ms = at + dt;
      samples.push({ ms, px: dt < 0 ? px : next });
      if (Math.abs(dt) === 0.004) fineTimesMs.push(ms);
    }
    holdout.push({ ms: at - 0.001, px }, { ms: at + 0.001, px: next });
    px = next;
  }
  samples.push({ ms: times.at(-1)! + gap, px });
  return { samples, fineTimesMs, holdout };
}

test('a measured final plateau must not move earlier switches with the recording end', () => {
  for (const sign of [1, -1]) {
    for (const spacing of [68, 100]) {
      for (const gap of [0.0055, 0.00595]) {
        const { samples, fineTimesMs, holdout } = delayedStop(gap, sign, spacing);
        const fit = fitMotion(samples, { fineTimesMs, holdout }) as Fit;
        assert.equal(fit.holdout.comparison.maxErrorPx, 0);
        assert.ok(!fit.segments.reasons.includes('estimated-step-period'));
        assert.ok(fit.validation.reasons.includes('unresolved-step-time'));
        const plan = playback(fit);
        for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
        const wrong = holdout.map((r, i) => i === 9 ? { ...r, px: r.px + 1 } : r);
        const contradicted = fitMotion(samples, { fineTimesMs, holdout: wrong }) as Fit;
        assert.deepEqual(contradicted.segments, fit.segments);
        assert.equal(contradicted.holdout.status, 'over-budget');
      }
    }
  }
});
