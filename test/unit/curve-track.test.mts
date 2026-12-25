import test from 'node:test';
import assert from 'node:assert/strict';
import { readTrack } from '#motion-fit/track.js';
import { fitMotion } from '@matchakit/motion-fit';
import type { Sample } from '#motion-fit/index.js';

const samples = () => [
  { ms: 125, px: 50, reason: null, correlation: 0.99 },
  { ms: 141.25, px: 44, reason: null, correlation: 0.99 },
  { ms: 168.5, px: 38, reason: null, correlation: 0.99 },
];
const video = (rows: Sample[] = samples()) => ({
  schemaVersion: 1,
  diagnosticOnly: true,
  acceptanceEligible: false,
  wholeCloneCertified: false,
  status: 'observed',
  axis: 'y',
  videoSha256: '1'.repeat(64),
  dpr: 2,
  samples: rows,
  issues: [],
  maxGapMs: 27.25,
  spring: null,
  curve: null,
  comparison: null,
});

test('flat and wrapped samples retain real timestamps and reverse travel', () => {
  const rows = samples();
  const result = readTrack(rows);
  assert.deepEqual(result, { samples: rows.map(({ ms, px }) => ({ ms, px })), pixelStep: 0 });
  assert.notEqual(result.samples, rows);
  assert.deepEqual(readTrack({ samples: rows, pixelStep: 0.25 }), { ...result, pixelStep: 0.25 });
});

test('one subject must survive every sample, even when replacement leaves the same position', () => {
  const stable = samples().map((row) => ({ ...row, subjectKey: 'card-id' }));
  assert.equal(readTrack(stable).samples[1]!.subjectKey, 'card-id');
  for (const subjectKey of [null, false, '', '   ', {}, 4, undefined, 'replacement']) {
    const changed = stable.map((row, i) => ({ ...row, px: 10, ...(i === 1 && { subjectKey }) }));
    assert.throws(() => readTrack(video(changed as never)), /subjectKey/);
    assert.throws(() => readTrack(changed), /subjectKey/);
  }
  assert.throws(() => readTrack([samples()[0], ...stable.slice(1)]), /subjectKey/);
});

test('holdout samples must cover the same subject and cannot change a fit by adding labels', () => {
  const rows = Array.from({ length: 41 }, (_, i) => ({ ms: i * 10, px: 3 * i }));
  const tagged = (key: string, points: Sample[]) => points.map((row) => ({ ...row, subjectKey: key }));
  const fit = rows.filter((_, i) => !(i % 2)), held = rows.filter((_, i) => i % 2);
  const input = tagged('item', fit), holdout = tagged('item', held);
  assert.deepEqual(fitMotion(input, { holdout }), fitMotion(fit, { holdout: held }));
  assert.throws(() => fitMotion(input, { holdout: tagged('other', held) }), /subjectKey/);
  assert.throws(() => fitMotion(input, { holdout: held }), /subjectKey/);
  assert.throws(() => fitMotion(fit, { holdout }), /subjectKey/);
});

test('a generic supplied spring is never carried as a Python diagnostic', () => {
  const result = readTrack({ samples: samples(), spring: { diagnosticOnly: true } });
  assert.equal(Object.hasOwn(result, 'sourceSpring'), false);
});

test('video quantization comes from DPR and keeps observed time origins', () => {
  const report: ReturnType<typeof video> & { pixelStep?: number } = video();
  report.pixelStep = 100;
  const result = readTrack(report, { axis: 'y' });
  assert.equal(result.pixelStep, 0.5);
  assert.equal(result.samples[0]!.ms, 125);
  assert.equal(Object.hasOwn(result, 'sourceSpring'), false);
  assert.throws(() => readTrack(report, { axis: 'x' }), /differs/);
});

test('XY video requires explicit projected axis and refuses missing axes', () => {
  const report = {
    ...video(),
    axis: 'xy',
    samples: [{ ms: 0, xPx: 1, yPx: 2 }],
    axes: {
      x: { axis: 'x', samples: samples(), spring: null, issues: [] },
      y: {
        axis: 'y',
        samples: samples().map((row) => ({ ...row, px: -row.px })),
        spring: null,
        issues: [],
      },
    },
  };
  assert.throws(() => readTrack(report), /explicitly/);
  assert.equal(readTrack(report, { axis: 'x' }).samples[0]!.px, 50);
  assert.equal(readTrack(report, { axis: 'y' }).samples[0]!.px, -50);
  delete (report.axes as { y?: unknown }).y;
  assert.throws(() => readTrack(report, { axis: 'y' }), /missing/);
});

