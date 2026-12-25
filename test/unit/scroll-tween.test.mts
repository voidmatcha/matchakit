import test from 'node:test';
import assert from 'node:assert/strict';
import { projectScrollTween, projectScrollScrub } from '#motion-fit/index.js';
import type { ScrollEase } from '#motion-fit/index.js';

type Rule = Parameters<typeof projectScrollTween>[2];
type Scrub = Parameters<typeof projectScrollScrub>[2];

const state = { startPx: 0, scrollPx: 0 };
const rule: Rule = { thresholdPx: 10, durationMs: 100, ease: 'linear', repeat: true, targetPx: 100 };
const rows = (offsets: number[]) => offsets.map((scrollPx: number, i: number) => ({ scrollPx, ms: 25 * i }));

const scrub: Scrub = { startPx: 10, endPx: 110, durationMs: 100, ease: 'linear' };

test('scrub reaches the goal when the scroller keeps moving past an endpoint', () => {
  const result = projectScrollScrub(rows([110, 120, 130, 140, 150]), 0, scrub);
  assert.deepEqual(result.triggerIndices, [0]);
  assert.deepEqual(result.progress, [0, 0.25, 0.5, 0.75, 1]);
  assert.ok(result.settled && Object.isFrozen(result.progress));
  assert.ok(result.diagnosticOnly && !result.acceptanceEligible);
});

test('reversing a scrub starts at current progress, even with uneven cadence', () => {
  const trace = [{ ms: 6, scrollPx: 110 }, { ms: 56, scrollPx: 5 }, { ms: 81, scrollPx: 0 }];
  const result = projectScrollScrub(trace, 60, scrub);
  assert.deepEqual(result.triggerIndices, [0, 1]);
  assert.deepEqual(result.progress, [0.5, 0.75, 0.5625]);
  assert.equal(result.settled, false);
});

test('source Expo variant and a partial final tick remain distinguishable', () => {
  const result = projectScrollScrub(rows([110, 110, 110]), 0, { ...scrub, ease: 'expo.out' });
  assert.equal(result.progress[2], 0.9765625);
  assert.equal(result.settled, false);
  assert.throws(() => projectScrollScrub(rows([1]), 0, { ...scrub, endPx: 10 }));
  assert.throws(() => projectScrollScrub(rows([1]), NaN, scrub));
  assert.throws(() => projectScrollScrub([{ ms: 5, scrollPx: 20, value: 0 }] as never, 0, scrub));
  assert.throws(() => projectScrollScrub([...rows([1]), ...rows([2])], 0, scrub));
});

test('strict crossing and overlapping writes preserve the prior tween at replacement time', () => {
  const p = projectScrollTween(rows([10, 11, 26, 26, 26, 26, 26]), state, rule);
  assert.deepEqual(p.triggerIndices, [1, 2]);
  assert.deepEqual(p.positions, [0, 0, 25, 62.5, 75, 87.5, 100]);
  assert.equal(p.lastTriggerPx, 26);
  assert.equal(p.settled, true);
  assert.ok(Object.isFrozen(p.positions) && Object.isFrozen(p.triggerIndices));
  assert.ok(p.diagnosticOnly && !p.acceptanceEligible);
});

test('the next settled leg retains the last trigger offset through direction reversal', () => {
  const down = projectScrollTween(rows([20, 20, 22, 24, 28]), state, rule);
  assert.equal(down.lastTriggerPx, 20);
  const up = projectScrollTween(rows([15, 10, 8, 8]), {
    startPx: 100, scrollPx: 28, lastTriggerPx: down.lastTriggerPx,
  }, { ...rule, targetPx: 0 });
  assert.deepEqual(up.triggerIndices, [2]);
  assert.deepEqual(up.positions, [100, 100, 100, 75]);
  assert.equal(up.settled, false);
});

test('one-shot response can restart on descending through a second source boundary', () => {
  const leg = rows([60, 30, 20, 10, 0]);
  const input = { ...state, scrollPx: 80 };
  const plain = projectScrollTween(leg, input, { ...rule, repeat: false });
  const reset = projectScrollTween(leg, input, { ...rule, repeat: false, restartAtPx: 30 });
  assert.deepEqual(plain.positions, [0, 25, 50, 75, 100]);
  assert.deepEqual(reset.triggerIndices, [0, 1]);
  assert.deepEqual(reset.positions, [0, 25, 62.5, 75, 87.5]);
  assert.equal(projectScrollTween(rows([10, 11]), state, rule).settled, false);
});

test('source cubic and power easing use the actual timestamps including a delayed tick', () => {
  const frames = [{ ms: 2, scrollPx: 25 }, { ms: 52, scrollPx: 25 }, { ms: 104, scrollPx: 25 }];
  for (const [ease, middle] of [['power3.in', 6.25], ['power3.out', 93.75], ['power3.inOut', 50],
    [[0.42, 0, 0.58, 1], 50]] as [ScrollEase, number][]) {
    assert.deepEqual(projectScrollTween(frames, state, { ...rule, ease }).positions, [0, middle, 100]);
  }
});

test('reject extra observations, ambiguous rules, reversals, missing ticks and unsafe numerics', () => {
  for (const change of [
    { repeat: undefined }, { ease: 'auto' }, { ease: [1, 2, 2, 1] }, { thresholdPx: -1 },
    { durationMs: 0 }, { restartAtPx: 4 }, { targetPx: null }, { offsetMs: 5 },
  ]) assert.throws(() => projectScrollTween(rows([1]), state, { ...rule, ...change } as never));
  for (const frames of [[], rows([1, 0]), rows([1, NaN]), rows([1, -1]), Array(1),
    [{ scrollPx: 1, ms: 2, actual: 32 }], [{ scrollPx: 1, ms: 2 }, { scrollPx: 1, ms: 2 }]]) {
    assert.throws(() => projectScrollTween(frames, state, rule));
  }
  assert.throws(() => projectScrollTween(rows([0]), { ...state, lastTriggerPx: 20 }, rule));
  assert.throws(() => projectScrollTween(rows([0]), { ...state, startPx: -1e308 }, { ...rule, targetPx: 1e308 }));
});
