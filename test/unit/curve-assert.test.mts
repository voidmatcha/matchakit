import test from 'node:test';
import assert from 'node:assert/strict';
import { assertMotion } from '#motion-fit/assert.js';
import { compareMotion } from '#motion-fit/compare.js';
import type { MotionLimits } from '#motion-fit/types.js';

test('fractional frame periods tolerate subtraction rounding but still reject delayed frames', () => {
  const a = Array.from({ length: 241 }, (_, i) => ({ ms: (i * 1000) / 60, px: i }));
  const limits = { maxErrorPx: 0, maxGapMs: 1000 / 60 };
  assert.equal(assertMotion(a, a, limits).maxErrorPx, 0);
  const late = a.map((p, i) => (i === 160 ? { ...p, ms: p.ms + 0.000001 } : p));
  assert.throws(() => assertMotion(late, late, limits), /gap/);
  assert.throws(() => assertMotion(a, late, limits), /timestamps/);
});

const rows = (values: number[], times = values.map((_, index) => 100 + index * 20)) =>
  values.map((px, index) => ({ ms: times[index]!, px }));
const reference = () => rows([30, 20, 10, 0]);
const validationFailure = (error: Error) => {
  assert.notEqual(error.name, 'MotionAssertionError');
  assert.equal(Object.hasOwn(error, 'comparison'), false);
  return true;
};
const video = (samples: unknown) => ({
  schemaVersion: 1,
  diagnosticOnly: true,
  acceptanceEligible: false,
  wholeCloneCertified: false,
  status: 'observed',
  axis: 'y',
  videoSha256: 'a'.repeat(64),
  dpr: 2,
  issues: [],
  samples,
});

test('returns the measured comparison without changing diagnostic scope or input', () => {
  const a = reference(),
    b = rows([30.25, 20, 9.75, 0]);
  const before = JSON.stringify([a, b]);
  const result = assertMotion(a, { samples: b, pixelStep: 0.5 }, { maxErrorPx: 0.25, maxRmsePx: 0.25 });
  assert.deepEqual(result, compareMotion(a, b));
  assert.equal(result.diagnosticOnly, true);
  assert.equal(result.acceptanceEligible, false);
  assert.equal(JSON.stringify([a, b]), before);
  assert.equal(result.worstMs, 100);
});

test('peak and RMS limits are independent and inclusive at the boundary', () => {
  const a = rows([0, 10, 20]),
    b = rows([0, 13, 20]);
  const measured = compareMotion(a, b);
  assert.doesNotThrow(() => assertMotion(a, b, { maxErrorPx: 3, maxRmsePx: measured.rmsePx }));
  for (const options of [
    { maxErrorPx: 2.99 },
    { maxErrorPx: 3, maxRmsePx: measured.rmsePx - 0.01 },
    { maxErrorPx: 2, maxRmsePx: 1 },
  ]) {
    assert.throws(
      () => assertMotion(a, b, options),
      (error: Error & { comparison?: unknown }) => {
        assert.equal(error.name, 'MotionAssertionError');
        assert.deepEqual(error.comparison, measured);
        assert.match(error.message, /maxErrorPx=3/);
        assert.match(error.message, /rmsePx=/);
        assert.match(error.message, /worstMs=120 ms/);
        return true;
      },
    );
  }
});

test('constant tracks are measured without normalization and interior errors cannot hide behind endpoints', () => {
  const stationary = rows([7, 7, 7]);
  assert.equal(assertMotion(stationary, stationary, { maxErrorPx: 0, maxRmsePx: 0 }).maxErrorPx, 0);
  assert.throws(() => assertMotion(stationary, rows([7, 9, 7]), { maxErrorPx: 0.1 }), {
    name: 'MotionAssertionError',
  });
  assert.throws(() => assertMotion(stationary, rows([8, 8, 8]), { maxErrorPx: 0 }), {
    name: 'MotionAssertionError',
  });
});

