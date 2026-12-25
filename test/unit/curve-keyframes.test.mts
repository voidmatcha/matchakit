import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, Holdout, Comparison, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & { segments: Segmented; holdout: Holdout & { comparison: Comparison } };

// Generate samples directly from a parametric CSS ease-out curve. The test
// never calls the fitter's Bezier solver to construct the reference.
function observations(points: [number, number][], warped = false) {
  return Array.from({ length: 193 }, (_, i) => {
    const u = i / 192;
    const x = warped ? 3 * (1 - u) * u * u * 0.58 + u ** 3 : u;
    const y = warped ? 3 * (1 - u) * u * u + u ** 3 : u;
    const end = points.findIndex(([t], j) => j > 0 && t >= y);
    const [a, low] = points[end - 1]!,
      [b, high] = points[end]!;
    return { ms: 215 + 930 * x, px: low + ((high - low) * (y - a)) / (b - a) };
  });
}

test('a shared ease-out clock locates changes in speed between observations', () => {
  const all = observations(
    [
      [0, 84],
      [0.214, 68],
      [0.687, -43],
      [1, -58],
    ],
    true,
  );
  const train = all.filter((_, i) => i % 4 === 0);
  const holdout = all.filter((_, i) => i % 4 !== 0);
  const before = structuredClone(train);
  const f = fitMotion(train, { holdout }) as Fit;
  assert.equal(f.selectionReason, 'estimated-keyframes');
  assert.deepEqual(f.segments.reasons, ['estimated-keyframes', 'estimated-clock-ease-out']);
  assert.equal(f.segments.parts.length, 3);
  assert.equal(f.holdout.status, 'within-budget');
  assert.ok(f.holdout.comparison.maxErrorPx < 0.02);
  assert.deepEqual(train, before);
  const changed = holdout.map((row) => ({ ...row, px: row.px + 4 }));
  const other = fitMotion(train, { holdout: changed }) as Fit;
  assert.equal(other.holdout.status, 'over-budget');
  assert.deepEqual(other.segments, f.segments);
});

test('a piecewise return preserves bends and time origin despite declining excursions', () => {
  const all = observations([
    [0, 36],
    [0.243, -84],
    [0.478, -11],
    [0.749, -56],
    [1, 36],
  ]);
  const train = all.filter((_, i) => i % 4 === 0);
  const fit = fitMotion(train) as Fit;
  assert.equal(fit.selectionReason, 'estimated-keyframes');
  const plan = playback(fit);
  assert.equal(plan.parts.length, 4);
  for (const { ms, px } of all) assert.ok(Math.abs(samplePlayback(plan, ms - 215) - px) < 1e-6);
  assert.equal(fit.acceptanceEligible, false);
  for (const input of [
    { samples: train, pixelStep: 1 },
    train.filter((_, i) => i % 6 === 0),
    train.map((r, i) => (i === 1 ? { ...r, px: r.px + 2 } : r)),
    train.map((r, i) => ({ ...r, px: 36 + Math.sin(i * 0.52) * 100 * Math.exp(-i * 0.03) })),
  ])
    assert.notEqual(fitMotion(input, { validate: false }).selectionReason, 'estimated-keyframes');
});

test('one off-grid speed change needs only two supported legs', () => {
  const all = observations([
    [0, 14],
    [0.347, -43],
    [1, -67],
  ]);
  const train = all.filter((_, i) => i % 4 === 0);
  const holdout = all.filter((_, i) => i % 4 !== 0);
  const fit = fitMotion(train, { holdout }) as Fit;
  assert.equal(fit.selectionReason, 'estimated-keyframes');
  assert.equal(fit.segments.parts.length, 2);
  assert.ok(fit.holdout.comparison.maxErrorPx < 1e-8);
  assert.equal(fit.holdout.status, 'within-budget');
});

test('one off-grid reversal uses intersected legs and preserves the source clock', () => {
  const all = observations([
    [0, -24],
    [0.371, 83],
    [1, -47],
  ]);
  const fit = fitMotion(
    all.filter((_, i) => i % 4 === 0),
    {
      holdout: all.filter((_, i) => i % 4 !== 0),
    },
  ) as Fit;
  assert.equal(fit.selectionReason, 'estimated-keyframes');
  assert.equal(fit.segments.parts.length, 2);
  assert.ok(Math.abs(fit.segments.parts[1].startMs - (215 + 930 * 0.371)) < 1e-7);
  assert.ok(fit.holdout.comparison.maxErrorPx < 1e-8);
});

test('a sustained hold remains stationary while a later bend is inferred', () => {
  const all = observations([
    [0, 25],
    [0.273, 25],
    [0.678, -59],
    [1, -68],
  ]);
  const fit = fitMotion(
    all.filter((_, i) => i % 4 === 0),
    {
      holdout: all.filter((_, i) => i % 4 !== 0),
    },
  ) as Fit;
  assert.equal(fit.selectionReason, 'estimated-keyframes');
  assert.equal(fit.segments.parts[0].selected, 'hold');
  assert.ok(fit.holdout.comparison.maxErrorPx < 1e-8);
  assert.equal(samplePlayback(playback(fit), 0), 25);
  assert.equal(samplePlayback(playback(fit), 100), 25);
});

test('a line meeting a flat run retains its exact measured height across clock origins', () => {
  for (const origin of [0, 0.17, 89000.81, 2000000.25]) {
    const px = (ms: number) => 21.67 + 77.59 * Math.min(1, Math.max(0, (ms - origin - 236.917) / 61.173));
    const rows = Array.from({ length: 81 }, (_, i) => {
      const ms = origin + 9.731 * i;
      return { ms, px: px(ms) };
    });
    const fit = fitMotion(rows) as Fit;
    assert.equal(fit.selected, 'segments');
    assert.equal(fit.segments.parts.at(-1)!.selected, 'hold');
    assert.equal(fit.segments.parts.at(-2)!.toPx, rows.at(-1)!.px);
    const plan = playback(fit);
    for (let t = 200.37; t < 340; t += 0.79)
      assert.ok(Math.abs(samplePlayback(plan, t) - px(origin + t)) < 1e-6);
  }
});

test('successive ramps retain each measured plateau across reversals', () => {
  const levels = [12.773, -56.437, 121.393] as [number, number, number];
  const progress = (t: number, a: number, b: number) => Math.max(0, Math.min(1, (t - a) / (b - a)));
  const value = (t: number) => t < 490
    ? levels[0] + (levels[1] - levels[0]) * progress(t, 162.167, 373.019)
    : levels[1] + (levels[2] - levels[1]) * progress(t, 641.513, 831.749);
  for (const origin of [0, 43.217, 1000000.125]) {
    const rows = Array.from({ length: 21 }, (_, i) => ({ ms: origin + i * 50, px: value(i * 50) }));
    const fit = fitMotion(rows) as Fit;
    const plan = playback(fit);
    for (let t = 0.345; t < 1000; t += 1.301)
      assert.ok(Math.abs(samplePlayback(plan, t) - value(t)) < 1e-5);
    for (const i of [0, 10, 20]) {
      const part = fit.segments.parts.find((p) => p.selected === 'hold' && p.fromPx === rows[i]!.px);
      assert.equal(part?.toPx, rows[i]!.px);
    }
  }
});