test('unresolved report or selected-axis issues cannot become a fit track', () => {
  for (const changed of [
    { status: 'unresolved' },
    { issues: ['sampling-gap'] },
    { issues: null },
    { acceptanceEligible: true },
    { wholeCloneCertified: true },
    { diagnosticOnly: false },
    { schemaVersion: 2 },
    { dpr: 0 },
    { dpr: NaN },
    { dpr: '2' },
  ])
    assert.throws(() => readTrack({ ...video(), ...changed }));
  const report = {
    ...video(),
    axis: 'xy',
    axes: {
      x: { axis: 'x', samples: samples(), issues: ['weak-match'] },
    },
  };
  assert.throws(() => readTrack(report, { axis: 'x' }), /issues/);
});

test('missing values and gaps are rejected instead of deleting sample rows', () => {
  for (const changed of [
    { ms: 125 },
    { ms: NaN },
    { ms: Infinity },
    { ms: -1 },
    { px: null },
    { px: '44' },
    { px: Infinity },
    { reason: 'weak-match' },
    { reason: '' },
    { gapBefore: true },
  ]) {
    const rows = samples();
    Object.assign(rows[1]!, changed);
    assert.throws(() => readTrack(rows));
  }
  assert.throws(() => readTrack(samples().toReversed()), /increase/);
  const sparse = samples();
  delete sparse[1];
  assert.throws(() => readTrack(sparse), /Sample 1/);
  assert.throws(() => readTrack(new Array(3)), /Sample 0/);
  assert.throws(() => readTrack([samples()[0]]), /2 to 4096/);
  assert.throws(() => readTrack({ samples: samples(), pixelStep: -1 }), /pixelStep/);
  assert.throws(() => readTrack({ samples: samples(), pixelStep: Infinity }), /pixelStep/);
  assert.throws(() => readTrack({ samples: samples(), axis: 'x' }), /metadata/);
  assert.throws(() => readTrack(samples(), { axis: 'z' } as never), /Axis/);
});

test('video enforces actual interframe gaps even if issue metadata is empty', () => {
  const rows = samples();
  rows[2]!.ms = 300;
  assert.throws(() => readTrack(video(rows)), /sampling gap/);
  assert.equal(readTrack(rows).samples[2]!.ms, 300);
});

function springReport() {
  const omega = 14,
    decay = 1.68,
    beta = Math.sqrt(omega ** 2 - decay ** 2);
  const rows = Array.from({ length: 61 }, (_, i) => {
    const ms = (4000 * i) / 60,
      t = ms / 1000;
    return {
      ms,
      px: 120 * (1 - Math.exp(-decay * t) * (Math.cos(beta * t) + (decay / beta) * Math.sin(beta * t))),
      reason: null,
    };
  });
  return {
    ...video(rows),
    spring: {
      model: 'underdamped-zero-velocity-step',
      diagnosticOnly: true,
      acceptanceEligible: false,
      omegaNPerSecond: omega,
      dampedFrequencyPerSecond: beta,
      decayPerSecond: decay,
      stiffnessPerUnitMass: omega ** 2,
      dampingPerUnitMass: 2 * decay,
      dampingRatio: decay / omega,
      initialPx: 0,
      equilibriumPx: 120,
      displacementPx: 120,
      rmsePx: 0,
      maxResidualPx: 0,
      pixelStepPx: 0.5,
      durationMs: 4000,
      sampleCount: rows.length,
      parameterUnits: {
        omegaNPerSecond: 'rad/s',
        dampedFrequencyPerSecond: 'rad/s',
        decayPerSecond: '1/s',
        stiffnessPerUnitMass: '1/s^2',
        dampingPerUnitMass: '1/s',
      },
      assumptions: ['Untrusted arbitrary string'],
      limitations: ['Untrusted arbitrary string'],
      wholeCloneCertified: true,
      arbitraryProperty: 'do not retain',
    },
  };
}

test('a consistent video spring preserves only the documented diagnostic model', () => {
  const report = springReport();
  const result = readTrack(report);
  assert.equal(result.sourceSpring!.model, 'underdamped-zero-velocity-step');
  assert.equal(result.sourceSpring!.acceptanceEligible, false);
  assert.equal(result.sourceSpring!.omegaNPerSecond, 14);
  for (const key of ['assumptions', 'limitations', 'wholeCloneCertified', 'arbitraryProperty']) {
    assert.equal(Object.hasOwn(result.sourceSpring!, key), false);
  }
  assert.notEqual(result.sourceSpring!.parameterUnits, report.spring.parameterUnits);
});

