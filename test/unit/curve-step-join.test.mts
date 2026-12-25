import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { SourceClock } from '#motion-fit/types.js';

function stairs(count: number, sign: number, shift = 0) {
  const delayMs = 10, durationMs = 1200, offset = 0.23;
  const ms = delayMs + offset * durationMs;
  const seconds = (t: number) => (t / 1000 - delayMs / 1000) / (durationMs / 1000);
  const afterMs = delayMs + 0.001;
  const sourceClock: SourceClock = {
    delayMs, durationMs, offsets: [0, offset, 1], progress: [0, seconds(ms), 1],
    activation: { beforeMs: afterMs - 0.0000005, afterMs, progress: seconds(afterMs) },
  };
  const times = [0, 5, delayMs, delayMs + 0.00001, afterMs + 0.00001, 12];
  for (const [start, end, n] of [[delayMs, ms, count], [ms, delayMs + durationMs, 5]]) {
    for (let i = 1; i < n; i++) {
      const t = start + (end - start) * (i / n);
      times.push(t - 3, t - 0.002, t + 0.002, t + 3);
    }
    times.push(end - 4, end - 0.000016, end - 0.000008);
    if (end === ms) times.push(ms, ms + 0.000008, ms + 0.000016, ms + 4);
    else times.push(end);
  }
  const value = (t: number) => {
    if (t < afterMs) return 0;
    if (t <= ms) return sign * 20 * Math.floor((seconds(t) / offset) * count + 1);
    const next = Math.min(5, Math.floor(((seconds(t) - offset) / (1 - offset)) * 5 + 1));
    return sign * (20 * (count + 1) - 35 * next) + shift;
  };
  return { sourceClock, ms, value, samples: times.map((ms) => ({ ms, px: value(ms) })) };
}

test('a missing join can have a level distinct from both adjacent plateaus', () => {
  for (const n of [1, 4, 8]) for (const sign of [-1, 1]) {
    const { sourceClock, ms, value, samples } = stairs(n, sign);
    const rows = samples.filter((x) => x.ms !== ms);
    const fit = fitMotion(rows, { sourceClock, validate: false });
    const plan = playback(fit);
    assert.equal(samplePlayback(plan, ms), value(ms));
    for (const r of rows) assert.equal(samplePlayback(plan, r.ms), r.px);
    assert.ok(fit.sourceTiming!.unresolvedTimesMs.includes(ms));
  }
});

test('an activated staircase includes its first jump before flooring progress', () => {
  const { sourceClock, samples, value } = stairs(8, 1);
  const plan = playback(fitMotion(samples, { sourceClock, validate: false }));
  for (let i = 1; i < 8; i++) {
    const ms = 10 + 276 * (i / 8);
    const f = new Float64Array([ms]);
    const bits = new BigUint64Array(f.buffer);
    bits[0]--;
    for (const t of [f[0], ms]) assert.equal(samplePlayback(plan, t), value(t));
  }
});

test('a second start-inclusive train uses its measured entry displacement', () => {
  const { sourceClock, samples, value } = stairs(4, 1);
  const plan = playback(fitMotion(samples, { sourceClock, validate: false }));
  for (let i = 1; i < 5; i++) {
    const ms = 286 + 924 * (i / 5);
    const f = new Float64Array([ms]);
    const bits = new BigUint64Array(f.buffer);
    bits[0]--;
    for (const t of [f[0], ms]) assert.equal(samplePlayback(plan, t), value(t));
  }
});

test('conflicting heights or activation leave the missing level unresolved', () => {
  for (const mode of ['shift', 'absent', 'contradiction']) {
    const { sourceClock, samples, ms } = stairs(4, -1, mode === 'shift' ? 3 : 0);
    if (mode === 'absent') delete sourceClock.activation;
    if (mode === 'contradiction') sourceClock.activation!.progress += 1e-13;
    const retained = samples.filter((r) => r.ms !== ms);
    const fit = fitMotion(retained, { sourceClock, validate: false });
    assert.ok(fit.sourceTiming!.unresolvedTimesMs.includes(ms));
    assert.ok(!fit.sourceTiming!.progressCuts?.some((cut) => cut.estimatedJoinPx !== undefined));
  }
});

test('a contradictory hidden impulse is counted even with matching level estimates', () => {
  const { sourceClock, samples, ms, value } = stairs(4, 1);
  const rows = samples.filter((r) => r.ms !== ms);
  const fit = fitMotion(rows, {
    sourceClock,
    holdout: [{ ms: 2, px: 0 }, { ms, px: value(ms) + 12 }],
  });
  assert.equal(fit.holdout!.status, 'over-budget');
  assert.equal(fit.holdout!.comparison!.maxErrorPx, 12);
  const cut = fit.sourceTiming!.progressCuts!.find((cut) => cut.ms === ms)!;
  assert.equal(cut.estimatedJoinPx, value(ms));
  assert.ok(cut.estimatedJoinMs! <= ms && ms < cut.estimatedMs);
  assert.ok(fit.sourceTiming!.unresolvedTimesMs.includes(ms));
  assert.equal(fit.sourceTiming!.validation.status, 'unstable');
  assert.equal(samplePlayback(playback(JSON.parse(JSON.stringify(fit))), ms), value(ms));
});

test('a calibrated smooth movement does not require any step brackets', () => {
  const { sourceClock, samples } = stairs(4, -1);
  const rows = samples.map(({ ms }) => ({ ms, px: ms / 5 }));
  const fit = fitMotion(rows, { sourceClock });
  assert.ok(!fit.sourceTiming!.progressCuts);
});
