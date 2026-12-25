import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitLinear, playback, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, Holdout, Comparison, Part, ValidationFold, LinearFit, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & {
  segments: Segmented;
  holdout: Holdout & { comparison: Comparison };
  validation: { folds: ValidationFold[] };
};

// Build independent references with de Casteljau subdivision and bisection.
function coordinate(u: number, a: number, b: number) {
  const mix = (a: number, b: number) => (1 - u) * a + u * b;
  const mid = mix(a, b);
  return mix(mix(mix(0, a), mid), mix(mid, mix(b, 1)));
}
function ease(x: number, [a, b, c, d]: [number, number, number, number]) {
  if (x === 0 || x === 1) return x;
  let l = 0,
    h = 1;
  for (let i = 0; i < 60; i++) {
    const t = (l + h) / 2;
    if (coordinate(t, a, c) < x) l = t;
    else h = t;
  }
  return coordinate((l + h) / 2, b, d);
}
function track(rows: (ms: number) => number, ms: number[]) {
  return ms.map((t) => ({ ms: t, px: rows(t) }));
}
function checkContinuity(fit: Fit, rows: ReturnType<typeof track>) {
  assert.equal(fit.selected, 'segments');
  assert(fit.segments.reasons.includes('independent-leg-easing'));
  const { parts, ranges } = fit.segments;
  let cursor = 0;
  for (const [i, part] of parts.entries()) {
    assert.equal(ranges[i]!.startIndex, cursor);
    if (i) {
      assert(part.startMs >= rows[cursor - 1]!.ms && part.startMs <= rows[cursor]!.ms);
      assert.equal(parts[i - 1]!.toPx, part.fromPx);
    }
    if (part.selected === 'cubic') {
      assert(ranges[i]!.endIndex - cursor + 1 >= 8);
      assert(part.cubic.reasons.includes('estimated-boundaries'));
    }
    cursor = ranges[i]!.endIndex + 1;
  }
  assert.equal(cursor, rows.length);
  assert.equal(fit.acceptanceEligible, false);
}
const origin = 113;
function reversal(ms: number) {
  const t = ms - origin;
  return t < 417
    ? 22 + 119 * ease(t / 417, [0.42, 0, 1, 1])
    : 141 - 164 * ease((t - 417) / 583, [0, 0, 0.58, 1]);
}
const times = Array.from({ length: 51 }, (_, i) => origin + 20 * i);
const held = times.slice(0, -1).flatMap((ms) => [ms + 4, ms + 11, ms + 16]);
test('independent easing preserves an off-grid return, origin and withheld clock', () => {
  const rows = track(reversal, times);
  const holdout = track(reversal, held);
  const options = { holdout, schedule: { fit: times, holdout: held } };
  const fit = fitMotion(rows, options) as Fit;
  checkContinuity(fit, rows);
  assert.equal(fit.segments.parts.length, 2);
  assert(Math.abs(fit.segments.parts[1]!.startMs - origin - 417) < 0.1);
  assert.equal(fit.holdout.status, 'within-budget');
  assert.equal(fit.holdout.scheduleChecked, true);
  assert(fit.holdout.comparison.maxErrorPx < 0.01);
  const altered = fitMotion(rows, {
    ...options,
    holdout: holdout.map((r, i) => (i === 25 ? { ...r, px: r.px + 4 } : r)),
  }) as Fit;
  assert.equal(altered.holdout.status, 'over-budget');
  assert.deepEqual(altered.segments, fit.segments);
  assert.deepEqual(altered.validation, fit.validation);
  assert.throws(() => fitMotion(rows, { ...options, holdout: holdout.slice(1) }), /schedule.holdout/);
});

test('a short hold after overshoot is separated from the slow return, with fold instability visible', () => {
  const position = (ms: number) =>
    ms < 403
      ? 120 * ease(ms / 403, [0.34, 1.56, 0.64, 1])
      : ms < 440
        ? 120
        : 120 - 85 * ease((ms - 440) / 460, [0.7, 0, 0.84, 0]);
  const times = Array.from(
    { length: 55 },
    (_, i) => (i * 900) / 54 + (i && i < 54 ? 3 * Math.sin(i * 1.19) : 0),
  );
  const rows = track(position, times);
  const f = fitMotion(rows, { holdout: track(position, [398, 421, 455]) }) as Fit;
  checkContinuity(f, rows);
  assert.deepEqual(
    f.segments.parts.map((p) => p.selected),
    ['cubic', 'hold', 'cubic'],
  );
  assert.equal(f.holdout.status, 'partial');
  assert.equal(f.validation.status, 'unstable');
  assert(f.validation.reasons.includes('estimated-boundaries-vary'));
  const plan = playback(JSON.parse(JSON.stringify(f)));
  let peak = 0;
  for (let ms = 0.5; ms < 900; ms++) peak = Math.max(peak, Math.abs(samplePlayback(plan, ms) - position(ms)));
  assert(peak < 0.001, String(peak));
});