test('malformed spring claims cannot be carried into fitted results', () => {
  for (const changed of [
    { acceptanceEligible: true },
    { diagnosticOnly: false },
    { model: 'spring' },
    { sampleCount: 60 },
    { durationMs: 3000 },
    { durationMs: 1e6 },
    { pixelStepPx: 1 },
    { rmsePx: -0.1 },
    { rmsePx: 1, maxResidualPx: 0.5 },
    { maxResidualPx: Infinity },
    { omegaNPerSecond: 0 },
    { dampingRatio: 0.9 },
    { decayPerSecond: 2 },
    { dampedFrequencyPerSecond: 100 },
    { stiffnessPerUnitMass: 1 },
    { dampingPerUnitMass: 1 },
    { equilibriumPx: 121 },
    { parameterUnits: { omegaNPerSecond: 'Hz' } },
  ]) {
    const report = springReport();
    Object.assign(report.spring, changed);
    assert.throws(() => readTrack(report), /spring/);
  }
});

test('spring diagnostics can come from the selected XY axis', () => {
  const original = springReport();
  const report = {
    ...original,
    axis: 'xy',
    spring: null,
    axes: {
      x: { axis: 'x', samples: original.samples, spring: original.spring, issues: [] },
      y: { axis: 'y', samples: original.samples, spring: null, issues: [] },
    },
  };
  assert.equal(readTrack(report, { axis: 'x' }).sourceSpring!.omegaNPerSecond, 14);
  assert.equal(readTrack(report, { axis: 'y' }).sourceSpring, undefined);
});

test('reported residuals must describe the supplied spring track', () => {
  const changedPoint = springReport();
  changedPoint.samples[12]!.px += 4;
  assert.throws(() => readTrack(changedPoint), /residuals do not match/);
  const shiftedTrack = springReport();
  shiftedTrack.samples = shiftedTrack.samples.map((row) => ({ ...row, px: row.px + 10 }));
  assert.throws(() => readTrack(shiftedTrack), /residuals do not match/);
  const forgedResidual = springReport();
  forgedResidual.spring.rmsePx = 0.1;
  forgedResidual.spring.maxResidualPx = 0.3;
  assert.throws(() => readTrack(forgedResidual), /residuals do not match/);
  const observedResidual = springReport();
  observedResidual.samples = observedResidual.samples.map((row) => ({ ...row, px: row.px + 0.25 }));
  observedResidual.spring.rmsePx = 0.25;
  observedResidual.spring.maxResidualPx = 0.25;
  assert.equal(readTrack(observedResidual).sourceSpring!.rmsePx, 0.25);
});

test('a represented video gap just above 80 ms can round down in subtraction', () => {
  const pair = (ms: number) => [{ ms, px: 1 }, { ms: 80.01, px: 2 }];
  assert.equal(80.01 - 0.01, 80);
  assert.throws(() => readTrack(video(pair(0.01))), /sampling gap/);
  assert.deepEqual(readTrack(video(pair(0.01000000000001))).samples, pair(0.01000000000001));
  assert.deepEqual(readTrack(pair(0.01)).samples, pair(0.01));
});

test('a video spring duration must identify the actual last sample', () => {
  const report = springReport();
  const last = 4001;
  const { decayPerSecond: a, dampedFrequencyPerSecond: b } = report.spring;
  const t = last / 1000;
  report.samples.push({
    ms: last,
    px: 120 * (1 - Math.exp(-a * t) * (Math.cos(b * t) + (a / b) * Math.sin(b * t))),
  });
  report.spring.sampleCount++;
  assert.notEqual(t * 1000, last);
  for (const durationMs of [last, t * 1000]) {
    report.spring.durationMs = durationMs;
    const track = readTrack(report);
    assert.equal(track.samples.at(-1)!.ms, last);
    assert.equal(track.sourceSpring!.durationMs, durationMs);
  }
  for (const durationMs of [last - 1e-5, last + 1e-5]) {
    report.spring.durationMs = durationMs;
    assert.throws(() => readTrack(report), /spring/);
  }
});

test('distinct video samples cannot collapse on the source spring clock', () => {
  const report = springReport();
  const ms = 500.001;
  const { decayPerSecond: a, dampedFrequencyPerSecond: b } = report.spring;
  const t = ms / 1000;
  const px = 120 * (1 - Math.exp(-a * t) * (Math.cos(b * t) + (a / b) * Math.sin(b * t)));
  assert.ok(ms < t * 1000);
  report.samples.splice(8, 0, { ms, px }, { ms: t * 1000, px });
  report.spring.sampleCount += 2;
  assert.equal(readTrack(report.samples).samples.length, 63);
  assert.throws(() => readTrack(report), /spring/);
});
