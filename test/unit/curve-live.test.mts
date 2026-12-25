import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, inspectPlaybackClocks, playback } from '@matchakit/motion-fit';

const plan = playback(fitMotion(Array.from({ length: 21 }, (_, i) => ({ ms: i * 5, px: i * 5 }))));

test('a delayed animation can match its playhead and still miss the input clock', () => {
  const frames = [0, 20, 40, 60, 80, 100].map((animationMs) => ({
    ms: animationMs + 20, px: animationMs, animationMs, subjectKey: 'toggle',
  }));
  const original = structuredClone(frames);
  const result = inspectPlaybackClocks(plan, frames);
  assert.deepEqual(frames, original);
  assert.equal(result.sampleCount, 6);
  assert.equal(result.paired.count, 5);
  assert.ok(Math.abs(result.paired.inputMaxErrorPx! - 20) < 1e-9);
  assert.ok(result.paired.animationMaxErrorPx! < 1e-9);
  assert.deepEqual(result.input.outside, [5]);
  assert.equal(result.animation.count, 6);
  assert.equal(result.animation.missing.length, 0);
  assert.equal(result.diagnosticOnly, true);
  assert.equal(result.acceptanceEligible, false);
});

test('both clocks retain repeated playheads, missing reads and disjoint coverage', () => {
  const frames = [
    { ms: 10, animationMs: 0, px: 0 },
    { ms: 20, animationMs: 0, px: 8 },
    { ms: 30, animationMs: null, px: 90 },
    { ms: 40, animationMs: 150, px: 40 },
  ];
  const result = inspectPlaybackClocks(plan, frames);
  assert.deepEqual(result.animation.missing, [2]);
  assert.deepEqual(result.animation.outside, [3]);
  assert.equal(result.animation.count, 2);
  assert.equal(result.paired.animationMaxErrorPx, 8);
  assert.ok(Math.abs(result.input.maxErrorPx! - 60) < 1e-9);
  assert.equal(result.input.worstIndex, 2);
  assert.ok(result.paired.inputMaxErrorPx! < 13);
  const none = inspectPlaybackClocks(plan, frames.slice(2));
  assert.equal(none.paired.count, 0);
  assert.equal(none.paired.inputMaxErrorPx, null);
  assert.equal(none.paired.animationMaxErrorPx, null);
  assert.equal(none.animation.maxErrorPx, null);
  assert.equal(none.animation.worstIndex, null);
  assert.equal(none.input.count, 2);
});

test('invalid or recycled live traces do not turn into clock comparisons', () => {
  const first = { ms: 5, animationMs: 4, px: 3, subjectKey: 'one' };
  const last = { ...first, ms: 10, animationMs: 8 };
  for (const change of [
    { ms: 5 }, { px: NaN }, { subjectKey: 'two' }, { gapBefore: true }, { reason: 'lost' },
    { animationMs: 3 }, { animationMs: Infinity }, { animationMs: undefined },
    { animationMs: '8' }, { readbackMs: 10 }, { offsetMs: -1 },
  ]) assert.throws(() => inspectPlaybackClocks(plan, [first, { ...last, ...change }] as never));
  assert.throws(() => inspectPlaybackClocks({} as never, [first, last]));
  assert.throws(() => inspectPlaybackClocks(plan, { samples: [first, last] } as never));
});
