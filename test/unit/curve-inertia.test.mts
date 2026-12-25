import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitScrollInertia,
  projectScrollInertia,
} from '@matchakit/motion-fit';
type Box = [x: number, y: number, width: number, height: number];
type Row = { ms: number; scrollPx: number; box: Box };

function trial(distance: number, alpha = 0.05) {
  const leg = (up: boolean) => {
    let state = up ? distance : 0;
    return Array.from({ length: 61 }, (_, i) => {
      const scrollPx = up ? distance * Math.exp(-i / 12) : distance * (1 - Math.exp(-i / 12));
      if (i) state = (1 - alpha) * state + alpha * scrollPx;
      return { ms: i * 16, scrollPx, box: [state, 2 * state, 80, 40] as Box };
    });
  };
  return { down: leg(false), up: leg(true) };
}
const trials = [trial(500), trial(600), trial(700), trial(600)];
const snapshot = JSON.stringify(trials);
const start = performance.now();
const model = fitScrollInertia(trials);
const fittingMs = performance.now() - start;

test('learns generic measured temporal response without altering input records', () => {
  assert.equal(JSON.stringify(trials), snapshot);
  assert(model.alpha > 0.04 && model.alpha < 0.06);
  assert.equal(model.diagnosticOnly, true);
  assert.equal(model.acceptanceEligible, false);
  const fresh = trial(550);
  for (const leg of [fresh.down, fresh.up]) {
    const p = projectScrollInertia(model, leg);
    assert(Object.isFrozen(p.boxes));
    assert.equal(p.boxes.length, leg.length);
    const peak = Math.max(
      ...p.boxes.map((b, i) => Math.max(...b!.map((v, j) => Math.abs(v - leg[i]!.box[j]!)))),
    );
    assert(peak < 0.5, `peak ${peak}, fit ${fittingMs} ms`);
  }
});

test('withholds repeated captures at their common distance and preserves unsupported coverage', () => {
  assert.equal(model.calibration.distanceGroups, 3);
  assert.equal(model.calibration.trials, 4);
  assert.equal(model.validation.distanceGroups, 3);
  assert.equal(model.validation.planned, 8 * 61);
  assert(model.validation.observed < model.validation.planned);
  assert.equal(model.validation.status, 'insufficient');
  assert.equal(
    projectScrollInertia(model, [
      { ms: 0, scrollPx: 1000 },
      { ms: 16, scrollPx: 1000 },
    ]).boxes[0],
    null,
  );
});

test('rejects unsupported cadences, missing observations and malformed time or sizes', () => {
  const bad = structuredClone(trials);
  bad[0]!.down[2]!.ms += 1;
  assert.throws(() => fitScrollInertia(bad));
  assert.throws(() => fitScrollInertia([trials[0]!, trials[0]!, trials[0]!]));
  const still = structuredClone(trials);
  still[0]!.down.forEach((r) => {
    r.scrollPx = 0;
  });
  assert.throws(() => fitScrollInertia(still));
  assert.throws(() =>
    projectScrollInertia(model, [
      { ms: 0, scrollPx: 0 },
      { ms: 17, scrollPx: 5 },
    ]),
  );
  assert.throws(() =>
    projectScrollInertia(model, [
      { ms: 1, scrollPx: 0 },
      { ms: 17, scrollPx: 5 },
    ]),
  );
  assert.throws(() => projectScrollInertia(model, [undefined as never, { ms: 16, scrollPx: 5 }]));
  const sizes = structuredClone(trials);
  sizes[0]!.down[1]!.box[2] = -1;
  assert.throws(() => fitScrollInertia(sizes));
});

test('rejects mutated model evidence and any acceptance promotion', () => {
  const rows = [
    { ms: 0, scrollPx: 0 },
    { ms: 16, scrollPx: 5 },
  ];
  for (const patch of [
    { acceptanceEligible: true },
    { diagnosticOnly: false },
    { schemaVersion: 2 },
    { alpha: Infinity },
    { lag: -1 },
    { cadenceMs: 0 },
    { knots: [0, 0, 1] },
    { boxes: [] },
    { supportPx: [0, Infinity] },
    { validation: null },
    { validation: { ...model.validation, status: 'sufficient' } },
    { validation: { ...model.validation, observed: -1 } },
    { validation: { ...model.validation, passing: 0, maxErrorPx: 0 } },
    { validation: { ...model.validation, planned: 1 } },
    { calibration: { ...model.calibration, trials: 2 } },
  ])
    assert.throws(() => projectScrollInertia({ ...model, ...patch } as never, rows));
});

