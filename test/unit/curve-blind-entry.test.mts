import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, fitSeekableMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { Holdout, Part, SeekableResult, SegmentedMotion } from '#motion-fit/types.js';

type Segmented = SegmentedMotion;
type Missed = Extract<Holdout, { status: 'over-budget' }>;
type CubicPart = Extract<Part, { selected: 'cubic' }>;
type Measured = Extract<SeekableResult['joinProbes'][number], { status: 'measured' }>;

function recording({ sign = 1, straight = false, flat = false, count = 7, start = 84.23, shift = 0 } = {}) {
  const duration = 523.45, period = 71.5;
  const cut = start + duration;
  const end = cut + count * period;
  const px = (t: number) => {
    const progress = (t - start) / duration;
    const u = straight ? progress : sampleCubic(Math.min(1, progress), [0.22, 0.08, 0.72, flat ? 1 : 0.81]);
    return sign * (t < cut ? -74 + u * 220 : 146 + shift - 19 * Math.floor((t - cut) / period));
  };
  const times = Array.from({ length: 22 }, (_, i) => start + (duration * i) / 22);
  for (let j = 0; j < count; j++)
    for (const f of j ? [0.09, 0.42, 0.9] : [0.65, 0.89]) times.push(cut + (j + f) * period);
  times.push(end);
  return { samples: times.map((ms) => ({ ms, px: Math.fround(px(ms)) })), px, cut, end, period, start };
}

test('recover a staircase after a moving approach without a source clock', () => {
  for (const sign of [1, -1])
    for (const straight of [true, false]) {
      const { samples, cut, start, period, px } = recording({ sign, straight });
      const snapshot = structuredClone(samples);
      const fit = fitMotion(samples);
      assert.deepEqual(samples, snapshot);
      assert.equal(fit.sampleCount, samples.length);
      assert.equal(fit.sourceTiming, undefined);
      assert.equal(fit.selectionReason, 'estimated-keyframes');
      assert.equal(fit.validation.status, 'unstable');
      assert.ok(fit.validation.reasons.includes('unresolved-step-time'));
      const { entryBracket, jumpBrackets } = fit.segments as Segmented;
      assert.ok(entryBracket!.before.ms < cut && entryBracket!.after.ms > cut);
      assert.ok(Math.abs(entryBracket!.estimatedMs - cut) < 0.001);
      assert.equal(jumpBrackets!.length, 7);
      assert.ok(jumpBrackets!.every((b) => b.before.ms < b.estimatedMs && b.estimatedMs <= b.after.ms));
      const plan = playback(JSON.parse(JSON.stringify(fit)));
      for (let i = 0; i < 7; i++)
        for (const side of [-0.01, 0.01]) {
          const ms = cut + i * period + side;
          assert.ok(Math.abs(samplePlayback(plan, ms - start) - px(ms)) < 0.001);
        }
    }
});

test('a blind estimate cannot replace markers or excuse unsupported observations', () => {
  const { samples } = recording();
  const copy = structuredClone(samples);
  copy[26].px += 1;
  for (const fit of [
    fitMotion({ samples, pixelStep: 0.1 }),
    fitMotion(samples, { keyframeTimesMs: [samples[5].ms] }),
    fitMotion(samples, { sourceKeyframeTimesMs: [samples[5].ms + 0.01] }),
    fitMotion(copy),
    fitMotion(samples.filter((_, i) => i !== 22)),
    fitMotion(recording({ shift: -30 }).samples),
    fitMotion(samples.filter((_, i) => i < 8 || i >= 22)),
  ]) assert.equal((fit.segments as Segmented).entryBracket, undefined);
});

test('two timings can agree on every observation but disagree at an independent jump probe', () => {
  const { samples, cut, period, px } = recording();
  const holdout = [cut + period + 0.02, cut + period + 0.04].map((ms) => ({ ms, px: px(cut) }));
  const fit = fitMotion(samples, { holdout });
  assert.ok((fit.segments as Segmented).entryBracket);
  assert.equal(fit.holdout!.status, 'over-budget');
  assert.equal(fit.holdout!.comparison!.maxErrorPx, 19);
  assert.deepEqual((fit.holdout as Missed).misses, { total: 2, insideJumpBrackets: 2, outsideJumpBrackets: 0 });
  const early = { ms: cut / 2, px: px(cut / 2) + 42 };
  const mixed = fitMotion(samples, { holdout: [early, ...holdout] });
  assert.deepEqual(mixed.segments, fit.segments);
  assert.deepEqual((mixed.holdout as Missed).misses, { total: 3, insideJumpBrackets: 2, outsideJumpBrackets: 1 });
  assert.equal(mixed.holdout!.comparison!.worstMs, early.ms);
});

