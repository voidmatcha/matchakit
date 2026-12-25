import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';
import type { Part } from '@matchakit/motion-fit';

type Linear = Extract<Part, { selected: 'linear' }>;

const parts = [
  { startMs: 0, durationMs: 100, fromPx: 0, toPx: 80, selected: 'linear',
    linear: { status: 'approximation', css: 'linear(0 0%, 0 99.9998%, 1 100%)' } },
  { startMs: 100, durationMs: 50, fromPx: 80, toPx: 80, selected: 'hold', hold: { css: 'linear' } },
  { startMs: 150, durationMs: 100, fromPx: 80, toPx: 0, selected: 'linear',
    linear: { status: 'approximation', css: 'linear(0 0%, 1 0.0002%, 1 100%)' } },
];
const report = { startMs: 0, durationMs: 250, fromPx: 0, toPx: 0, selected: 'segments',
  segments: { status: 'segmented', reasons: ['internal-hold'], parts } };

test('keep short linear edges inside the active CSS clock on both sides of a hold', () => {
  const snapshot = structuredClone(report);
  const plan = playback(report as Parameters<typeof playback>[0]);
  assert.deepEqual(report, snapshot);
  assert.ok(plan.parts[1].offsetMs > 100);
  assert.ok(plan.parts[2].offsetMs < 150);
  for (const [ms, value] of [[0,0], [99.9998,0], [99.9999,40], [100,80], [125,80],
    [150,80], [150.0001,40], [150.0002,0], [250,0]])
    assert.ok(Math.abs(samplePlayback(plan, ms) - value) < 1e-6, String(ms));
});

test('padding cannot repair a gap or disguise an invalid hold', () => {
  for (const delta of [{ startMs: 100.001 }, { durationMs: 49.999 }, { toPx: 80.1 },
    { hold: { css: 'linear', status: 'insufficient' } }]) {
    const bad = structuredClone(report);
    Object.assign(bad.segments.parts[1], delta);
    assert.throws(() => playback(bad as Parameters<typeof playback>[0]), RangeError);
  }
});

test('preserve slight drift across a measured internal hold and both linear shoulders', () => {
  const trace = structuredClone(report);
  const [left, middle, right] = trace.segments.parts;
  left.linear!.css = 'linear(0 0%, 0.00001 99.9998%, 1 100%)';
  right.linear!.css = 'linear(0 0%, 0.99999 0.0002%, 1 100%)';
  middle.selected = 'linear';
  delete middle.hold;
  middle.linear = { status: 'approximation', css: 'linear(0 0%, 1 100%)' };
  right.fromPx = middle.toPx = 80.00004;
  const plan = playback(trace as Parameters<typeof playback>[0]);
  assert.ok(plan.parts[1].offsetMs > 100);
  assert.ok(plan.parts[2].offsetMs < 150);
  for (const [ms, value] of [[99.9998, 0.0008], [99.9999, 40.0004], [100, 80],
    [125, 80.00002], [150, 80.00004], [150.0002, 0.0008000004]])
    assert.ok(Math.abs(samplePlayback(plan, ms) - value) < 1e-6, String(ms));
});
