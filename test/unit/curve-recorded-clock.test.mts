import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertMotion, compareMotion, fitCubic, fitLinear, fitMotion, fitSpring,
  fitSteps, readTrack, splitMotion,
} from '@matchakit/motion-fit';
import type { Acquisition, Holdout, Insufficient, MotionFit, Sample } from '@matchakit/motion-fit';

type Fit = MotionFit & { holdout: Holdout; acquisition: Acquisition };

const spacing = 1 / 2048;
const readings = (resolutionMs: number | null = spacing / 2): Sample[] => Array.from({ length: 65 }, (_, i) => {
  const ms = 500 + i * spacing;
  return { ms, px: i, readbackMs: (ms / 1000) * 1000, resolutionMs };
});
const run = (samples: Sample[], maxGapMs = spacing) => {
  const train = samples.filter((_, i) => !(i % 2));
  const holdout = samples.filter((_, i) => i % 2);
  return fitMotion(train, {
    holdout,
    schedule: {
      fit: train.map((r) => r.ms), holdout: holdout.map((r) => r.ms), maxGapMs,
    },
  }) as Fit;
};

test('recorded native clocks retain exact requests and expose widened gaps', () => {
  const samples = readings();
  const fit = run(samples);
  assert.equal(fit.holdout.status, 'partial');
  assert.equal(fit.holdout.gaps!.overLimit, 0);
  assert.ok(fit.acquisition.nativeGaps!.overLimit > 0);
  assert.equal(fit.acquisition.status, 'separated');
  assert.deepEqual(readTrack(samples).samples, samples);
  assert.equal(run(samples, spacing * 2).holdout.status, 'within-budget');
  samples[1]!.px += 2;
  assert.equal(run(samples).holdout.status, 'over-budget');
});

test('separate recordings may conflict only when their clocks are interleaved', () => {
  const rows = readings(1.5 * spacing);
  assert.throws(() => run(rows), /clock/i);
  const partial = readings(null);
  delete partial[1]!.readbackMs;
  const fit = run(partial);
  assert.equal(fit.acquisition.status, 'unknown');
  assert.deepEqual(fit.acquisition.missingMs, [partial[1]!.ms]);
  assert.equal(fit.acquisition.nativeGaps, undefined);
});

test('raw clock conflicts cannot disappear in a static fit or comparison', () => {
  const rows = readings();
  const constant = rows.map((r) => ({ ...r, px: 7 }));
  assert.equal(compareMotion(constant, constant).maxErrorPx, 0);
  for (const bad of [
    { readbackMs: rows[7]!.ms }, { readbackMs: NaN }, { resolutionMs: 0 },
    { resolutionMs: 1 }, { readbackMs: rows[8]!.ms + 0.00001 },
  ]) {
    const broken = rows.map((r, i) => i === 8 ? { ...r, ...bad } : r);
    assert.throws(() => readTrack(broken), /clock|resolutionMs/);
    assert.throws(() => fitMotion(broken), /clock|resolutionMs/);
    assert.throws(() => assertMotion(rows, broken, { maxErrorPx: 0 }), /clock|resolutionMs/);
    for (const fit of [fitCubic, fitSteps, fitLinear, fitSpring, splitMotion])
      assert.equal((fit(broken) as Insufficient).reason, 'invalid-clock');
  }
});

test('a raw candidate can violate native spacing even on an identical requested clock', () => {
  const native = readings();
  const exact = native.map((r) => ({ ...r, readbackMs: r.ms }));
  const options = { maxGapMs: spacing, maxErrorPx: 0 };
  assert.equal(assertMotion(exact, exact, options).maxErrorPx, 0);
  for (const [a, b] of [[native, exact], [exact, native]]) {
    assert.throws(() => assertMotion(a, b, options), /gap/);
    assert.equal(assertMotion(a, b, { ...options, maxGapMs: spacing * 2 }).maxErrorPx, 0);
  }
});

