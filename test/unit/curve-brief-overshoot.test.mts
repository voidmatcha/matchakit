import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';

function clip(values: number[]) {
  const times = [0, 120, 120.002, 120.005, 300];
  const parts = times.slice(1).map((t, i) => {
    const startMs = times[i], fromPx = values[i], toPx = values[i + 1];
    const hold = fromPx === toPx;
    return {
      startMs, durationMs: t - startMs, fromPx, toPx,
      ...(hold ? { selected: 'hold', hold: { css: 'linear' } } :
        { selected: 'linear', linear: { status: 'approximation', css: 'linear(0 0%, 1 100%)' } }),
    };
  });
  return { startMs: 0, durationMs: 300, fromPx: values[0], toPx: values.at(-1), selected: 'segments',
    segments: { status: 'segmented', parts, reasons: ['estimated-clock-linear'] } };
}
test('a submillisecond overshoot uses an interior stop for the peak', () => {
  for (const sign of [-1, 1]) {
    const report = clip([10, 10, 90, 36, 36].map((p) => p * sign));
    const plan = playback(report as never);
    assert.equal(plan.parts.length, 3);
    assert.ok(plan.parts[1].offsetMs < 120);
    assert.ok(plan.parts[2].offsetMs > 120.005);
    for (const [t, y] of [[119, 10], [120.001, 50], [120.002, 90], [120.0035, 63], [121, 36]])
      assert.ok(Math.abs(samplePlayback(plan, t) - sign * y) < 1e-6);
  }
});

test('a returning pulse retains its measured extremum', () => {
  const plan = playback(clip([10, 10, -75, 10, 10]) as never);
  assert.equal(samplePlayback(plan, 120), 10);
  assert.ok(Math.abs(samplePlayback(plan, 120.002) + 75) < 1e-6);
  assert.equal(samplePlayback(plan, 121), 10);
});
