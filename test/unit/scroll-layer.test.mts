import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitScrollLayer,
  projectScrollLayer,
} from '#motion-fit/layer.js';
import type { ScrollLayerRow } from '#motion-fit/types.js';

type Row = { scrollPx: number; box: [number, number, number, number] };

const row = (scrollPx: number, y: number, width = 100): Row => ({
  scrollPx,
  box: [20, y, width, 60],
});
const offsets = Array.from({ length: 41 }, (_, i) => i * i);
function lagRows(values: number[]) {
  return values.map((s: number, i: number) => row(s, 828 - s + 0.08 * values[Math.max(0, i - 1)]));
}

test('both measured directions establish document and fixed rules before curve fitting', () => {
  const down = offsets.map((s) => row(s, 200 - s));
  const up = [...down].reverse();
  const model = fitScrollLayer(down, up);
  assert.equal(model.kind, 'document');
  assert.equal(model.acceptanceEligible, false);
  assert.equal(projectScrollLayer(model, 'up', [1800, 1700]).boxes[1]![1], -1500);
  down[0].box[1] = -999;
  assert.equal(projectScrollLayer(model, 'down', [0, 40]).boxes[0]![1], 200);
  const fixed = fitScrollLayer(
    offsets.map((s) => row(s, 30)),
    offsets.toReversed().map((s) => row(s, 30)),
  );
  assert.equal(fixed.kind, 'fixed');
  const result = projectScrollLayer(fixed, 'up', [4000, -100]);
  assert.deepEqual(result.boxes, [
    [20, 30, 100, 60],
    [20, 30, 100, 60],
  ]);
  assert(Object.isFrozen(model.origin.box));
  assert(Object.isFrozen(result.boxes[0]));
});

test('calibration folds identify prior callback geometry and predict fresh distances', () => {
  const model = fitScrollLayer(lagRows(offsets), lagRows(offsets.toReversed()));
  assert.equal(model.kind, 'curves');
  for (const direction of ['down', 'up'] as const) {
    assert.equal(model.directions[direction].lag, 1);
    assert.equal(model.directions[direction].basis, 1);
    assert(model.directions[direction].validation!.maxErrorPx <= 1 / 64);
    assert(Object.isFrozen(model.directions[direction].knots[0].box));
    const held = direction === 'down' ? [0, 13, 77, 145, 537, 719] : [537, 490, 420, 90, 6, 0];
    const projected = projectScrollLayer(JSON.parse(JSON.stringify(model)), direction, held);
    assert.equal(projected.acceptanceEligible, false);
    assert.equal(projected.boxes.length, held.length);
    for (let i = 0; i < held.length; i++) {
      const expected = 828 - held[i] + 0.08 * held[Math.max(0, i - 1)];
      assert(Math.abs(projected.boxes[i]![1] - expected) < 1e-9);
    }
  }
});

test('unobserved layer intervals stay missing including the initial offset', () => {
  const down = offsets.map((s) => row(s, 300 + Math.sin(s / 300) * 80));
  const model = fitScrollLayer(down, down.toReversed());
  const result = projectScrollLayer(model, 'down', [-1, 10, 1800]);
  assert.equal(result.boxes[0], null);
  assert.equal(result.boxes[2], null);
  assert.equal(result.boxes[1]!.length, 4);
});

test('lag does not extend current geometry beyond the measured domain', () => {
  const model = fitScrollLayer(lagRows(offsets), lagRows(offsets.toReversed()));
  const down = projectScrollLayer(model, 'down', [0, 1800]);
  assert.equal(down.boxes[1], null);
  const up = projectScrollLayer(model, 'up', [100, -1]);
  assert.equal(up.boxes[1], null);
});

test('small calibrations keep a direct curve without certifying a lag', () => {
  const down = [row(0, 20), row(100, 40), row(200, 30)];
  const model = fitScrollLayer(down, down.toReversed());
  assert.equal(model.kind, 'curves');
  assert.equal(model.directions.down.lag, 0);
  assert.equal(model.directions.down.validation, null);
  assert.equal(projectScrollLayer(model, 'down', [0, 50]).boxes[1]![1], 30);
});

test('calibration rejects missing records, nonfinite geometry and unmeasured scroll', () => {
  const good = [row(0, 20), row(20, 10)];
  const holes = Array(2);
  for (const invalid of [
    holes,
    [good[0]],
    [row(0, 20), row(0.5, 10)],
    [row(0, 20), row(20, 10, -1)],
    [good[0], { scrollPx: 20, box: [0, NaN, 2, 3] }],
    [good[0], { scrollPx: 20, box: Array(4) }],
  ])
    assert.throws(() => fitScrollLayer(invalid as never, good));
  assert.throws(() => fitScrollLayer(good, [row(20, 10), row(20, 20)]));
  assert.throws(() => fitScrollLayer([row(-Number.MAX_VALUE, 0), row(Number.MAX_VALUE, 0)], good));
});

test('projection rejects mutated saved lag claims and missing offset frames', () => {
  const model = fitScrollLayer(lagRows(offsets), lagRows(offsets.toReversed()));
  const saved = JSON.parse(JSON.stringify(model));
  saved.directions.down.validation.maxErrorPx = 1;
  assert.throws(() => projectScrollLayer(saved, 'down', [0, 20]), /Unverified/);
  assert.throws(() => projectScrollLayer(model, 'sideways' as never, [0, 20]));
  assert.throws(() => projectScrollLayer(model, 'down', Array(2)));
  assert.throws(() => projectScrollLayer(model, 'down', [0, Infinity]));
  assert.throws(() => projectScrollLayer({ ...model, acceptanceEligible: true } as never, 'down', [0, 20]));
  const far = [row(-Number.MAX_VALUE, 20), row(-Number.MAX_VALUE / 2, -Number.MAX_VALUE / 2)];
  const ordinary = fitScrollLayer(far, far.toReversed());
  assert.throws(
    () => projectScrollLayer(ordinary, 'down', [-Number.MAX_VALUE, Number.MAX_VALUE]),
    /finite|Unsafe/,
  );
});
