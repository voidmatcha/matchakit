import test from 'node:test';
import assert from 'node:assert/strict';
import { midpointRequests } from '../../examples/seekable-motion/schedule.mjs';

const track = (fn = (t: number) => 140 * Math.sin(2 * Math.PI * t)) =>
  Array.from({ length: 21 }, (_, i) => ({
    ms: 100 + i * 45,
    readbackMs: 100 + i * 45,
    resolutionMs: 1,
    subjectKey: 'card',
    px: fn(i / 20),
  }));
const seek = { seekable: true };

test('a live recording never schedules a seek, even with a truthy capability string', () => {
  for (const options of [undefined, { seekable: false }, { seekable: 'true' }]) {
    const plan = midpointRequests(track(), options as never);
    assert.equal(plan.reason, 'independent-seek-required');
    assert.deepEqual(plan.times, []);
    assert.equal(plan.acceptanceEligible, false);
  }
});
test('one midpoint per interval preserves original clocks and does not mutate the input', () => {
  const original = track();
  const rows = Object.freeze(original.map((row) => Object.freeze({ ...row })));
  const plan = midpointRequests(rows, seek);
  assert.equal(plan.reason, 'unstable-fit');
  assert.deepEqual(
    plan.times,
    Array.from({ length: 20 }, (_, i) => 123 + i * 45),
  );
  assert.equal(plan.diagnosticOnly, true);
  assert.equal(plan.acceptanceEligible, false);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.times));
  assert.deepEqual(rows, original);
});
test('empty requests for stable and unmeasurable tracks never imply acceptance', () => {
  for (const fn of [(t: number) => 120 * t, () => 0]) {
    const plan = midpointRequests(track(fn), seek);
    assert.deepEqual(plan.times, []);
    assert.equal(plan.acceptanceEligible, false);
  }
});
test('rejects uncertain clocks, subject changes, extra fields and gaps', () => {
  for (const patch of [
    { ms: 0, readbackMs: 0 },
    { readbackMs: null },
    { resolutionMs: 4 },
    { subjectKey: 'different' },
    { px: NaN },
    { gapBefore: true },
    { extra: 1 },
  ]) {
    const rows = track();
    Object.assign(rows[9], patch);
    const plan = midpointRequests(rows, seek);
    assert.equal(plan.reason, 'incomplete-input');
    assert.deepEqual(plan.times, []);
  }
  const sparse = track();
  delete sparse[8];
  assert.equal(midpointRequests(sparse, seek).reason, 'incomplete-input');
  for (const len of [0, 7, 129]) assert.equal(midpointRequests(Array(len), seek).reason, 'sample-count');
});
