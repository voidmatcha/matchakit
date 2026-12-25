import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import { fitForSampling } from '#motion-fit/motion.js';
import type { Insufficient, MotionFit } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;

function staircase(target: number, sign: number, { shift = 0, wide = false } = {}) {
  const rows = [{ ms: 0, px: 0 }];
  const fineTimesMs = [];
  let px = 0;
  for (const [i, at] of [70, 120, 170, 220, 300, 380 + shift, 460, 539.999].entries()) {
    const next = px + (i < 4 ? 20 : -20) * sign;
    // Earlier readings on this level were too far apart to support a center.
    const outer = i === target ? 0.02 : 0.003;
    // Offset the neighboring midpoints to test a local grid that
    // disagrees with the independently constrained return period.
    const neighbor = wide && target === 4 && Math.abs(i - target) === 1;
    const before = i === target ? (wide ? -0.00004 : -0.000016) : -0.000002;
    const after = wide && i === target ? 0.00004 : neighbor ? 0.000018 : 0.000002;
    for (const dt of [-outer, -0.002, before, after, 0.002, outer]) {
      if (at + dt >= 540) continue;
      rows.push({ ms: at + dt, px: dt < 0 ? px : next });
      if (dt === before || dt === after) fineTimesMs.push(at + dt);
    }
    px = next;
  }
  rows.push({ ms: 540, px });
  return { rows, options: { fineTimesMs } };
}

test('a current bracket without an earlier center still obeys the supported period', () => {
  for (const [target, ms, old] of [[1, 120, 20], [4, 300, 80]]) {
    for (const sign of [-1, 1]) {
      const { rows, options } = staircase(target, sign);
      const fit = fitMotion(rows, options);
      const plan = playback(fit);
      const prior = fitForSampling(rows, options);
      assert.notEqual(samplePlayback(playback(prior), ms - 0.000005), sign * old);
      assert.equal(samplePlayback(plan, ms - 0.000005), sign * old);
      assert.equal(fit.validation.status, 'unstable');
      assert.ok(fit.validation.reasons.includes('unresolved-step-time'));
      assert.deepEqual((fit.segments as Segmented).jumpBrackets!.at(-1), (prior.segments as Segmented).jumpBrackets!.at(-1));
      for (const { before, after, estimatedMs } of (fit.segments as Segmented).jumpBrackets!) {
        assert.ok(before.ms < estimatedMs && estimatedMs <= after.ms);
      }
      for (const r of rows) assert.equal(samplePlayback(plan, r.ms), r.px);
    }
  }
});

test('a conflicting return period leaves the independent midpoint intact', () => {
  const { rows, options } = staircase(4, 1, { shift: 1 });
  const fit = fitMotion(rows, options);
  assert.equal(samplePlayback(playback(fit), 299.999995), 60);
  assert.deepEqual((fit.segments as Segmented).jumpBrackets, (fitForSampling(rows, options).segments as Segmented).jumpBrackets);
});

test('the first new level and a local grid estimate both respect the return period', () => {
  for (const [target, ms, old] of [[6, 460, 40], [4, 300, 80]]) {
    const { rows, options } = staircase(target, 1, { wide: true });
    const prior = fitForSampling(rows, options);
    const fit = fitMotion(rows, options);
    const probe = ms + 0.000005;
    assert.equal(samplePlayback(playback(prior), probe), old);
    assert.equal(samplePlayback(playback(fit), probe), old - 20);
    assert.equal(fit.validation.status, 'unstable');
    for (const r of rows) assert.equal(samplePlayback(playback(fit), r.ms), r.px);
  }
});
