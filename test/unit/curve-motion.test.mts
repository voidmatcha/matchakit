import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  fitSpring,
  analyzeTrack,
  compareMotion,
  fitMotion,
  playback,
  samplePlayback,
} from '@matchakit/motion-fit';
import type { Insufficient, LinearFit, SpringFit, StepsFit, Validation, SegmentedMotion } from '#motion-fit/types.js';

type Segmented = SegmentedMotion;
type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;
type Spring = Extract<SpringFit, { status: 'approximation' }>;
type Stepped = Exclude<StepsFit, Insufficient>;

function response({ frequency = 14, decay = 2, offset = 0, step = 0, hz = 60 } = {}) {
  // Evaluate in amplitude / phase form independently of the solver basis.
  return Array.from({ length: 4 * hz + 1 }, (_, i) => {
    const t = i / hz;
    const px =
      47 -
      156 *
        (1 -
          Math.hypot(1, decay / frequency) *
            Math.exp(-decay * t) *
            Math.cos(frequency * t - Math.atan(decay / frequency) + offset));
    return { ms: 55 + 1000 * t, px: step ? Math.round(px / step) * step : px };
  });
}

test('recovers a signed underdamped step without prior spring metadata', () => {
  for (const pixelStep of [0, 1]) {
    const samples = response({ step: pixelStep });
    const fit = fitMotion({ samples, pixelStep });
    assert.equal(fit.selected, 'spring');
    assert.equal((fit.spring as Spring).model, 'underdamped-zero-velocity-step');
    assert.equal(fit.startMs, 55);
    assert.ok(Math.abs((fit.spring as Spring).stiffnessPerUnitMass - 200) < 1);
    assert.ok(Math.abs((fit.spring as Spring).dampingPerUnitMass - 4) < 0.03);
    assert.equal((fit.spring as Spring).acceptanceEligible, false);
    assert.equal(fit.sourceSpring, undefined);
    assert.equal(fit.validation.status, 'stable');
    assert.equal(fit.validation.sampleCount, samples.length - 2);
    assert.deepEqual(fit.validation.prediction, {
      status: 'within-budget',
      overBudget: 0,
      insideBracket: 0,
      overBudgetInsideBracket: 0,
      widestBracketMs: 0,
    });
    const plan = playback(fit);
    const predicted = samples.map(({ ms }) => ({ ms, px: samplePlayback(plan, ms - 55) }));
    const score = compareMotion(samples, predicted);
    assert.ok(score.maxErrorPx <= fit.maxErrorPx);
    assert.ok(Math.abs(score.rmsePx - (fit.spring as Spring).rmsePx) < 1e-9);
    assert.equal(analyzeTrack({ samples, pixelStep }).selected, 'linear');
  }
});

test('declines unsupported springs, sparse evidence and measured discontinuities', () => {
  const samples = response();
  for (const input of [
    response({ offset: 0.35 }),
    response({ hz: 10 }),
    response({ decay: 0.1 }),
    samples.slice(0, 45),
    samples.map((s, i) => (i === 12 ? { ...s, gapBefore: true } : s)),
    samples.map((s, i) => (i === 20 ? { ...s, px: s.px + 2 } : s)),
    samples.map((s, i) => (i === 19 ? { ...s, ms: Infinity } : s)),
  ])
    assert.equal(fitSpring(input).status, 'insufficient');
  for (const options of [{ pixelStep: -1 }, { pixelStep: 1 }, { maxErrorPx: -1 }, { maxErrorPx: 0 }]) {
    assert.equal(fitSpring(samples, options).status, 'insufficient');
  }
});

const trip = Array.from({ length: 51 }, (_, i) => ({ ms: 7 + i * 10, px: Math.min(i, 20, 50 - i) * 5 }));
test('a segmented return plays on the measured clock, including a real hold', () => {
  const fit = fitMotion(trip);
  assert.equal(fit.selected, 'segments');
  assert.equal(fit.fromPx, fit.toPx);
  assert.equal((fit.segments as Segmented).parts[1].selected, 'hold');
  const plan = playback(fit);
  assert.deepEqual(
    plan.parts.map((p) => p.offsetMs),
    [0, 200, 300],
  );
  for (const s of trip) assert.ok(Math.abs(s.px - samplePlayback(plan, s.ms - 7)) < 1e-10);
  assert.equal(fit.acceptanceEligible, false);
  assert.equal(fit.selectionReason, 'observed-motion-boundaries');
});