test('sample limits, tracking issues and quantization constrain independent leg claims', () => {
  const rows = track(reversal, times);
  for (const input of [
    { samples: rows, pixelStep: 1 },
    rows.filter((_, i) => i % 5 === 0),
    rows.map((r, i) => ({ ...r, px: r.px + 0.08 * Math.sin(i * 2.17) })),
    track(
      reversal,
      Array.from({ length: 195 }, (_, i) => origin + (1000 * i) / 194),
    ),
  ]) {
    const f = fitMotion(input, { validate: false }) as Fit;
    assert(!f.segments.reasons?.includes('independent-leg-easing'));
  }
  for (const field of [{ reason: 'lost' }, { gapBefore: true }])
    assert.throws(() => fitMotion(rows.map((r, i) => (i === 21 ? { ...r, ...field } : r))), /gap|tracking/);
});

test('nearly tangent easing joins keep competing timing estimates visible', () => {
  const curves = [
    [0.29, 0.01, 0.76, 0.87],
    [0, 0, 0.58, 1],
    [0.17, 0.06, 0.63, 0.94],
  ] as [number, number, number, number][];
  const anchors = [
    [71, 10],
    [420, -110],
    [810, 85],
    [1131, -125],
  ] as [number, number][];
  function at(ms: number) {
    if (ms <= 71) return 10;
    if (ms >= 1131) return -125;
    const i = anchors.findIndex(([t]) => t >= ms) - 1;
    const [a, x] = anchors[i]!,
      [b, y] = anchors[i + 1]!;
    return x + (y - x) * ease((ms - a) / (b - a), curves[i]!);
  }
  const samples = track(
    at,
    Array.from({ length: 97 }, (_, i) => (i * 1220) / 96),
  );
  const f = fitMotion(samples) as Fit;
  checkContinuity(f, samples);
  assert(f.segments.reasons.includes('multiple-join-candidates'));
  assert.notEqual(f.validation.status, 'stable');
  const plan = playback(f);
  for (let ms = 0; ms <= 1220; ms++) assert(Math.abs(samplePlayback(plan, ms) - at(ms)) < 0.02);
});

test('a brief pause does not consume one of the six supported movements', () => {
  const anchors = [
    [0, 0],
    [211, 150],
    [293, 150],
    [484, 60],
    [743, 172],
    [996, 99],
    [1197, 224],
    [1430, 121],
  ] as [number, number][];
  const curves = [
    [0.25, 0.1, 0.25, 1],
    null,
    [0.67, 0.04, 0.83, 0.58],
    [0.29, 0.01, 0.76, 0.87],
    [0, 0, 0.58, 1],
    [0.12, 0.18, 0.39, 0.91],
    [0.22, 0.31, 0.72, 0.86],
  ] as ([number, number, number, number] | null)[];
  function at(ms: number) {
    if (ms === 0) return 0;
    const i = anchors.findIndex(([t]) => t >= ms) - 1;
    const [a, x] = anchors[i]!,
      [b, y] = anchors[i + 1]!;
    return curves[i] ? x + (y - x) * ease((ms - a) / (b - a), curves[i]) : x;
  }
  const samples = track(
    at,
    Array.from({ length: 97 }, (_, i) => (i * 1430) / 96),
  );
  const f = fitMotion(samples) as Fit;
  checkContinuity(f, samples);
  assert.equal(f.segments.parts.length, 7);
  assert.equal(f.segments.parts[1]!.selected, 'hold');
  const plan = playback(f);
  for (let ms = 0; ms <= 1430; ms++) assert(Math.abs(samplePlayback(plan, ms) - at(ms)) < 0.02);
});

