import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & {
  segments: Segmented & { jumpBrackets: NonNullable<Segmented['jumpBrackets']> };
};

function recording(shift = 0, sign = 1) {
  const rows = [{ ms: 0, px: 0 }];
  const fineTimesMs: number[] = [];
  let px = 0;
  for (const [i, at] of [50, 100, 180, 260 + shift, 340, 419.999].entries()) {
    const next = px + sign * (i < 2 ? 20 : -10);
    for (const dt of [-0.004, -0.003, -0.002, 0.003, 0.004, 0.005]) {
      if (at + dt >= 420) continue;
      rows.push({ ms: at + dt, px: dt < 0 ? px : next });
    }
    const delta = i === 4 ? 0.00001 : 0.001;
    fineTimesMs.push(at - delta, at + delta / 2);
    rows.push({ ms: at - delta, px }, { ms: at + delta / 2, px: next });
    px = next;
  }
  rows.push({ ms: 420, px });
  rows.sort((a, b) => a.ms - b.ms);
  return fitMotion(rows, { fineTimesMs }) as Fit;
}

test('a reversed staircase bounds earlier estimates using the retained periods', () => {
  for (const sign of [-1, 1]) {
    const fit = recording(0, sign);
    const plan = playback(fit);
    assert.equal(samplePlayback(plan, 180.0002), sign * 30);
    assert.equal(samplePlayback(plan, 179.9998), sign * 40);
    assert.ok(fit.segments.reasons.includes('estimated-step-period'));
    assert.equal(fit.validation.status, 'unstable');
    assert.ok(fit.validation.reasons.includes('unresolved-step-time'));
    for (const { before, after, estimatedMs } of fit.segments.jumpBrackets) {
      assert.ok(before.ms < estimatedMs && estimatedMs <= after.ms);
      assert.equal(samplePlayback(plan, before.ms), before.px);
      assert.equal(samplePlayback(plan, after.ms), after.px);
    }
  }
});

test('a conflicting period leaves the independent jump estimate intact', () => {
  const fit = recording(1);
  assert.ok(!fit.segments.reasons.includes('estimated-step-period'));
  assert.equal(samplePlayback(playback(fit), 180.0002), 40);
});
