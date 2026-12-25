import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, Holdout, Comparison, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & { segments: Segmented; holdout: Holdout & { comparison: Comparison } };

function approach(sign: number, gap = 0.00002) {
  const times = [0, 9, 21, 38, 53, 67, 86, 95, 112, 128, 143, 154, 168, 181, 190,
    196, 213, 249.998, 250, 277, 319.998, 320, 356, 405.998, 406, 435, 460];
  const position = (ms: number) => 31 + sign * (ms <= 190
    ? (200 - gap) * sampleCubic(ms / 190, [0.37, 0.13, 0.88, 0.49])
    : ms < 250 ? 200 : ms < 320 ? 183 : ms < 406 ? 246 : 225);
  return { rows: times.map(ms => ({ ms, px: position(ms) })), position, keyframeTimesMs: [250, 320, 406] };
}

test('a small measured connector keeps the cubic approach and the exact staircase cuts', () => {
  for (const sign of [-1, 1]) {
    const { rows, position, keyframeTimesMs } = approach(sign);
    const fit = fitMotion(rows, { keyframeTimesMs }) as Fit;
    const plan = playback(JSON.parse(JSON.stringify(fit)));
    for (const ms of [17, 44, 139, 176, 186, 190, 196, 249.998, 250, 319.998, 320, 405.998, 406])
      assert.ok(Math.abs(samplePlayback(plan, ms) - position(ms)) < 0.001, String(ms));
    assert.equal(fit.sampleCount, rows.length);
    assert.equal(fit.validation.status, 'unstable');
    assert.equal(fit.acceptanceEligible, false);
    assert.ok(fit.validation.reasons.includes('uncertain-hold-edge'));
    assert.equal(fit.segments.entryBracket, undefined);
    assert.deepEqual(fit.segments.parts.slice(0, 3).map(p => [p.selected, p.startMs]),
      [['cubic', 0], ['linear', 190], ['steps', 196]]);
    assert.deepEqual(fit.segments.jumpBrackets!.map(b => b.estimatedMs), keyframeTimesMs);
    const changed = fitMotion(rows, { keyframeTimesMs, holdout: [{ ms: 176, px: -500 }, { ms: 192, px: 0 }] }) as Fit;
    assert.deepEqual(changed.segments, fit.segments);
    assert.equal(changed.holdout.status, 'over-budget');
  }
});

test('a conflicting approach or a distinct edge stays out of the near-level fit', () => {
  const { rows, keyframeTimesMs } = approach(1);
  for (const fit of [
    fitMotion(approach(1, 2).rows, { keyframeTimesMs }),
    fitMotion(rows.map(r => r.ms === 112 ? { ...r, px: r.px + 1 } : r), { keyframeTimesMs }),
    fitMotion({ samples: rows, pixelStep: 1 }, { keyframeTimesMs }),
    fitMotion(rows, { sourceKeyframeTimesMs: keyframeTimesMs }),
  ] as Fit[]) assert.ok(!fit.segments.reasons?.includes('uncertain-hold-edge'));
});

test('the reverse check preserves both measured connectors when both edges are near a level', () => {
  const { rows, keyframeTimesMs } = approach(1);
  const delayed = [
    { ms: 0, px: 30.99998 }, { ms: 18, px: 30.99998 }, { ms: 32, px: 30.99998 },
    ...rows.map(r => ({ ms: r.ms + 40, px: r.px })),
  ];
  const markers = keyframeTimesMs.map(t => t + 40);
  const projected = fitMotion(delayed, { keyframeTimesMs: markers }) as Fit;
  assert.ok(projected.segments.entryBracket && projected.segments.departureBracket);
  // Two jumps alone do not support the existing arrival projection.
  const shorter = delayed.filter(r => r.ms < 445);
  const fit = fitMotion(shorter, { keyframeTimesMs: markers.slice(0, 2) }) as Fit;
  assert.deepEqual(fit.segments.parts.slice(0, 5).map(p => [p.selected, p.startMs]),
    [['hold', 0], ['linear', 32], ['cubic', 40], ['linear', 230], ['steps', 236]]);
  assert.equal(fit.validation.status, 'unstable');
  const plan = playback(fit);
  for (const { ms, px } of shorter) assert.ok(Math.abs(samplePlayback(plan, ms) - px) < 0.000001);
});
