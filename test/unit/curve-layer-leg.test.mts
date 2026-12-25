import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitScrollLeg, projectScrollLayer } from '@matchakit/motion-fit';

type Box = [x: number, y: number, width: number, height: number];

const rows = (start: number, step: number, n = 61) => Array.from({ length: n }, (_, i) => {
  const scrollPx = start + step * i;
  return { scrollPx, box: [15, 100 - scrollPx, 90, 20] as Box };
});

test('a verified one-way fit supports only the measured direction and interval', () => {
  for (const [direction, start, step] of [['down', 0, 1], ['up', 60, -1]] as ['down' | 'up', number, number][]) {
    const training = rows(start, step);
    const check = rows(start, step * 0.75);
    const { model, validation, acceptanceEligible } = fitScrollLeg(direction, training, check);
    assert.equal(acceptanceEligible, false);
    assert.equal(model!.direction, direction);
    assert.equal(validation.status, 'pass');
    assert.equal(validation.observed, 61);
    assert.equal(Object.isFrozen(model!.curve.knots), true);
    const other = direction === 'up' ? 'down' : 'up';
    assert.throws(() => projectScrollLayer(model!, other, [start, start - step]), /direction/);
    assert.throws(() => projectScrollLayer(model!, direction, [start, start - step]), /direction/);
    const positions = [start, start + step * 12.5, start + step * 61];
    assert.deepEqual(projectScrollLayer(JSON.parse(JSON.stringify(model)), direction, positions).boxes,
      [[15, 100 - start, 90, 20], [15, 100 - positions[1], 90, 20], null]);
  }
});

test('a missing reverse leg cannot be replaced by contradictory, incomplete or sparse evidence', () => {
  const train = rows(0, 2);
  const wrong = rows(0, 1);
  wrong[0]!.box[3] += 0.6;
  const contradicted = fitScrollLeg('down', train, wrong);
  assert.equal(contradicted.model, null);
  assert.equal(contradicted.validation.status, 'fail');
  assert.equal(contradicted.validation.passing, 60);
  for (const bad of [rows(60, -1), rows(0, 3), rows(0, 1, 15)]) {
    const fit = fitScrollLeg('down', train, bad);
    assert.equal(fit.model, null);
    assert.equal(fit.validation.status, 'insufficient');
  }
  for (const invalid of [rows(60, -1), rows(0, 1, 15), null, []])
    assert.throws(() => fitScrollLeg('down', invalid as never, rows(0, 1)));
  assert.throws(() => fitScrollLeg('down', train, train));
  assert.throws(() => fitScrollLeg('sideways' as never, train, rows(0, 1)));
});

test('a confirmation matching the mean cannot hide contradictory training frames', () => {
  const visit = rows(0, 1, 32);
  const repeated = (delta: number) => visit.flatMap(({ scrollPx, box }) =>
    [-delta, 0, delta].map((dy) => ({
      scrollPx, box: [box[0], box[1] + dy, box[2], box[3]] as Box,
    })),
  );
  const check = rows(0, 0.5);
  const fit = fitScrollLeg('down', repeated(2), check);
  assert.equal(fit.validation.status, 'pass');
  assert.equal(fit.model, null);
  assert.equal(fit.calibration.status, 'fail');
  assert.equal(fit.calibration.maxErrorPx, 2);
  assert.equal(fit.calibration.failed, 64);
  assert.equal(Object.isFrozen(fit.calibration), true);
  const stable = fitScrollLeg('down', repeated(0.25), check);
  assert.equal(stable.calibration.status, 'pass');
  assert.equal(stable.model!.kind, 'leg');
});
