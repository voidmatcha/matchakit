import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitLinear,
  fitCubic,
  fitSteps,
  fitSpring,
  splitMotion,
  readTrack,
  fitMotion,
} from '#motion-fit/index.js';
import type { Acquisition, Comparison, Holdout, MotionFit, Sample, Validation } from '@matchakit/motion-fit';

type Fit = MotionFit & { holdout: Holdout };
type Recorded = MotionFit & {
  holdout: Holdout & { comparison: Comparison };
  validation: Extract<Validation, { status: 'stable' | 'unstable' }>;
  acquisition: Acquisition;
};

const track = (): Sample[] =>
  Array.from({ length: 81 }, (_, i) => ({ ms: i * 10, px: i + Math.sin(i / 8), subjectKey: 'card-a' }));
for (const defect of ['changed', 'missing', 'empty', 'whitespace', 'null', 'numeric', 'late-key']) {
  test(`direct fitters reject ${defect} subject identity`, () => {
    const rows = track();
    if (defect === 'changed') rows[40]!.subjectKey = 'card-b';
    if (defect === 'missing') delete rows[40]!.subjectKey;
    if (defect === 'empty') rows[40]!.subjectKey = '';
    if (defect === 'whitespace') rows[40]!.subjectKey = '  ';
    if (defect === 'null') rows[40]!.subjectKey = null as never;
    if (defect === 'numeric') rows[40]!.subjectKey = 2 as never;
    if (defect === 'late-key') delete rows[0]!.subjectKey;
    const original = structuredClone(rows);
    for (const fit of [fitLinear, fitCubic, fitSteps, fitSpring, splitMotion]) {
      const result = fit(rows);
      assert.equal(result.status, 'insufficient', fit.name);
      assert.equal(result.reason, 'invalid-subject', fit.name);
    }
    assert.throws(() => readTrack(rows), /subjectKey/);
    assert.throws(() => fitMotion(rows), /subjectKey/);
    assert.deepEqual(rows, original);
  });
}

test('same identity and omitted identity preserve valid direct fits', () => {
  const withKey = track();
  const withoutKey = withKey.map(({ subjectKey, ...point }) => point);
  for (const fit of [fitLinear, fitCubic, fitSteps, fitSpring, splitMotion])
    assert.deepEqual(fit(withKey), fit(withoutKey), fit.name);
  assert.deepEqual(fitMotion(withKey), fitMotion(withoutKey));
});

test('numeric, missing observation, time order and conflicting clock remain rejected', () => {
  for (const change of [
    (rows: Sample[]) => {
      rows[40]!.px = Infinity;
    },
    (rows: Sample[]) => {
      rows[40]!.reason = 'occluded';
    },
    (rows: Sample[]) => {
      rows[40]!.gapBefore = true;
    },
    (rows: Sample[]) => {
      rows[40]!.ms = rows[39]!.ms;
    },
    (rows: Sample[]) =>
      rows.forEach((r, i) => {
        r.readbackMs = i === 40 ? 390 : r.ms;
      }),
  ]) {
    const rows = track();
    change(rows);
    for (const fit of [fitLinear, fitCubic, fitSteps, fitSpring, splitMotion])
      assert.equal(fit(rows).status, 'insufficient', fit.name);
    assert.throws(() => readTrack(rows));
  }
});

const { explainFit } = await import('#motion-fit/index.js');
const measured = () =>
  Array.from({ length: 21 }, (_, i) => ({ ms: i * 20, px: i * 2, readbackMs: i * 20, resolutionMs: 1 }));
const independent = () =>
  Array.from({ length: 20 }, (_, i) => ({
    ms: i * 20 + 10,
    px: i * 2 + 1,
    readbackMs: i * 20 + 10,
    resolutionMs: 1,
  }));
function supported() {
  const rows = measured(),
    holdout = independent();
  return fitMotion(rows, {
    holdout,
    schedule: { fit: rows.map((r) => r.ms), holdout: holdout.map((r) => r.ms) },
  }) as Fit;
}

test('explanation requires scheduled independent coverage and measured clocks', () => {
  const fit = supported(),
    original = structuredClone(fit);
  const explanation = explainFit(fit);
  assert.equal(explanation.status, 'supported-observations');
  assert.deepEqual(explanation.reasons, []);
  assert.equal(explanation.diagnosticOnly, true);
  assert.equal(explanation.acceptanceEligible, false);
  assert.deepEqual(explanation.limitations, [
    'between-sample-motion-unverified',
    'clone-fidelity-unverified',
  ]);
  assert.deepEqual(fit, original);
  assert.equal(explainFit(fitMotion(measured())).status, 'unverified');
  assert(explainFit(fitMotion(measured())).reasons.includes('holdout-missing'));
  const unchecked = explainFit(fitMotion(measured(), { validate: false }));
  assert.equal(unchecked.status, 'unverified');
  assert(unchecked.reasons.includes('validation-unchecked'));
  const sparse = explainFit(fitMotion(measured().slice(0, 5)));
  assert.equal(sparse.status, 'unverified');
  assert(sparse.reasons.includes('validation-insufficient'));
});