test('explicit finite limits and a minimum of three observations are required', () => {
  const a = reference();
  for (const options of [
    undefined,
    {},
    null,
    [],
    'zero',
    ...[-1, NaN, Infinity, '1', null].map((maxErrorPx) => ({ maxErrorPx })),
    ...[-1, NaN, Infinity, '1', null].map((maxRmsePx) => ({ maxErrorPx: 1, maxRmsePx })),
    ...[0, 1, 2, 3.5, NaN, Infinity, '3', null].map((minSamples) => ({ maxErrorPx: 1, minSamples })),
  ])
    assert.throws(() => assertMotion(a, a, options as never), validationFailure);
  const endpoints = rows([0, 10]);
  assert.throws(() => assertMotion(endpoints, endpoints, { maxErrorPx: 0 }), validationFailure);
  assert.throws(() => assertMotion(a, a, { maxErrorPx: 0, minSamples: 5 }), /at least 5 samples/);
  assert.doesNotThrow(() => assertMotion(a, a, { maxErrorPx: 0, minSamples: 4 }));
});

test('different clocks and dropped observations fail validation instead of shifting time', () => {
  const a = reference();
  for (const candidate of [
    rows([30, 20, 10, 0], [101, 121, 141, 161]),
    rows([30, 20, 10, 0], [100, 120.001, 140, 160]),
    a.filter((_, index) => index !== 1),
    [],
    [a[0]],
    [a[0], { ...a[1], gapBefore: true }, ...a.slice(2)],
    [a[0], { ...a[1], reason: 'occluded' }, ...a.slice(2)],
    [a[0], { ms: a[1].ms }, ...a.slice(2)],
    [a[0], { ...a[1], px: NaN }, ...a.slice(2)],
  ])
    assert.throws(() => assertMotion(a, candidate, { maxErrorPx: 10000 }), validationFailure);
  assert.throws(() => assertMotion([], [], { maxErrorPx: 0 }), validationFailure);
});

test('video and XY reports use the explicitly selected observed axis', () => {
  const a = reference(),
    b = rows([30, 20.5, 10, 0]);
  assert.equal(assertMotion(video(a), video(b), { maxErrorPx: 0.5, axis: 'y' }).maxErrorPx, 0.5);
  assert.throws(() => assertMotion(video(a), video(a), { maxErrorPx: 0, axis: 'x' }), validationFailure);
  const xy = {
    ...video(a),
    axis: 'xy',
    axes: {
      x: { axis: 'x', samples: a, issues: [] as string[] },
      y: { axis: 'y', samples: b, issues: [] },
    },
  };
  assert.throws(() => assertMotion(xy, xy, { maxErrorPx: 0 }), validationFailure);
  assert.equal(assertMotion(xy, xy, { maxErrorPx: 0, axis: 'x' }).maxErrorPx, 0);
  xy.axes.x.issues.push('occluded');
  assert.throws(() => assertMotion(xy, xy, { maxErrorPx: 100, axis: 'x' }), validationFailure);
});

test('nonfinite differences remain validation failures regardless of a large limit', () => {
  const a = rows([Number.MAX_VALUE, 0, 1]),
    b = rows([-Number.MAX_VALUE, 0, 1]);
  assert.throws(() => assertMotion(a, b, { maxErrorPx: Number.MAX_VALUE }), validationFailure);
});

test('matching values on different video axes cannot pass implicitly', () => {
  const a = video(reference());
  const b = { ...a, axis: 'x' };
  assert.throws(() => assertMotion(a, b, { maxErrorPx: 0 }), /Different observed axes/);
  assert.throws(() => compareMotion(b, a), /Different observed axes/);
});

test('constant residuals at the exact RMS limit survive floating point accumulation', () => {
  const a = rows(Array(10).fill(0));
  const b = rows(Array(10).fill(1));
  const exact = assertMotion(a, b, { maxErrorPx: 1, maxRmsePx: 1 });
  assert.equal(exact.rmsePx, 1);
  assert.throws(() => assertMotion(a, b, { maxErrorPx: 1, maxRmsePx: 1 - Number.EPSILON }), {
    name: 'MotionAssertionError',
  });
});