test('a measured hold boundary must not hide a later off-grid reversal', () => {
  const start = origin - 100;
  const clock = Array.from({ length: 56 }, (_, i) => start + 20 * i);
  const position = (ms: number) => reversal(Math.max(origin, ms));
  const rows = track(position, clock);
  const holdout = track(position, clock.slice(1).map((t) => t - 10));
  const options = { keyframeTimesMs: [origin], holdout };
  const fit = fitMotion(rows, options) as Fit;
  assert.equal(fit.holdout.status, 'within-budget');
  assert(fit.holdout.comparison.maxErrorPx < 0.01);
  assert.deepEqual(fit.segments.parts.map((p) => p.selected), ['hold', 'cubic', 'cubic']);
  assert.equal(fit.segments.parts[1]!.startMs, origin);
  assert(Math.abs(fit.segments.parts[2]!.startMs - (origin + 417)) < 0.1);
  assert(fit.segments.reasons.includes('measured-keyframes'));
  assert(fit.segments.reasons.includes('independent-leg-easing'));
  const altered = fitMotion(rows, {
    ...options,
    holdout: holdout.map((r, i) => (i === 25 ? { ...r, px: r.px - 3 } : r)),
  }) as Fit;
  assert.deepEqual(fit.segments, altered.segments);
  assert.deepEqual(fit.validation, altered.validation);
  assert.equal(altered.holdout.status, 'over-budget');
});

test('fit a hidden linear corner in local time between measured holds', () => {
  const times = Array.from({ length: 61 }, (_, i) => 135 + 20 * i);
  for (const direction of [-1, 1]) {
    const position = (ms: number) => {
      const t = Math.max(0, Math.min(1000, ms - 235));
      return 40 + direction * (t <= 415 ? t / 5 : 83 - (t - 415) / 4);
    };
    const fit = fitMotion(track(position, times), { keyframeTimesMs: [235, 1235] }) as Fit;
    const plan = playback(fit);
    for (let t = 0; t <= 1200; t++)
      assert(Math.abs(samplePlayback(plan, t) - position(135 + t)) < 1e-7);
    assert.deepEqual(fit.segments.parts.map((part) => part.startMs).slice(0, 2), [135, 235]);
    assert(Math.abs(fit.segments.parts[2]!.startMs - 650) < 1e-7);
    assert.equal(fit.segments.parts.at(-1)!.startMs, 1235);
    assert(fit.segments.reasons.includes('estimated-clock-linear'));
  }
});

test('an ambiguous join in a withheld fold prevents a stable verdict even at low error', () => {
  const position = (ms: number) => {
    const t = Math.max(0, ms - 200);
    return t < 404 ? 150 * ease(t / 404, [0.4, 0.6, 0.9, 0.98]) : 150 + 50 * (t - 404) / 596;
  };
  const times = Array.from({ length: 45 }, (_, i) => 200 + (i + (i < 44 ? 0.24 * Math.sin(2 * i) : 0)) * 1000 / 44);
  const rows = track(position, [0, 50, 100, 150, ...times]);
  const fit = fitMotion(rows, { keyframeTimesMs: [200] }) as Fit;
  assert(!fit.segments.reasons.includes('multiple-join-candidates'));
  assert(fit.validation.folds.every((f) => f.maxErrorPx <= 0.5));
  const train = rows.filter((_, i) => i % 3 !== 1);
  assert(!train.some((r) => r.ms === 200));
  const part = fitMotion(train, { validate: false }) as Fit;
  assert(part.segments.reasons.includes('multiple-join-candidates'));
  assert.equal(fit.validation.status, 'unstable');
  assert(fit.validation.reasons.includes('multiple-join-candidates'));
});

test('a measured part can contain a turn with two competing intersections', () => {
  for (const sign of [-1, 1]) {
    const position = (ms: number) => {
      const t = Math.max(0, ms - 200);
      const px = t < 552 ? 150 * ease(t / 552, [0.4, 0.6, 0.9, 0.98]) : 150 - (23 * (t - 552)) / 448;
      return sign * px;
    };
    const times = Array.from({ length: 22 }, (_, i) => 200 + (i * 1000) / 21);
    const samples = track(position, [0, 50, 100, 150, ...times]);
    const holdout = track(position, Array.from({ length: 1200 }, (_, i) => i + 0.5));
    const fit = fitMotion(samples, { keyframeTimesMs: [200], holdout }) as Fit;
    assert.equal(fit.holdout.status, 'within-budget');
    assert(fit.segments.reasons.includes('multiple-join-candidates'));
    assert(fit.validation.reasons.includes('multiple-join-candidates'));
    assert.notEqual(fit.validation.status, 'stable');
    assert(Math.abs(fit.segments.parts[2]!.startMs - 752) < 0.01);
    assert.equal(fit.segments.parts[1]!.startMs, 200);
    assert.equal(fit.acceptanceEligible, false);
  }
});

