import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';
import type { Insufficient, MotionFit } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;
type Clip = MotionFit & { segments: Segmented };

function clip(origin: number, drift = 0): Clip {
  const times = [0, 80, 180, 180.00024, 300, 380].map((t) => origin + t);
  const values = [-12, 20 - drift, 20, -55, -55 + drift, 0];
  const parts = times.slice(1).map((end, i) => ({
    startMs: times[i]!, durationMs: end - times[i]!, fromPx: values[i], toPx: values[i + 1],
    ...(values[i] === values[i + 1]
      ? { selected: 'hold', hold: { css: 'linear' } }
      : { selected: 'linear', linear: { status: 'approximation', css: 'linear(0 0%, 1 100%)' } }),
  }));
  return { startMs: origin, durationMs: 380, fromPx: -12, toPx: 0, selected: 'segments',
    segments: { status: 'segmented', reasons: ['internal-hold'], parts } } as Clip;
}

test('an interior ramp preserves both exact joins and adjacent drift inside a longer tween', () => {
  for (const origin of [0, 1e6 + 0.125, 1e9]) {
    for (const drift of [0, 0.002, -3]) {
      const report = clip(origin, drift);
      const snapshot = structuredClone(report);
      const plan = playback(report);
      assert.deepEqual(report, snapshot);
      assert.ok(plan.parts[2]!.offsetMs < 180);
      assert.ok(plan.parts[3]!.offsetMs > report.segments.parts[3]!.startMs - origin);
      for (const part of report.segments.parts) {
        const start = part.startMs - origin;
        for (const f of [0, 0.1, 0.5, 0.9, 1]) {
          const t = start + f * part.durationMs;
          const px = part.fromPx + (part.toPx - part.fromPx) * ((t - start) / part.durationMs);
          assert.ok(Math.abs(samplePlayback(plan, t) - px) < 1e-7, String(t));
        }
      }
    }
  }
});

test('interior padding cannot conceal a gap, overlap, bad hold or missing fit', () => {
  for (const index of [1, 2, 3]) {
    for (const delta of [-1e-8, 1e-8]) {
      const report = clip(1e9);
      report.segments.parts[index]!.durationMs += delta;
      assert.throws(() => playback(report), RangeError);
    }
  }
  for (const [index, changes] of [[1, { fromPx: -4 }], [3, { toPx: -4 }],
    [2, { linear: { status: 'insufficient', css: 'linear(0 0%, 1 100%)' } }]] as const) {
    const report = clip(0);
    Object.assign(report.segments.parts[index]!, changes);
    assert.throws(() => playback(report), RangeError);
  }
});

test('the first and last steep edges of compound linear reversals keep every interior stop', () => {
  const part = (startMs: number, fromPx: number, toPx: number, css: string) => ({
    startMs, durationMs: 100, fromPx, toPx, selected: 'linear', linear: { css, status: 'approximation' },
  });
  const report = { startMs: 0, durationMs: 300, fromPx: 0, toPx: 80, selected: 'segments',
    segments: { status: 'segmented', reasons: ['directional-reversal'], parts: [
      part(0, 0, 40, 'linear(0 0%, 0.5 25%, 0.25 75%, 1 100%)'),
      part(100, 40, 0, 'linear(0 0%, 1.5 0.0002%, 1.25 50%, 0.25 99.9998%, 1 100%)'),
      part(200, 0, 80, 'linear(0 0%, 0.1 30%, 0.6 80%, 1 100%)'),
    ] } };
  const plan = playback(report as Clip);
  assert.ok(plan.parts[1]!.offsetMs < 100 && plan.parts[2]!.offsetMs > 200);
  for (const [ms, px] of [[0,0], [25,20], [75,10], [100,40], [100.0001,10], [100.0002,-20],
    [150,-10], [199.9998,30], [199.9999,15], [200,0], [230,8], [280,48], [300,80]])
    assert.ok(Math.abs(samplePlayback(plan, ms) - px) < 1e-7, String(ms));
});

test('two consecutive adjustments preserve the shared hold end on a fractional clock', () => {
  const times = [0, 85.70134068247394, 275.9503214579494, 275.9513222514357, 460];
  const values = [0, 12, 12, -8, -8];
  const parts = times.slice(1).map((end, i) => ({
    startMs: times[i]!, durationMs: end - times[i]!, fromPx: values[i], toPx: values[i + 1],
    ...(i % 2 ? { selected: 'hold', hold: { css: 'linear' } }
      : { selected: 'linear', linear: { status: 'approximation',
        css: i ? 'linear(0 0%, 1 100%)' : 'linear(0 0%, 0 99.999%, 1 100%)' } }),
  }));
  const plan = playback({ startMs: 0, durationMs: 460, fromPx: 0, toPx: -8, selected: 'segments',
    segments: { status: 'segmented', reasons: ['internal-hold'], parts } } as Clip);
  assert.ok(plan.parts[1]!.offsetMs > times[1]!);
  assert.ok(plan.parts[2]!.offsetMs < times[2]!);
  assert.ok(plan.parts[3]!.offsetMs > times[3]!);
  assert.ok(Math.abs(samplePlayback(plan, (times[2]! + times[3]!) / 2) - 2) < 1e-7);
});