test('explicit sampling gap limits reject missing coverage while retaining the default comparison', () => {
  const sparse = rows([0, 5, 10], [0, 1, 950]);
  assert.equal(assertMotion(sparse, sparse, { maxErrorPx: 0 }).sampleCount, 3);
  assert.throws(
    () => assertMotion(sparse, sparse, { maxErrorPx: 0, maxGapMs: 50 }),
    (error: Error) => validationFailure(error) && /sampling gap.*index 2/.test(error.message),
  );
  const a = reference();
  const options = { maxErrorPx: 0, maxGapMs: 20 };
  assert.deepEqual(assertMotion(a, a, options), compareMotion(a, a));
  assert.throws(() => assertMotion(a, a, { ...options, maxGapMs: 20 - 1e-12 }), validationFailure);
  for (const maxGapMs of [0, -1, NaN, Infinity, '20', null])
    assert.throws(() => assertMotion(a, a, { maxErrorPx: 0, maxGapMs } as never), validationFailure);
});

test('a required clock includes boundaries and every expected interior observation', () => {
  const a = rows([0, 10, 20, 30, 40], [0, 20, 40, 60, 80]);
  const expectedTimesMs = [0, 20, 40, 60, 80];
  const options = { maxErrorPx: 0, expectedTimesMs, maxGapMs: 20 };
  const before = JSON.stringify([a, expectedTimesMs]);
  assert.deepEqual(assertMotion(a, a, options), compareMotion(a, a));
  assert.equal(JSON.stringify([a, expectedTimesMs]), before);
  for (const clipped of [a.slice(1), a.slice(0, -1), a.slice(1, -1), a.filter((_, i) => i !== 2)])
    assert.throws(() => assertMotion(clipped, clipped, options), validationFailure);
  const shifted = a.map((s) => ({ ...s, ms: s.ms + 0.001 }));
  assert.throws(() => assertMotion(shifted, shifted, options), /expectedTimesMs at index 0/);
  assert.throws(() => assertMotion(a, shifted, options), /Different timestamps/);
  for (const times of [
    null,
    '0,20,40',
    [],
    [0, 20],
    [0, 20, 20],
    [0, 20, 10],
    [-1, 0, 1],
    [0, NaN, 40],
    [0, 20, Infinity],
    [0, '20', 40],
    [0, , 40],
  ])
    assert.throws(() => assertMotion(a, a, { maxErrorPx: 0, expectedTimesMs: times } as never), validationFailure);
});

test('coverage guards apply to the chosen XY axis and preserve measured failures', () => {
  const a = reference(),
    b = rows([30, 20.5, 10, 0]);
  const xy = {
    ...video(a),
    axis: 'xy',
    axes: {
      x: { axis: 'x', samples: a, issues: [] as string[] },
      y: { axis: 'y', samples: b, issues: [] },
    },
  };
  const options: MotionLimits = { axis: 'x', maxErrorPx: 0, maxGapMs: 20, expectedTimesMs: [100, 120, 140, 160] };
  assert.deepEqual(assertMotion(xy, xy, options), compareMotion(xy, xy, { axis: 'x' }));
  assert.equal(assertMotion(xy, xy, { ...options, axis: 'y' }).acceptanceEligible, false);
  assert.throws(() => assertMotion(xy, xy, { ...options, maxGapMs: 19 }), validationFailure);
  assert.throws(() => assertMotion(video(a), video(b), { ...options, axis: 'y' }), {
    name: 'MotionAssertionError',
  });
});

test('unknown options fail visibly, including optional-limit spelling mistakes', () => {
  const a = reference();
  for (const typo of ['maxRmsPx', 'maxGap', 'expectedTimeMs', 'retry', 'maxErrorPX'])
    assert.throws(
      () => assertMotion(a, a, { maxErrorPx: 0, [typo]: 0 }),
      (error: Error) => validationFailure(error) && error.message.includes(typo),
    );
  assert.throws(() => assertMotion(a, a, { maxErrorPx: 0, [Symbol('typo')]: 0 }), validationFailure);
  const hidden = Object.defineProperty({ maxErrorPx: 0 }, 'maxRmsPx', { value: 0 });
  assert.throws(() => assertMotion(a, a, hidden), validationFailure);
});