test('partial observations, missing clocks and unstable validation never receive support', () => {
  for (const [modify, reason, status] of [
    [
      (fit) => {
        fit.holdout.status = 'partial';
      },
      'holdout-partial',
      'unverified',
    ],
    [
      (fit) => {
        fit.holdout.scheduleChecked = false;
      },
      'holdout-schedule-unchecked',
      'unverified',
    ],
    [
      (fit) => {
        fit.holdout.coveredIntervals--;
      },
      'holdout-coverage-incomplete',
      'unverified',
    ],
    [
      (fit) => {
        delete fit.acquisition;
      },
      'clock-unverified',
      'unverified',
    ],
    [
      (fit) => {
        fit.acquisition!.status = 'unknown';
      },
      'clock-unknown',
      'unverified',
    ],
    [
      (fit) => {
        fit.acquisition!.status = 'conflict';
      },
      'clock-conflict',
      'contradicted',
    ],
    [
      (fit) => {
        fit.validation.status = 'unstable';
      },
      'validation-unstable',
      'contradicted',
    ],
    [
      (fit) => {
        fit.holdout.status = 'over-budget';
      },
      'holdout-over-budget',
      'contradicted',
    ],
    [
      (fit) => {
        fit.stepClockAmbiguity = [{} as never];
      },
      'step-clock-ambiguity',
      'unverified',
    ],
  ] as [(fit: Fit) => void, string, string][]) {
    const fit = supported();
    modify(fit);
    const explanation = explainFit(fit);
    assert.equal(explanation.status, status, reason);
    assert(explanation.reasons.includes(reason), reason);
    assert.equal(explanation.acceptanceEligible, false);
  }
});

test('explanation refuses unrelated objects and preserves no-fit', () => {
  for (const value of [null, [], {}, { selected: 'linear', validation: { status: 'stable' } }])
    assert.throws(() => explainFit(value as never), /fitMotion/);
  const fit = supported();
  fit.selected = null;
  assert.equal(explainFit(fit).status, 'no-fit');
});

test('independently observed mismatch contradicts an otherwise stable fit', () => {
  const rows = measured(),
    holdout = independent();
  holdout[9]!.px += 5;
  const fit = fitMotion(rows, {
    holdout,
    schedule: { fit: rows.map((r) => r.ms), holdout: holdout.map((r) => r.ms) },
  });
  assert.equal(fit.validation.status, 'stable');
  assert.equal(fit.holdout!.status, 'over-budget');
  assert.deepEqual(explainFit(fit).reasons, ['holdout-over-budget']);
  assert.equal(explainFit(fit).status, 'contradicted');
});

for (const [name, change, status] of [
  ['missing comparison', (f) => delete (f.holdout as { comparison?: Comparison }).comparison, 'unverified'],
  ['oversized holdout error', (f) => (f.holdout.comparison.maxErrorPx = 12), 'contradicted'],
  ['undersampled holdout', (f) => (f.holdout.comparison.sampleCount = 1), 'unverified'],
  ['empty folds', (f) => (f.validation.folds = []), 'unverified'],
  ['missing phase', (f) => f.validation.folds.pop(), 'unverified'],
  ['oversized fold error', (f) => (f.validation.folds[1]!.maxErrorPx = 7), 'contradicted'],
  ['nonfinite score', (f) => (f.validation.rmsePx = NaN), 'unverified'],
  ['missing readbacks', (f) => delete (f.acquisition as Partial<Acquisition>).readings, 'unverified'],
  ['conflicting readbacks', (f) => (f.acquisition.readings[5]!.readbackMs += 8), 'contradicted'],
  ['missing tolerance', (f) => delete (f as Partial<Recorded>).maxErrorPx, 'unverified'],
] as [string, (f: Recorded) => unknown, string][]) {
  test('explanations recheck recorded evidence despite stale status labels: ' + name, () => {
    const fit = JSON.parse(JSON.stringify(supported()));
    assert.equal(explainFit(fit).status, 'supported-observations');
    change(fit);
    const summary = explainFit(fit);
    assert.equal(summary.status, status);
    assert(summary.reasons.length > 0);
    assert.equal(summary.acceptanceEligible, false);
  });
}
