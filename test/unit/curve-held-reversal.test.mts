import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { SegmentedMotion } from '#motion-fit/types.js';

type Segmented = SegmentedMotion;

function reversal({ sign = 1, leave = 492, end = 735, turn = 455, drift = 0, curved = false } = {}) {
  function position(ms: number) {
    if (ms < 85) return 0;
    if (ms < turn) return 210 * sampleCubic((ms - 85) / (turn - 85), [0.22, 0.27, 0.69, 0.87]);
    if (ms < leave) return 210 + (ms === 470 ? drift : 0);
    if (ms >= end) return ms < 903 ? 82 : 5;
    const x = (ms - leave) / (end - leave);
    return 210 - 128 * (curved ? sampleCubic(x, [0.25, 0.07, 0.66, 0.72]) : x);
  }
  const read = (ms: number) => ({ ms, px: sign * position(ms) });
  return { read, samples: Array.from({ length: 101 }, (_, i) => read(i * 10)) };
}

test('recover a reversal in both directions and leave the later jump unresolved', () => {
  for (const sign of [1, -1]) {
    const { samples, read } = reversal({ sign });
    const holdout = [85, 455, 492, 735].map(read);
    const fit = fitMotion(samples, { holdout });
    assert.equal(fit.selected, 'segments');
    const { parts, ranges, entryBrackets, departureBrackets } = fit.segments as Segmented;
    assert.deepEqual(parts.map((p) => p.selected), ['hold', 'cubic', 'hold', 'linear', 'hold', 'linear']);
    assert.deepEqual(ranges.slice(0, 5).flatMap(({ startIndex, endIndex }) =>
      samples.slice(startIndex, endIndex + 1)), samples.slice(0, 91));
    assert.equal(parts.at(-1)!.startMs, 900);
    const plan = playback(fit);
    for (const [i, { ms, px }] of holdout.entries()) {
      const bracket = (i % 2 ? entryBrackets! : departureBrackets!)[Math.floor(i / 2)];
      assert.ok(Math.abs(samplePlayback(plan, ms) - px) < 1e-4);
      for (const t of [bracket.estimatedMs, bracket.reducedMs]) {
        assert.ok(bracket.before.ms < t && t < bracket.after.ms);
        assert.ok(Math.abs(t - ms) < 1e-4);
      }
    }
    assert.ok(fit.holdout!.comparison!.maxErrorPx < 1e-4);
    assert.ok(fit.validation.reasons.includes('uncertain-hold-edge'));
    assert.notEqual(fit.validation.status, 'stable');
    const checked = fitMotion(samples, { holdout: [...holdout, read(903)] });
    assert.deepEqual(checked.segments, fit.segments);
    assert.equal(checked.holdout!.status, 'over-budget');
    assert.ok(checked.holdout!.comparison!.maxErrorPx > 50);
  }
});

test('a straight return needs four moving readings after either edge omission', () => {
  const fit = (args: Parameters<typeof reversal>[0]) => fitMotion(reversal({ leave: 499, ...args }).samples, { validate: false });
  const five = fit({ end: 541 }).segments as Segmented;
  assert.equal(five.entryBrackets!.length, 2);
  assert.ok(Math.abs(five.entryBrackets![1].estimatedMs - 541) < 1e-4);
  assert.equal((fit({ end: 531 }).segments as Segmented).entryBrackets, undefined);
  assert.equal((fit({ end: 541, curved: true }).segments as Segmented).entryBrackets, undefined);
});

test('avoid unsupported projections on a sharp turn, a drifting peak or quantized pixels', () => {
  for (const config of [{ turn: 460, leave: 460 }, { drift: 1e-8 }]) {
    const { samples } = reversal(config);
    assert.equal((fitMotion(samples, { validate: false }).segments as Segmented).entryBrackets, undefined);
  }
  const { samples } = reversal();
  assert.equal((fitMotion({ samples, pixelStep: 1 }, { validate: false }).segments as Segmented).entryBrackets, undefined);
});
