import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, samplePlayback, sampleCubic } from '@matchakit/motion-fit';
import type { MotionFit, Holdout, Comparison, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & { segments: Segmented; holdout: Holdout & { comparison: Comparison } };

function trace(sign: number) {
  const times = [0, 18, 34, 59, 78, 103, 129, 147, 172, 196, 220, 251, 282,
    299.998, 300, 343, 377.998, 378, 394, 449.998, 450, 482, 510];
  const position = (t: number) => {
    if (t <= 48) return 20;
    if (t < 235) return 20 + sign * 210 * sampleCubic((t - 48) / 187, [0.27, 0.45, 0.72, 0.57]);
    return 20 + sign * (t < 300 ? 210 : t < 378 ? 190 : t < 450 ? 160 : 175);
  };
  return { rows: times.map(ms => ({ ms, px: position(ms) })), position };
}

test('eight moving readings between measured holds support two independent edge refits', () => {
  for (const sign of [-1, 1]) {
    const { rows, position } = trace(sign);
    const fit = fitMotion(rows) as Fit;
    const plan = playback(JSON.parse(JSON.stringify(fit)));
    for (const ms of [42, 48, 52, 66, 181, 228, 235, 245, 299.998, 300, 377.998, 378, 449.998, 450])
      assert.ok(Math.abs(samplePlayback(plan, ms) - position(ms)) < 0.001, String(ms));
    assert.equal(fit.sampleCount, rows.length);
    assert.equal(fit.acceptanceEligible, false);
    assert.equal(fit.validation.status, 'unstable');
    assert.ok(fit.validation.reasons.includes('sparse-leg'));
    assert.equal(fit.segments.jumpBrackets!.length, 3);
    for (const [bracket, t] of [[fit.segments.departureBracket, 48], [fit.segments.entryBracket, 235]] as [
      NonNullable<Segmented['entryBracket']>,
      number
    ][]) {
      for (const ms of [bracket.estimatedMs, bracket.reducedMs])
        assert.ok(ms > bracket.before.ms && ms < bracket.after.ms && Math.abs(ms - t) < 0.001);
    }
    const changed = fitMotion(rows, { holdout: [{ ms: 43, px: 99 }, { ms: 230, px: 110 }] }) as Fit;
    assert.deepEqual(changed.segments, fit.segments);
    assert.equal(changed.holdout.status, 'over-budget');
  }
});

test('a short approach needs repeated rest, consistent motion, and localized cuts', () => {
  const { rows } = trace(1);
  for (const input of [
    rows.slice(2),
    rows.filter(r => r.ms !== 103),
    rows.map(r => r.ms === 147 ? { ...r, px: r.px + 1 } : r),
    rows.map(r => r.ms === 299.998 ? { ...r, ms: 295 } : r),
    { samples: rows, pixelStep: 1 },
  ]) assert.equal((fitMotion(input) as Fit).segments.entryBracket, undefined);
});

test('both reduced edge fits need distributed support and no timing hints', () => {
  const { rows, position } = trace(1);
  for (const moving of [
    [59, 132, 148, 163, 178, 193, 207, 220],
    [59, 72, 84, 99, 113, 128, 141, 220],
  ]) {
    const samples = [...rows.slice(0, 3), ...moving.map(ms => ({ ms, px: position(ms) })), ...rows.slice(11)];
    assert.equal((fitMotion(samples) as Fit).segments.entryBracket, undefined);
  }
  assert.equal((fitMotion(rows, { keyframeTimesMs: [103] }) as Fit).segments.entryBracket, undefined);
  assert.equal((fitMotion(rows, { sourceKeyframeTimesMs: [48, 235] }) as Fit).segments.entryBracket, undefined);
});
