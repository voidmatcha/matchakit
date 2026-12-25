import assert from 'node:assert/strict';
import test from 'node:test';
import { assertMotion } from '../../packages/motion-fit/dist/module/assert.js';
import { frameGap } from '../../packages/motion-fit/dist/module/frame-gap.js';
import { excessPairs, readbackLog } from '../../packages/motion-fit/dist/module/readback.js';
import { scanIntervals } from '../../packages/motion-fit/dist/module/schedule.js';

const at = (...times) => times.map((ms) => ({ ms, px: ms }));

test('holdout samples outside the fitted window are refused on either side', () => {
  const training = at(100, 200, 300);
  const outside = /inside the fitted window/;
  assert.throws(() => scanIntervals(training, at(50, 150)), outside);
  assert.throws(() => scanIntervals(training, at(250, 350)), outside);
  assert.doesNotThrow(() => scanIntervals(training, at(150, 250)));
});

test('holdout samples on a fitted time are refused at either end of an interval', () => {
  const training = at(100, 200, 300);
  const shared = /disjoint from fit timestamps/;
  assert.throws(() => scanIntervals(training, at(100 + 1e-9, 150)), shared);
  assert.throws(() => scanIntervals(training, at(200 - 1e-9)), shared);
});

test('a rounding excess is accepted near zero but not on a far clock', () => {
  const period = 1000 / 60;
  const gaps = (origin) => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ ms: origin + i * period }));
    const gap = frameGap(rows, period);
    return rows.slice(1).filter((_, i) => gap(i + 1)).length;
  };
  assert.equal(gaps(0), 0);
  assert.ok(gaps(1e9) > 0);
});

test('reads closer than the clock resolution conflict on either clock', () => {
  const log = (rows) => {
    const clock = readbackLog();
    for (const [ms, readbackMs] of rows) clock.record(ms, readbackMs, 5);
    return clock.report();
  };
  assert.equal(log([[0, 0], [10, 10]]).status, 'separated');
  assert.deepEqual(log([[0, 0], [10, 3]]).unresolved, [[0, 10]]);
  assert.deepEqual(log([[0, 0], [3, 10]]).unresolved, [[0, 3]]);
});

test('a gap is only claimed between two observed reads', () => {
  const rows = [{ ms: 0, readbackMs: 0 }, { ms: 10 }, { ms: 20, readbackMs: 20 }, { ms: 30, readbackMs: 45 }];
  assert.deepEqual(excessPairs(rows, 20), [[20, 30]]);
});

test('assertion options must be a plain options object', () => {
  const track = { samples: at(0, 10, 20) };
  for (const options of [null, 5, 'maxErrorPx', []])
    assert.throws(() => assertMotion(track, track, options), /options must be an object/);
  assert.throws(() => assertMotion(track, track, { maxErrorPx: 1, maxGapMs: 0 }), /maxGapMs must be a finite positive/);
});