test('an unrelated missing readback cannot hide a measured gap', () => {
  const rows = readings();
  delete rows.at(-1)!.readbackMs;
  const fit = run(rows);
  assert.equal(fit.acquisition.status, 'unknown');
  assert.equal(fit.acquisition.nativeGaps, undefined);
  assert.ok(fit.acquisition.excessPairsMs!.length);
  assert.equal(fit.holdout.status, 'partial');
  const exact: Sample[] = rows.map((r) => ({ ...r, readbackMs: r.ms }));
  assert.throws(() => assertMotion(exact, rows, { maxErrorPx: 0, maxGapMs: spacing }), /gap/);
  const incomplete: Sample[] = exact.map((r) => ({ ...r }));
  delete incomplete[3]!.readbackMs;
  assert.equal(run(incomplete).holdout.status, 'within-budget');
  assert.equal(assertMotion(exact, incomplete, { maxErrorPx: 0, maxGapMs: spacing }).maxErrorPx, 0);
});

test('a native video gap above 80 ms is visible even on an exact requested grid', () => {
  const samples: Sample[] = [500.01, 580.01, 660.01].map((ms, px) => ({ ms, px, readbackMs: ms }));
  const video = {
    schemaVersion: 1, diagnosticOnly: true, acceptanceEligible: false, wholeCloneCertified: false,
    status: 'observed', dpr: 2, axis: 'x', issues: [], samples,
  };
  assert.equal(readTrack(video).samples.length, 3);
  samples[0]!.readbackMs = (samples[0]!.ms / 1000) * 1000;
  delete samples[2]!.readbackMs;
  assert.throws(() => readTrack(video), /gap/);
});

test('an exact seconds conversion can cross the holdout separation guard', () => {
  const point = (ms: number) => ({ ms, px: ms, readbackMs: (ms / 1000) * 1000, resolutionMs: 1e-9 });
  const train = Array.from({ length: 25 }, (_, i) => point(500.001 + i));
  const holdout = train.slice(0, -1).map(({ ms }) => point(ms + 0.5));
  holdout[0] = point(500.00100100000003);
  assert.ok(holdout[0]!.ms - train[0]!.ms > 1e-6);
  assert.ok(holdout[0]!.readbackMs! - train[0]!.readbackMs! < 1e-6);
  const fit = fitMotion(train, { holdout }) as Fit;
  assert.equal(fit.acquisition.status, 'separated');
  assert.deepEqual(fit.acquisition.nearHoldoutMs, [[train[0]!.ms, holdout[0]!.ms]]);
  assert.equal(fit.holdout.status, 'partial');
  holdout[2]!.px++;
  assert.equal(fitMotion(train, { holdout }).holdout!.status, 'over-budget');
});

test('paired clock evidence survives comparison and a passing position assertion', () => {
  const times = [0, 500.001, 750, 1000];
  const a = times.map((ms) => ({ ms, px: 2, readbackMs: ms, resolutionMs: 0.001 }));
  const b: Sample[] = a.map(({ ms, px }) => ({ ms, px, readbackMs: ms / 1000 * 1000, resolutionMs: null }));
  assert.notEqual(a[1]!.readbackMs, b[1]!.readbackMs);
  delete b[2]!.readbackMs;
  const comparison = compareMotion(a, b);
  assert.equal(comparison.maxErrorPx, 0);
  const { reference, candidate, skewMs } = comparison.acquisition!;
  assert.deepEqual(skewMs, [times[1]]);
  assert.equal(reference!.status, 'separated');
  assert.equal(candidate!.status, 'unknown');
  assert.deepEqual(candidate!.missingMs, [750]);
  assert.equal(candidate!.readings[1]!.readbackMs, b[1]!.readbackMs);
  assert.deepEqual(assertMotion(a, b, { maxErrorPx: 0, expectedTimesMs: times }), comparison);
  const plain = times.map((ms) => ({ ms, px: 2 }));
  assert.equal(compareMotion(plain, plain).acquisition, undefined);
  assert.equal(compareMotion(a, plain).acquisition!.candidate, null);
  assert.deepEqual(compareMotion(b, b).acquisition!.skewMs, []);
  assert.throws(() => compareMotion(a, b.map((r, i) => i === 1 ? { ...r, ms: r.readbackMs } : r)));
});