test('a stationary arrival uses the extremum even when float rounding splits the intersection', () => {
  for (const sign of [1, -1]) {
    const { samples, cut } = recording({ sign, flat: true });
    const fit = fitMotion(samples);
    assert.ok(Math.abs((fit.segments as Segmented).entryBracket?.estimatedMs! - cut) < 0.005);
    assert.equal(((fit.segments as Segmented).parts[0] as CubicPart).cubic.points[3], 1);
    assert.equal(fit.validation.status, 'unstable');
  }
});

test('spare seeks can confirm a solitary first level without spending reserved midpoints', async () => {
  const { samples, px, cut } = recording();
  for (const single of [true, false]) {
    const seeds = samples.filter((_, i) => !single || i !== 22).map((r) => r.ms);
    const reserved = seeds.slice(1).map((t, i) => seeds[i] + (t - seeds[i]) / 2);
    for (const maxSamples of [2 * seeds.length - 1, 120, 500]) {
      const seen = new Set();
      const result = await fitSeekableMotion({
        expectedTimesMs: seeds, maxSamples,
        measure(ms) {
          assert.ok(!seen.has(ms));
          seen.add(ms);
          return { ms, px: Math.fround(px(ms)) };
        },
      });
      assert.ok(seen.size <= maxSamples);
      assert.deepEqual(result.reserved.timesMs, reserved);
      assert.ok(reserved.every((t) => result.holdout.some((r) => r.ms === t)));
      assert.ok(!result.training.some((r) => reserved.includes(r.ms)));
      if (single && maxSamples === 2 * seeds.length - 1) {
        assert.equal((result.fit.segments as Segmented).entryBracket, undefined);
        assert.equal(result.status, 'over-budget');
        assert.ok(result.plateauProbes.some((p) => p.status === 'budget'));
        continue;
      }
      if (single) assert.ok(result.plateauProbes.some((p) => (p as Measured).reading?.px === px(cut)));
      assert.ok(Math.abs((result.fit.segments as Segmented).entryBracket?.estimatedMs! - cut) < 0.001);
      assert.equal(result.status, 'within-budget');
      assert.equal(result.acceptanceEligible, false);
    }
  }
});

test('individually localized jumps keep their timing after an estimated entrance', () => {
  const { samples, cut, px, start } = recording({ straight: true });
  const changes = [68.012, 205.33, 260.481, 423.72];
  const rows = samples.slice(0, 22);
  const first = cut + 30;
  rows.push({ ms: first, px: px(cut) });
  const levels = [146, 115, 74, 90, 13];
  for (const [j, dt] of changes.entries())
    rows.push({ ms: cut + dt - 0.004, px: levels[j] }, { ms: cut + dt, px: levels[j + 1] });
  const fit = fitMotion(rows);
  const plan = playback(fit);
  assert.ok(Math.abs(samplePlayback(plan, cut - start) - 146) < 0.001);
  assert.ok((fit.segments as Segmented).entryBracket);
  assert.ok(!(fit.segments as Segmented).reasons.includes('estimated-step-grid'));
  assert.equal(fit.validation.status, 'unstable');
  assert.deepEqual((fit.segments as Segmented).jumpBrackets!.map((b) => b.estimatedMs), changes.map((t) => cut + t));
  for (const [j, dt] of changes.entries()) {
    assert.equal(samplePlayback(plan, cut + dt - start - 0.005), levels[j]);
    assert.equal(samplePlayback(plan, cut + dt - start), levels[j + 1]);
  }
  const wide = structuredClone(rows);
  wide[23].ms -= 5;
  assert.equal((fitMotion(wide).segments as Segmented).entryBracket, undefined);
});
