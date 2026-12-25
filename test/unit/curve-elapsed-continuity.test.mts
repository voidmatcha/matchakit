import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';
import type { Insufficient, MotionFit, Part } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;
type Clip = MotionFit & { segments: Segmented };

function clip(origin: number): Clip {
  const parts = [0, 1].map((i) => ({
    startMs: origin + 20 * i, durationMs: 20, fromPx: 40 * i, toPx: 40 * (i + 1),
    selected: 'linear', linear: { css: 'linear' },
  }));
  return { startMs: origin, durationMs: 40, fromPx: 0, toPx: 80, selected: 'segments',
    segments: { status: 'segmented', parts } } as Clip;
}

for (const origin of [1e9, 2 ** 48]) {
  test('elapsed continuity is independent of absolute origin ' + origin, () => {
    const delta = origin * Number.EPSILON * 8;
    const plan = playback(clip(origin));
    assert.deepEqual(plan.parts.map((p) => p.offsetMs), [0, 20]);
    for (const t of [0, 20 - delta, 20, 20 + delta, 40])
      assert.ok(Math.abs(samplePlayback(plan, t) - 2 * t) <= 1e-12);
    for (const [index, field, sign] of [
      [0, 'startMs', 1], [0, 'durationMs', -1], [0, 'durationMs', 1],
      [1, 'startMs', 1], [1, 'startMs', -1], [1, 'durationMs', 1], [1, 'durationMs', -1],
    ] as const) {
      const bad = clip(origin);
      bad.segments.parts[index]![field] += sign * delta;
      assert.throws(() => playback(bad), RangeError, [index, field, sign].join(' '));
    }
  });
}

test('adjacent elapsed cuts tolerate arithmetic roundoff without moving the next offset', () => {
  const report = clip(0);
  const [a,b] = report.segments.parts as [Part, Part];
  a.durationMs = 0.1 + 0.2;
  b.startMs = 0.3;
  b.durationMs = 40 - b.startMs;
  const plan = playback(report);
  assert.equal(plan.parts[1]!.offsetMs, b.startMs);
  assert.equal(samplePlayback(plan, b.startMs), 40);
  a.startMs = Number.EPSILON;
  assert.throws(() => playback(report), RangeError);
});

test('an estimated ramp cannot consume an elapsed gap hidden by its large origin', () => {
  const origin = 1e9;
  const parts = [
    { startMs: origin, durationMs: 80, fromPx: 0, toPx: 0, selected: 'hold', hold: { css: 'linear' } },
    { startMs: origin + 80, durationMs: 0.125, fromPx: 0, toPx: 12, selected: 'linear',
      linear: { status: 'approximation', css: 'linear(0 0%, 1 100%)' } },
    { startMs: origin + 80.125, durationMs: 120, fromPx: 12, toPx: 12, selected: 'hold', hold: { css: 'linear' } },
  ];
  const report = { startMs: origin, durationMs: 200.125, fromPx: 0, toPx: 12, selected: 'segments',
    segments: { status: 'segmented', reasons: ['estimated-clock-linear'], parts } };
  assert.ok(Math.abs(samplePlayback(playback(report as Clip), 80.0625) - 6) < 1e-8);
  for (const i of [0, 1, 2]) {
    for (const delta of [-1e-8, 1e-8]) {
      const invalid = structuredClone(report);
      invalid.segments.parts[i]!.durationMs += delta;
      assert.throws(() => playback(invalid as Clip), RangeError);
    }
  }
});

test('moving CSS joins must not conceal two cuts at the same elapsed time', () => {
  const origin = 2 ** -44;
  const a = 512 + 2 * 2 ** -43;
  const b = 512 + 3 * 2 ** -43;
  assert.ok(b > a);
  assert.equal(a - origin, b - origin);
  const parts = [
    { startMs: origin, durationMs: a - origin, fromPx: 0, toPx: 0, selected: 'hold', hold: { css: 'linear' } },
    { startMs: a, durationMs: b - a, fromPx: 0, toPx: 30, selected: 'linear',
      linear: { status: 'approximation', css: 'linear(0 0%, 1 100%)' } },
    { startMs: b, durationMs: 700 - b, fromPx: 30, toPx: 30, selected: 'hold', hold: { css: 'linear' } },
  ];
  for (const reason of ['internal-hold', 'estimated-clock-linear']) {
    assert.throws(() => playback({ startMs: origin, durationMs: 700 - origin, fromPx: 0, toPx: 30,
      selected: 'segments', segments: { status: 'segmented', reasons: [reason], parts } } as never), RangeError);
  }
});
