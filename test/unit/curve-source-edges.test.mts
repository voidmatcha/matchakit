import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { Sample, SourceClock, SegmentedMotion } from '@matchakit/motion-fit';
type Segmented = SegmentedMotion;

const sample = (times: number[], position: (ms: number) => number) => times.map((ms: number) => ({ ms, px: position(ms) }));
const clock = (offsets: number[]) => ({ durationMs: 1000, delayMs: 0, offsets, progress: offsets });

test('a retained hold supports either edge of a cubic beside a staircase', () => {
  for (const leading of [false, true]) {
    const start = leading ? 250 : 0;
    const end = 500;
    const ms = leading ? start : end;
    const interior = Array.from({ length: 11 }, (_, i) => start + (i + 1) * (end - start) / 12);
    const times = [
      ...(leading ? [0, 100, 220, 247, 250.000008] : [0]),
      ...interior,
      ...(leading ? [500] : [499.999992, 503]),
      525, 555, 580, 620, 730, 749.999992, 750, 750.000008, 778, 800, 890, 967, 1000,
    ];
    const sourceClock = clock(leading ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 0.75, 1]);
    for (const sign of [-1, 1]) {
      const curve = (x: number) => sign * 250 * sampleCubic(x, [0.25, 0.1, 0.76, 0.93]);
      const rows = sample(times, (t: number) => {
        if (t <= start) return 0;
        if (t >= end) return sign * (t < 750 ? 250 : 272);
        return curve((t - start) / (end - start));
      });
      const fit = fitMotion(rows, { sourceClock });
      assert.equal(fit.sampleCount, rows.length);
      assert.deepEqual(fit.sourceTiming!.missingTimesMs, [ms]);
      assert.deepEqual(fit.sourceTiming!.estimates.map((e) => e.ms), [ms]);
      assert.equal(fit.sourceTiming!.validation.status, 'unstable');
      assert.equal(fit.acceptanceEligible, false);
      const plan = playback(JSON.parse(JSON.stringify(fit)));
      for (const x of [0.05, 0.95])
        assert.ok(Math.abs(samplePlayback(plan, start + (end - start) * x) - curve(x)) < 0.001);
      const other = fitMotion(rows, { sourceClock, holdout: [{ ms, px: 777 }, { ms: 900, px: 272 * sign }] });
      assert.deepEqual(other.segments, fit.segments);
      assert.equal(other.holdout!.status, 'over-budget');
      const shifted = rows.map((p) => (leading ? p.ms < ms : p.ms > ms) ? { ...p, px: p.px + 8 } : p);
      assert.deepEqual(fitMotion(shifted, { sourceClock }).sourceTiming!.estimates, []);
    }
  }
});

test('a short return needs both boundaries and sustained plateaus', () => {
  const times = [
    0, 40, 120, 180, 199.98, 200.000008, 200.02, 200.05, 200.08, 200.099,
    200.1, 205, 244, 360, 420, 500, 650, 700, 900, 1000,
  ];
  const rows = sample(times, (t: number) => (t >= 200 && t < 200.1 ? 42 : 0));
  const sourceClock = clock([0, 0.2, 0.2001, 1]);
  const fit = fitMotion(rows, { sourceClock });
  const plan = playback(fit);
  assert.deepEqual([199.999999, 200, 200.09999, 200.1].map((ms) => samplePlayback(plan, ms)), [0, 42, 42, 0]);
  assert.equal(fit.sourceTiming!.validation.status, 'unstable');
  assert.equal((fit.segments as Segmented).jumpBrackets![0].before.ms, 199.98);
  assert.equal((fit.segments as Segmented).jumpBrackets![0].after.ms, 200.000008);
  assert.equal(fit.acceptanceEligible, false);
  for (const [points, timing] of [
    [rows, clock([0, 0.2001, 1])],
    [rows, clock([0, 0.199999, 0.2, 0.2001, 1])],
    [rows.map((r) => r.ms === 200.05 ? { ...r, px: 37 } : r), sourceClock],
    [rows.filter((r) => r.ms !== 199.98), sourceClock],
  ] as [Sample[], SourceClock][]) {
    const other = fitMotion(points, { sourceClock: timing });
    assert.ok(!other.sourceTiming!.progressCuts?.some((q) => q.ms === 200));
  }
});

test('a measured seconds clock locates the first representable step after a marker', () => {
  const end = 250.005;
  const durationMs = (end / 1000) * 1000;
  const offsets = [0, 0.45, 0.7, 1];
  const progress = offsets.map((v) => ((v * durationMs) / 1000) / (durationMs / 1000));
  const sourceClock = { durationMs, delayMs: 0, offsets, progress };
  const a = 0.45 * durationMs, b = 0.45 * end;
  assert.ok(a < b && progress[1] < offsets[1]);
  const times = [
    0, 20, 40, 80, 100, a - 0.000008, a, a + 0.000008, a + 0.002, 119, 132,
    149, 163, 174.99999, 175, 180, 192, 215, 236, end,
  ];
  const rows = sample(times, (ms: number) => (ms <= a ? 3 : ms < 175 ? 92 : 55));
  const fit = fitMotion(rows, { sourceClock });
  const plan = playback(fit);
  assert.equal(samplePlayback(plan, a), 3);
  assert.equal(samplePlayback(plan, b), 92);
  assert.equal(fit.sourceTiming!.progressCuts![0].estimatedMs, b);
  for (const r of rows) assert.equal(samplePlayback(plan, r.ms), r.px);
  for (const option of [{}, { sourceClock: { ...sourceClock, progress: offsets } }]) {
    const other = fitMotion(rows, option);
    assert.ok(!other.sourceTiming?.progressCuts?.some((q) => q.ms === a));
  }
});