test('folds expose a bad interior prediction even if the endpoints and input fit agree', () => {
  const rows = Array.from({ length: 27 }, (_, i) => ({ ms: i * 17, px: i === 14 ? 120 : i * 4 }));
  const fit = fitMotion(rows);
  assert.equal(fit.validation.status, 'unstable');
  assert.equal(fit.validation.sampleCount, 25);
  assert.equal(fit.validation.worstMs, 14 * 17);
  assert.ok(fit.validation.maxErrorPx > 60);
  assert.ok(fit.validation.reasons.includes('held-out-peak-exceeds-limit'));
  assert.equal(fit.selected, fitMotion(rows, { validate: false }).selected);
  assert.equal(fitMotion(rows, { validate: false }).validation.status, 'unchecked');
  assert.equal(fitMotion(rows.slice(0, 4)).validation.status, 'insufficient');
  assert.throws(() => fitMotion(rows, { validate: 'no' as never }), TypeError);
});

test('trace comparison detects a middle-frame regression and rejects shifted or missing observations', () => {
  const other = trip.map((p, i) => (i === 20 ? { ...p, px: 58 } : p));
  const d = compareMotion(trip, other);
  assert.equal(d.startErrorPx + d.endErrorPx, 0);
  assert.equal(d.maxErrorPx, 42);
  assert.equal(d.worstMs, 207);
  assert.equal(d.acceptanceEligible, false);
  assert.throws(
    () =>
      compareMotion(
        trip,
        trip.map((s) => ({ ...s, ms: s.ms + 1 })),
      ),
    /timestamps/,
  );
  assert.throws(() => compareMotion(trip, trip.slice(1)), /counts/);
  assert.throws(
    () =>
      compareMotion(
        trip,
        trip.map((s, i) => (i === 5 ? { ...s, gapBefore: true } : s)),
      ),
    /gap/,
  );
});

test('checkout and npm commands share opt-in motion results, exit codes and stdin', () => {
  const run = (file: string, opts: string[], input: unknown) =>
    spawnSync(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...opts], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      timeout: 10000,
    });
  const bin = '../fixtures/dispatch.mts',
    cli = '../fixtures/cli.mts';
  const output = run(bin, ['fit-motion', '-'], trip);
  assert.equal(output.status, 0, output.stderr);
  assert.deepEqual(JSON.parse(output.stdout), fitMotion(trip));
  assert.equal(output.stdout, run(cli, ['--motion', '-'], trip).stdout);
  assert.equal(run(cli, ['-'], trip).status, 2);
  assert.equal(run(bin, ['fit-motion'], []).status, 1);
  assert.equal(
    run(
      bin,
      ['fit-motion'],
      trip.map((s) => ({ ...s, px: 0 })),
    ).status,
    2,
  );
});

test('held-out diagnostics retain the actual neighboring times and positions on uneven clocks', () => {
  const rows = Array.from({ length: 27 }, (_, i) => ({
    ms: 51 + i * 17 + (i % 2) * 2,
    px: i === 14 ? 120 : i * 4,
  }));
  const { validation } = fitMotion(rows) as { validation: Scored };
  assert.equal(validation.worstMs, rows[14].ms);
  assert.equal(validation.worst.previousMs, rows[13].ms);
  assert.equal(validation.worst.nextMs, rows[15].ms);
  assert.equal(validation.worst.observedPx, 120);
  assert.equal(validation.worst.phase, 2);
  assert.equal(Math.abs(120 - validation.worst.predictedPx), validation.maxErrorPx);
  assert.equal(validation.nonEndpoint!.sampleCount, validation.sampleCount);
  assert.equal(validation.nonEndpoint!.rmsePx, validation.rmsePx);
});

test('endpoint plateaus cannot hide large misses and a subset never replaces the pooled score', () => {
  const track = (values: number[]) => values.map((px, i) => ({ ms: i * 15, px }));
  const rows = track([0, 0, 0, 0, 3, 11, 37, 73, 99, ...Array(24).fill(100)]);
  const { validation } = fitMotion(rows) as { validation: Scored };
  assert.equal(validation.status, 'unstable');
  assert.equal(validation.sampleCount, rows.length - 2);
  assert.equal(validation.nonEndpoint!.sampleCount, 5);
  assert.ok(validation.nonEndpoint!.rmsePx > validation.rmsePx);
  assert.ok(validation.nonEndpoint!.maxErrorPx <= validation.maxErrorPx);
  const jump = track([...Array(10).fill(0), ...Array(10).fill(10)]);
  const twoLevels = fitMotion(jump).validation as Scored;
  assert.equal(twoLevels.nonEndpoint, null);
  assert.ok(twoLevels.maxErrorPx > 0);
  jump[9].px = 4;
  const one = (fitMotion(jump).validation as Scored).nonEndpoint!;
  assert.equal(one.sampleCount, 1);
  assert.equal(one.rmsePx, one.maxErrorPx);
  assert.equal(one.worstMs, jump[9].ms);
});