test('a smooth off-grid return can fool the midpoint checks and the measured reversal fit', () => {
  for (const reverse of [false, true]) {
    const position = (ms: number) => {
      const t = reverse ? 1000 - ms : ms;
      return t < 552 ? 150 * ease(t / 552, [0.4, 0.6, 0.9, 0.98]) : 150 - (23 * (t - 552)) / 448;
    };
    const times = Array.from({ length: 22 }, (_, i) => (i * 1000) / 21);
    const rows = track(position, times);
    const holdout = track(position, times.slice(1).map((t, i) => (times[i] + t) / 2));
    const fit = fitMotion(rows, { holdout }) as Fit;
    assert.equal(fit.holdout.status, 'within-budget');
    const plan = playback(fit);
    for (let t = 0; t <= 1000; t++) assert(Math.abs(samplePlayback(plan, t) - position(t)) <= 0.5);
    assert(fit.validation.reasons.includes('multiple-join-candidates'));
    assert.equal(fit.validation.status, 'unstable');
  }
});

test('a measured reversal and an independently inferred join have different timing evidence', () => {
  const at = (t: number) =>
    t < 552 ? 150 * ease(t / 552, [0.4, 0.4, 0.9, 1]) : 150 - (87 * (t - 552)) / 448;
  const times = Array.from({ length: 22 }, (_, i) => (i * 1000) / 21);
  const rows = track(at, times);
  const fit = fitMotion(rows) as Fit;
  assert(fit.segments.reasons.includes('directional-reversal'));
  const retained = rows.filter((_, i) => !i || i === rows.length - 1 || i % 3 !== 0);
  const fold = fitMotion(retained, { validate: false }) as Fit;
  assert(fold.segments.reasons.includes('independent-leg-easing'));
  assert(fit.validation.folds.every((f) => f.maxErrorPx <= 0.5));
  assert.equal(fit.validation.status, 'unstable');
  assert(fit.validation.reasons.includes('estimated-boundaries-vary'));
});

test('a plausible hidden overshoot prevents replacing a measured part with a monotone turn', () => {
  const at = (ms: number) => {
    const t = Math.max(0, ms - 200);
    return t < 480 ? 400 * ease(t / 480, [0.4, 0.5, 0.96, 1.04]) : 400 - (25 * (t - 480)) / 520;
  };
  const times = [0, 50, 100, 150, ...Array.from({ length: 28 }, (_, i) => 200 + (i * 1000) / 27)];
  const rows = track(at, times);
  const holdout = track(at, times.slice(1).map((t, i) => (times[i] + t) / 2));
  const fit = fitMotion(rows, { keyframeTimesMs: [200], holdout }) as Fit;
  assert(!fit.segments.reasons.includes('multiple-join-candidates'));
  assert.equal(fit.holdout.status, 'over-budget');
  assert.notEqual(fit.validation.status, 'stable');
});

test('rounded observations can support a sharper straight corner without increasing residuals', () => {
  const at = (ms: number) => {
    const t = Math.max(0, ms - 200);
    return Math.fround(t < 435 ? (100 * t) / 435 : 100 - (75 * (t - 435)) / 565);
  };
  const times = [0, 50, 100, 150, ...Array.from({ length: 37 }, (_, i) => 200 + (1000 * i) / 36)];
  const rows = track(at, times);
  const holdout = track(at, times.slice(1).map((t, i) => (t + times[i]) / 2));
  const fit = fitMotion(rows, { keyframeTimesMs: [200], holdout }) as Fit;
  const plan = playback(fit);
  assert(Math.abs(samplePlayback(plan, 635) - at(635)) < 0.01);
  assert.equal(fit.holdout.status, 'within-budget');
  assert(fit.segments.reasons.includes('estimated-linear-corner'));
  const fallback = fitLinear(rows.slice(4)) as Extract<LinearFit, { status: 'approximation' }>;
  const refined = (fit.segments.parts[1] as Extract<Part, { selected: 'linear' }>).linear;
  assert.equal(refined.stops.length, fallback.stops.length + 1);
  assert.deepEqual(refined.stops.filter(([t]) => Math.abs(t - 0.435) > 0.0001), fallback.stops);
  assert(refined.maxErrorPx <= fallback.maxErrorPx);
  assert(refined.rmsePx <= fallback.rmsePx);
  assert.equal(fit.sampleCount, rows.length);
});
