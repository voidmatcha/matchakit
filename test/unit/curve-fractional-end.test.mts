import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';

const linear = (startMs: number, durationMs: number, fromPx: number, toPx: number) => ({
  startMs, durationMs, fromPx, toPx, selected: 'linear', linear: { css: 'linear' },
});

for (const origin of [2 ** 40, 2 ** 48]) {
  test('a fractional duration survives a large origin ' + origin, () => {
    const duration = 0.09;
    const direct = linear(origin, duration, 0, 100);
    const tail = linear(origin + 1, duration, 20, 120);
    const segmented = {
      startMs: origin, durationMs: 1 + duration, fromPx: 0, toPx: 120, selected: 'segments',
      segments: { status: 'segmented', parts: [linear(origin, 1, 0, 20), tail] },
    };
    for (const report of [direct, segmented]) {
      const plan = playback(report as never);
      const part = plan.parts.at(-1)!;
      assert.equal(plan.durationMs, report.durationMs);
      assert.notEqual(origin + report.durationMs - origin, report.durationMs);
      for (const ratio of [0, 0.125, 0.5, 0.75, 0.99, 1]) {
        const t = part.offsetMs + duration * ratio;
        assert.ok(Math.abs(samplePlayback(plan, t) - (part.fromPx + 100 * ratio)) < 1e-10);
      }
    }
  });
}

const origin = 2 ** 42;
const ramp = (startMs: number, durationMs: number, fromPx: number, toPx: number) => ({
  startMs, durationMs, fromPx, toPx, selected: 'linear',
  linear: { css: 'linear(0 0%, 1 100%)', status: 'approximation' },
});

test('extending a ramp preserves the fractional duration of a final drifting leg', () => {
  const parts = [
    ramp(origin, 2, 0, 8),
    ramp(origin + 2, 0.0625, 8, 66),
    ramp(origin + 2.0625, 0.149, 66, 125),
  ];
  const report = {
    startMs: origin, durationMs: 2.0625 + 0.149, fromPx: 0, toPx: 125, selected: 'segments',
    segments: { status: 'segmented', reasons: ['estimated-clock-linear'], parts },
  };
  const plan = playback(report as never);
  assert.ok(plan.parts[2]!.offsetMs > 2.0625);
  assert.equal(plan.parts[2]!.offsetMs + plan.parts[2]!.motion.duration * 1000, report.durationMs);
  for (const [t, y] of [[1, 4], [2, 8], [2.03125, 37], [2.0625, 66], [2.0625 + 0.0745, 95.5]])
    assert.ok(Math.abs(samplePlayback(plan, t) - y) < 1e-10);
  parts.at(-1)!.durationMs += 0.0001;
  assert.throws(() => playback(report as never), RangeError);
});

test('expanding calibrated steps keeps the original fractional end', () => {
  const durationMs = 0.741;
  const part = {
    startMs: origin, durationMs, fromPx: 0, toPx: 72, selected: 'steps',
    steps: { status: 'approximation', count: 3, css: 'steps(3, end)',
      sourceCutsMs: [origin + durationMs / 3, origin + durationMs * 2 / 3] },
  };
  const report = { startMs: origin, durationMs, fromPx: 0, toPx: 72, selected: 'segments',
    segments: { status: 'segmented', parts: [part] } };
  const plan = playback(report as never);
  assert.equal(plan.durationMs, durationMs);
  for (const [i, t] of part.steps.sourceCutsMs.entries()) {
    const offset = t - origin;
    assert.equal(samplePlayback(plan, offset - 0.0001), 24 * i);
    assert.equal(samplePlayback(plan, offset), 24 * (i + 1));
  }
  assert.equal(samplePlayback(plan, durationMs - 0.0001), 48);
  assert.equal(samplePlayback(plan, durationMs), 72);
});

test('expanding step cuts cannot erase a gap under a large clock origin', () => {
  const part = {
    startMs: origin, durationMs: 1, fromPx: 5, toPx: 95, selected: 'steps',
    steps: { status: 'approximation', count: 2, css: 'steps(2, end)',
      sourceCutsMs: [origin + 0.5] },
  };
  const report = {
    startMs: origin, durationMs: 1, fromPx: 5, toPx: 95, selected: 'segments',
    segments: { status: 'segmented', parts: [part] },
  };
  assert.equal(samplePlayback(playback(report as never), 0.5), 50);
  for (const delta of [-0.0001, 0.0001]) {
    part.durationMs = 1 + delta;
    assert.equal(origin + part.durationMs, origin + report.durationMs);
    assert.throws(() => playback(report as never), RangeError);
  }
});
