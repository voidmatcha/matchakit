import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, Holdout, Comparison, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & { segments: Segmented; holdout: Holdout & { comparison: Comparison } };

function recording(sign: number, anchored: boolean) {
  const times = [0, 13, 28, 44, ...(anchored ? [50] : []), 61, 72, 93, 109, 135, 149,
    168, 191, 219, 231, 254, 268, 286, 299.998, 300, 325, 351, 369.998, 370,
    394, 415, 439.998, 440, 472, 494, 509.998, 510, 537, 558];
  const position = (ms: number) => {
    if (ms <= 50) return 28;
    if (ms < 240) return 28 + sign * 251 * sampleCubic((ms - 50) / 190, [0.31, 0.12, 0.66, 0.89]);
    return 28 + sign * (ms < 300 ? 251 : ms < 370 ? 208 : ms < 440 ? 236 : ms < 510 ? 195 : 210);
  };
  const rows = times.map(ms => ({ ms, px: Math.fround(position(ms)) }));
  return { rows, position, keyframeTimesMs: [...(anchored ? [50] : []), 300, 370, 440, 510] };
}

test('later measured jumps leave a delayed cubic arrival independently estimable', () => {
  for (const anchored of [false, true]) {
    for (const sign of [1, -1]) {
      const { rows, position, keyframeTimesMs } = recording(sign, anchored);
      const fit = fitMotion(rows, { keyframeTimesMs }) as Fit;
      const plan = playback(JSON.parse(JSON.stringify(fit)));
      for (const ms of [48, 56, 84, 120, 208, 238, 245, 299.998, 300, 369.998, 370, 439.998, 440, 509.998, 510])
        assert.ok(Math.abs(samplePlayback(plan, ms) - position(ms)) < 0.01, String(ms));
      const { entryBracket, departureBracket, jumpBrackets, parts } = fit.segments;
      assert.equal(fit.sampleCount, rows.length);
      assert.equal(fit.validation.status, 'unstable');
      assert.ok(fit.validation.reasons.includes('uncertain-hold-edge'));
      assert.equal(fit.acceptanceEligible, false);
      assert.equal(parts[1].selected, 'cubic');
      if (anchored) {
        assert.equal(parts[1].startMs, 50);
        assert.equal(departureBracket, undefined);
      } else assert.ok(Math.abs(departureBracket!.estimatedMs - 50) < 0.01);
      for (const t of [entryBracket!.estimatedMs, entryBracket!.reducedMs])
        assert.ok(entryBracket!.before.ms < t && t < entryBracket!.after.ms && Math.abs(t - 240) < 0.01);
      assert.deepEqual(jumpBrackets!.map(g => g.estimatedMs), [300, 370, 440, 510]);
      const bad = fitMotion(rows, { keyframeTimesMs, holdout: [{ ms: 84, px: 99 }, { ms: 241, px: 0 }] }) as Fit;
      assert.deepEqual(bad.segments, fit.segments);
      assert.equal(bad.holdout.status, 'over-budget');
    }
  }
});

test('an interior marker, conflicting movement or a wide jump prevents the projection', () => {
  const { rows, keyframeTimesMs } = recording(1, false);
  for (const fit of [
    fitMotion(rows, { keyframeTimesMs: [109, ...keyframeTimesMs] }),
    fitMotion(rows, { keyframeTimesMs: [254, ...keyframeTimesMs] }),
    fitMotion(rows.map(r => r.ms === 135 ? { ...r, px: r.px + 2 } : r), { keyframeTimesMs }),
    fitMotion(rows.filter(r => r.ms !== 299.998), { keyframeTimesMs }),
    fitMotion({ samples: rows, pixelStep: 1 }, { keyframeTimesMs }),
    fitMotion(rows, { sourceKeyframeTimesMs: keyframeTimesMs }),
  ] as Fit[]) assert.equal(fit.segments.entryBracket, undefined);
});
