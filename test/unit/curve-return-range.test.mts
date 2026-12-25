import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Insufficient, MotionFit, Sample } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;

function readings(delta: number): Sample[] {
  return Array.from({ length: 49 }, (_, i) => ({
    ms: i * 10,
    px: i < 12 || i > 36 ? 0 : i > 12 && i < 24 ? 1.4 + delta : i <= 24 ? 1.4 : -1.1,
  }));
}

test('a returning internal range preserves the observed excursion without claiming stability', () => {
  for (const delta of [0.0000004, -0.0000005]) {
    const rows = readings(delta);
    const fit = fitMotion(rows);
    assert.equal(fit.selected, 'segments');
    assert.ok((fit.segments as Segmented).reasons.includes('internal-return'));
    const plan = playback(fit);
    assert.equal(samplePlayback(plan, 120), rows[12]!.px);
    assert.equal(samplePlayback(plan, 130), rows[13]!.px);
    assert.equal(samplePlayback(plan, 240), rows[24]!.px);
    assert.equal(fit.validation.status, 'unstable');
    assert.ok(fit.validation.reasons.includes('internal-return'));
    assert.equal(fit.acceptanceEligible, false);
    const altered = fitMotion(rows, { holdout: [{ ms: 132, px: 15 }, { ms: 145, px: 1.4 }] });
    assert.deepEqual(altered.segments, fit.segments);
    assert.equal(altered.holdout!.status, 'over-budget');
  }
});

test('constant internal runs stay holds and missing observations still invalidate the trace', () => {
  const rows = readings(0);
  const fit = fitMotion(rows);
  assert.ok((fit.segments as Segmented).parts.some((p) => p.selected === 'hold'));
  assert.ok(!(fit.segments as Segmented).reasons.includes('internal-return'));
  rows[13]!.gapBefore = true;
  assert.throws(() => fitMotion(rows));
});

test('preserve a small measured edge beside a repeated internal level', () => {
  for (const delta of [-1e-11, 1e-11]) {
    const rows = Array.from({ length: 61 }, (_, i) => ({
      ms: 10 * i, px: i < 12 || i > 48 ? 0 : i < 24 ? 5 : i === 24 ? delta : i <= 36 ? 0 : -4,
    }));
    for (const samples of [rows, rows.map((r, i) => ({ ms: r.ms, px: rows.at(-i - 1)!.px }))]) {
      const fit = fitMotion(samples);
      assert.equal(fit.selected, 'segments');
      assert.equal(fit.validation.status, 'unstable');
      assert.ok(fit.validation.reasons.includes('uncertain-hold-edge'));
      const plan = playback(fit);
      for (const r of samples) assert.ok(Math.abs(samplePlayback(plan, r.ms) - r.px) < 1e-13);
    }
  }
});
