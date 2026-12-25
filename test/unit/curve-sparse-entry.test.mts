import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { Points, Validation } from '@matchakit/motion-fit';

type Measured = Extract<Validation, { status: 'stable' | 'unstable' }>;

function staircase({ count = 9, sign = 1, noise = 0, offset = 0, single = false, steep = false } = {}) {
  const cut = 500,
    end = 1200;
  const curve: Points = steep ? [0.39, 0.054, 0.78, 0.84] : [0.33, 0.117, 0.822, 0.979];
  const px = (ms: number) => {
    if (ms < cut) return sign * (-100 + (200 + offset) * sampleCubic(ms / cut, curve));
    const level = Math.floor(((ms - cut) / (end - cut)) * count);
    return sign * (100 - (260 * level) / count + noise * Math.sin(level * 1.7));
  };
  const times = Array.from({ length: 20 }, (_, i) => (cut * i) / 20);
  for (let i = 0; i < count; i++) {
    const phases = i ? [0.13, 0.49, 0.81] : single ? [0.94] : [0.72, 0.94];
    for (const phase of phases) times.push(cut + ((i + phase) * (end - cut)) / count);
  }
  times.push(end);
  const samples = times.map((ms) => ({ ms, px: Math.fround(px(ms)) }));
  const sourceClock = {
    delayMs: 0,
    durationMs: end,
    offsets: [0, cut / end, 1],
    progress: [0, cut / end, 1],
  };
  return { samples, sourceClock, px, cut, end };
}

test('a partial first plateau needs an independent continuous approach and a complete staircase', () => {
  for (const count of [5, 13])
    for (const sign of [1, -1])
      for (const steep of [true, false]) {
        const { samples, sourceClock, px, cut, end } = staircase({ count, sign, steep });
        const original = structuredClone(samples);
        const fit = fitMotion(samples, { sourceClock });
        assert.deepEqual(samples, original);
        const [estimate] = fit.sourceTiming!.estimates;
        assert.ok(estimate && Math.abs(estimate.ms - cut) < 1e-8);
        assert.ok(estimate.beforeMs < cut && estimate.afterMs > cut);
        assert.ok(Math.abs(estimate.fromLeftPx - estimate.fromRightPx) < 0.008);
        assert.equal(fit.sourceTiming!.validation.status, 'unstable');
        assert.ok(fit.sourceTiming!.validation.reasons.includes('estimated-source-position'));
        const plan = playback(JSON.parse(JSON.stringify(fit)));
        for (let ms = 0.317; ms < end; ms += 7.123)
          assert.ok(Math.abs(px(ms) - samplePlayback(plan, ms)) < 0.002);
      }
});

test('do not join incompatible motion, unequal steps or a solitary first observation', () => {
  for (const settings of [{ offset: 3 }, { noise: 3 }, { single: true }]) {
    const { samples, sourceClock } = staircase(settings);
    assert.equal(fitMotion(samples, { sourceClock }).sourceTiming!.estimates.length, 0);
  }
});

test('retained markers can partition a smooth recording too sparsely for a local fit', () => {
  const times = [100, 400, 1000, 1800],
    values = [175, -150, 90, -190];
  const curves: Points[] = [
    [0.42, 0, 0.58, 1],
    [1 / 3, 0, 2 / 3, 1],
    [0.25, 0.1, 0.25, 1],
  ];
  const clocks = new Set([
    ...times,
    ...times.slice(0, -1).map((t) => t + 1e-5),
    ...Array.from({ length: 91 }, (_, i) => (i * 2400) / 90),
  ]);
  const samples = [...clocks]
    .sort((a, b) => a - b)
    .map((ms) => {
      const i = times.findIndex((t) => t > ms) - 1;
      if (i < 0) return { ms, px: ms < times[0]! ? values[0]! : values.at(-1)! };
      const progress = sampleCubic((ms - times[i]!) / (times[i + 1]! - times[i]!), curves[i]!);
      return { ms, px: values[i]! + (values[i + 1]! - values[i]!) * progress };
    });
  const fit = fitMotion(samples, { keyframeTimesMs: times });
  assert.equal((fit.validation as Measured).sampleCount, samples.length - 2);
  assert.ok((fit.validation as Measured).maxErrorPx < 0.001);
  assert.equal(fit.validation.status, 'unstable');
});
