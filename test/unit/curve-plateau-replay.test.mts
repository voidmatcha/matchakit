import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';
import type { Insufficient, MotionFit } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;
type Clip = MotionFit & { segments: Segmented };

function report(origin: number): Clip {
  const times = [0, 80, 80.042, 125, 125.135, 180].map((t) => origin + t);
  const levels = [1, 1, 83, 83, -19, -19];
  const parts = times.slice(1).map((end, i) => ({
    startMs: times[i]!, durationMs: end - times[i]!, fromPx: levels[i], toPx: levels[i + 1],
    ...(i % 2 ? { selected: 'linear', linear: { status: 'approximation', css: 'linear(0 0%, 1 100%)' } }
      : { selected: 'hold', hold: { css: 'linear' } }),
  }));
  return { startMs: origin, durationMs: 180, fromPx: 1, toPx: -19, selected: 'segments',
    segments: { status: 'segmented', reasons: ['estimated-clock-linear'], parts } } as Clip;
}

test('separated short linear ramps keep each edge inside its active CSS tween', () => {
  for (const origin of [0, 1e6 + 0.125, 1e9]) {
    const input = report(origin);
    const before = structuredClone(input);
    const plan = playback(input);
    assert.deepEqual(input, before);
    for (const index of [1, 3]) {
      const p = input.segments.parts[index]!;
      const start = p.startMs - origin;
      assert.ok(plan.parts[index]!.offsetMs < start);
      assert.ok(plan.parts[index + 1]!.offsetMs > start + p.durationMs);
      for (const f of [0, 0.001, 0.01, 0.5, 0.99, 0.999, 1]) {
        const value = samplePlayback(plan, start + p.durationMs * f);
        assert.ok(Math.abs(value - (p.fromPx + f * (p.toPx - p.fromPx))) < 1e-7);
      }
    }
  }
});

test('moving a ramp into the hold cannot conceal invalid observations or a gap', () => {
  for (const change of [{ startMs: 80.043 }, { durationMs: 45 }, { toPx: 82 },
    { hold: { css: 'linear', status: 'insufficient' } }]) {
    const input = report(0);
    Object.assign(input.segments.parts[2]!, change);
    assert.throws(() => playback(input), RangeError);
  }
});