test('equal plateaus with a held end reproduce the visible range without guessing an earlier jump', () => {
  const rows = Array.from({ length: 51 }, (_, i) => ({
    ms: 50 + 10 * i,
    px: 110 - 15 * Math.min(4, Math.floor(i / 10)),
  }));
  const fit = fitMotion(rows);
  assert.equal((fit.steps as Stepped).css, 'steps(5, jump-none)');
  assert.equal(fit.fromPx, 110);
  assert.equal(fit.toPx, 50);
  const plan = playback(fit);
  for (const [ms, px] of [
    [0, 110],
    [99.99, 110],
    [100, 95],
    [399, 65],
    [400, 50],
    [500, 50],
  ])
    assert.equal(samplePlayback(plan, ms), px);
  const corrupt = rows.map((r, i) => (i === 30 ? { ...r, px: 80 } : r));
  assert.notEqual(fitMotion(corrupt).selected, 'steps');
  assert.throws(() => playback({ ...fit, steps: { ...(fit.steps as Stepped), css: 'steps(1, jump-none)' } }));
});

test('compression leaves room for curvature between irregularly spaced observations', () => {
  const reference = (ms: number) => -17 * (1 - Math.exp(-5 * (1 - ms / 1000)));
  const rows = Array.from({ length: 41 }, (_, i) => {
    const ms = 25 * (i + (i && i < 40 ? 0.31 * Math.sin(1.68 * i) : 0));
    return { ms, px: Math.round(reference(ms) * 100) / 100 };
  });
  const fit = fitMotion(rows);
  const plan = playback(fit);
  const errors = Array.from({ length: 2001 }, (_, i) =>
    Math.abs(samplePlayback(plan, i / 2) - reference(i / 2)),
  );
  const peak = Math.max(...errors);
  assert.ok(peak <= 0.5, 'peak error ' + peak);
  assert.ok((fit.linear as Exclude<LinearFit, Insufficient>).stops.length < rows.length / 2);
});

test('arc refinement preserves direct reduction for quantized tracks and straight travel', () => {
  for (const pixelStep of [0, 0.01]) {
    const samples = Array.from({ length: 61 }, (_, i) => ({
      ms: 10 * i,
      px: pixelStep ? Math.round(3000 * Math.exp(-i / 10)) / 100 : i,
    }));
    const input = { samples, pixelStep };
    const raw = analyzeTrack(input);
    const fit = fitMotion(input);
    assert.equal(fit.selected, 'linear');
    assert.deepEqual(fit.linear, raw.linear);
  }
});

test('compression preserves a quantized ease between stationary endpoints', () => {
  for (const sign of [1, -1]) {
    const ideal = (ms: number) => {
      const progress = Math.max(0, Math.min(1, (ms - 200) / 600));
      return sign * 30 * (1 - Math.cos(Math.PI * progress));
    };
    const read = (ms: number) => ({ ms, px: Math.round(100 * ideal(ms)) / 100 });
    const rows = Array.from({ length: 41 }, (_, i) => read(25 * i));
    const fit = fitMotion(rows);
    const plan = playback(fit);
    for (let ms = 0; ms <= 1000; ms++)
      assert(Math.abs(samplePlayback(plan, ms) - ideal(ms)) <= 0.5);
  }
});

test('a marked reversal keeps curvature corrections inside its first leg', () => {
  const ideal = (ms: number) =>
    ms <= 1000 ? -17 * (1 - Math.exp(-5 * (1 - ms / 1000))) : -17 * (ms - 1000) / 500;
  const rows = Array.from({ length: 61 }, (_, i) => {
    const ms = 25 * (i + (i && i < 40 ? 0.31 * Math.sin(1.68 * i) : 0));
    return { ms, px: Math.round(100 * ideal(ms)) / 100 };
  });
  const fit = fitMotion(rows, { keyframeTimesMs: [1000] });
  const plan = playback(fit);
  assert.equal(fit.selected, 'segments');
  assert.equal(plan.parts[1].offsetMs, 1000);
  for (let ms = 0; ms <= 1500; ms++)
    assert(Math.abs(samplePlayback(plan, ms) - ideal(ms)) <= 0.5);
});
