import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { SegmentedMotion } from '@matchakit/motion-fit';
type Segmented = SegmentedMotion;

function record({ sign = 1, shift = 0, uneven = 0, returnShift = 0, conflict = false } = {}) {
  const rows = [{ ms: 0, px: 0 }];
  const fineTimesMs = [];
  let px = 0;
  const times = [70, 120, 170 + shift, 220, 300, 380 + returnShift, 460, 539.999];
  // The return alone can support a different turn inside the wide gap.
  if (conflict) times.splice(4, 3, 300.0006, 380.0004, 460.0002);
  for (const [i, at] of times.entries()) {
    const next = px + sign * (i < 4 ? 20 : -20) + (i === 1 ? uneven : 0);
    const delta = i === 0 || i === 2 || (conflict && i > 3) ? 0.0001 : 0.001;
    for (const dt of [-0.004, -0.003, -0.002, -delta, delta / 2, 0.003, 0.004, 0.005]) {
      if (at + dt >= 540) continue;
      rows.push({ ms: at + dt, px: dt < 0 ? px : next });
      if (dt === -delta || dt === delta / 2) fineTimesMs.push(at + dt);
    }
    px = next;
  }
  rows.push({ ms: 540, px });
  return { fit: fitMotion(rows, { fineTimesMs }), rows };
}

test('a delayed outbound staircase constrains its interior without assuming a start time', () => {
  for (const sign of [-1, 1]) {
    const { fit, rows } = record({ sign });
    const plan = playback(fit);
    assert.equal(samplePlayback(plan, 120.0001), sign * 40);
    assert.equal(samplePlayback(plan, 119.9999), sign * 20);
    assert.equal(samplePlayback(plan, 220.0002), sign * 80);
    assert.equal(samplePlayback(plan, 300.0002), sign * 60);
    assert.ok((fit.segments as Segmented).reasons.includes('estimated-step-period'));
    assert.equal(fit.validation.status, 'unstable');
    assert.ok(fit.validation.reasons.includes('unresolved-step-time'));
    assert.equal((fit.segments as Segmented).jumpBrackets!.length, 8);
    for (const { before, after, estimatedMs } of (fit.segments as Segmented).jumpBrackets!) {
      assert.ok(before.ms < estimatedMs && estimatedMs <= after.ms);
      assert.ok(rows.some((r) => r.ms === before.ms && r.px === before.px));
      assert.ok(rows.some((r) => r.ms === after.ms && r.px === after.px));
    }
    for (const row of rows) assert.equal(samplePlayback(plan, row.ms), row.px);
  }
});

test('inconsistent timing or unequal heights leave the earlier independent cut intact', () => {
  for (const options of [{ shift: 1 }, { uneven: 1 }, { returnShift: 1 }, { conflict: true }]) {
    const { fit } = record(options);
    assert.equal(samplePlayback(playback(fit), 120.0001), 20);
  }
});