function historyTrial(distance: number) {
  let state = 0;
  const returnHistory = Array.from({ length: 181 }, (_, i) => {
    const scrollPx = i >= 120 ? distance : distance * (1 - Math.exp(-i / 12));
    return { ms: 16 * i, scrollPx };
  });
  const all = returnHistory.map((r, i) => {
    if (i) state = 0.95 * state + 0.05 * r.scrollPx;
    return { ...r, box: [state, 2 * state, 80, 40] as Box };
  });
  const up = Array.from({ length: 61 }, (_, i) => {
    const scrollPx = distance * Math.exp(-i / 12);
    if (i) state = 0.95 * state + 0.05 * scrollPx;
    return { ms: 16 * i, scrollPx, box: [state, 2 * state, 80, 40] as Box };
  });
  return { down: all.slice(0, 61), up, returnHistory };
}
const historyTrials = [historyTrial(500), historyTrial(600), historyTrial(700)];
const historySnapshot = JSON.stringify(historyTrials);
const historyModel = fitScrollInertia(historyTrials);

test('learns a measured response with checked reversal history and adaptive calibration', () => {
  assert.equal(JSON.stringify(historyTrials), historySnapshot);
  assert.equal(historyModel.calibration.withHistory, true);
  assert(historyModel.knots.length <= 73);
  assert(historyModel.alpha > 0.04 && historyModel.alpha < 0.06);
  const fresh = historyTrial(550);
  for (const [rows, options] of [
    [fresh.down, {}],
    [fresh.up, { history: fresh.returnHistory }],
  ] as [Row[], { history?: typeof fresh.returnHistory }][]) {
    const p = projectScrollInertia(historyModel, rows, options);
    const peak = Math.max(
      ...p.boxes.map((b, i) => Math.max(...b!.map((v, j) => Math.abs(v - rows[i]!.box[j]!)))),
    );
    assert(
      peak < 0.5,
      `peak ${peak} alpha ${historyModel.alpha} lag ${historyModel.lag} CV ${JSON.stringify(historyModel.validation)}`,
    );
    assert.equal(p.acceptanceEligible, false);
  }
});

test('refuses inconsistent or incomplete reversal history without substitution', () => {
  const fresh = historyTrial(550);
  assert.throws(() => projectScrollInertia(historyModel, fresh.up));
  assert.throws(() => projectScrollInertia(historyModel, fresh.down, { history: fresh.returnHistory }));
  assert.throws(() => projectScrollInertia(model, fresh.up, { history: fresh.returnHistory }));
  assert.throws(() =>
    projectScrollInertia(historyModel, [
      { ms: 0, scrollPx: 1 },
      { ms: 16, scrollPx: 1 },
    ]),
  );
  assert.throws(() =>
    projectScrollInertia(historyModel, [
      { ms: 0, scrollPx: 1 },
      { ms: 16, scrollPx: 2 },
      { ms: 32, scrollPx: 1 },
    ]),
  );
  assert.throws(() =>
    projectScrollInertia(historyModel, fresh.up, { history: fresh.returnHistory.slice(0, 60) }),
  );
  const wrongPrefix = structuredClone(historyTrials);
  wrongPrefix[0]!.returnHistory[1]!.scrollPx += 0.1;
  assert.throws(() => fitScrollInertia(wrongPrefix));
  const mixed = structuredClone(historyTrials);
  delete (mixed[0] as { returnHistory?: unknown }).returnHistory;
  assert.throws(() => fitScrollInertia(mixed));
  const wrongCadence = structuredClone(historyTrials);
  wrongCadence[0]!.returnHistory[80]!.ms += 1;
  assert.throws(() => fitScrollInertia(wrongCadence));
  const tooLong = Array.from({ length: 1026 }, (_, i) => ({ ms: 16 * i, scrollPx: i }));
  assert.throws(() => projectScrollInertia(historyModel, fresh.up, { history: tooLong }));
});

test('uses the preceding history tail for every lagged offset across reversal', () => {
  const probe = {
    ...historyModel,
    alpha: 0.5,
    lag: 3,
    knots: [0, 500, 1000],
    boxes: [
      [0, 0, 80, 40],
      [500, 1000, 80, 40],
      [1000, 2000, 80, 40],
    ] as Box[],
    supportPx: [0, 1000] as [number, number],
  };
  const history = [0, 100, 200, 300].map((scrollPx, i) => ({ ms: 16 * i, scrollPx }));
  const rows = [300, 290, 280, 270].map((scrollPx, i) => ({ ms: 16 * i, scrollPx }));
  const result = projectScrollInertia(probe, rows, { history });
  assert.deepEqual(result.boxes, [
    [0, 0, 80, 40],
    [50, 100, 80, 40],
    [125, 250, 80, 40],
    [212.5, 425, 80, 40],
  ]);
});
