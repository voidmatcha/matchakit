import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitMotion,
  fitSeekableMotion,
  playback,
  probeKeyframeClock,
  samplePlayback,
} from '@matchakit/motion-fit';

const item = (duration: number, delay = 0) => ({
  timing: { duration, delay, direction: 'normal', easing: 'linear', iterations: 1, iterationStart: 0 },
  keyframes: [{ computedOffset: 0 }, { computedOffset: 1 }],
});
function track(end: number, cut: number, sign = 1) {
  return [0, 0.1, 0.2, 0.3, 0.4, 0.6, 0.7, 0.8, 0.9, 0.98, 0.99, 1]
    .map((t) => t * end)
    .concat(end - 0.005, end - 0.003)
    .sort((a, b) => a - b)
    .map((ms) => ({ ms, px: sign * (ms >= cut ? 60 : -30) }));
}

test('a terminal step changes at the first independently completed progress reading', async () => {
  for (const duration of [5.5, 1000, 8351.125]) {
    for (const lead of [0.00037, 0.00163]) {
      const cut = duration - lead;
      let reads = 0;
      const sourceClock = await probeKeyframeClock(item(duration), (ms) => {
        reads++;
        return ms >= cut ? 1 : ms / duration;
      });
      assert.ok(reads <= 55);
      for (const sign of [-1, 1]) {
        const rows = track(duration, cut, sign);
        const fit = fitMotion(rows, { sourceClock });
        const plan = playback(JSON.parse(JSON.stringify(fit)));
        assert.equal(samplePlayback(plan, cut), 60 * sign);
        assert.equal(sourceClock.completion!.afterMs, cut);
        assert.equal(samplePlayback(plan, sourceClock.completion!.beforeMs), -30 * sign);
        for (const r of rows) assert.equal(samplePlayback(plan, r.ms), r.px);
      }
    }
  }
});

test('a compact staircase keeps each interior cut when progress reaches one early', async () => {
  for (const duration of [5.5, 355.11, 900, 7112.125]) {
    const cut = duration - 0.00072;
    const sourceClock = await probeKeyframeClock(item(duration), (ms) => ms >= cut ? 1 : ms / duration);
    for (const count of [3, 7, 15]) {
      const points = Array.from({ length: count * 8 }, (_, i) => (i + 0.25) / (count * 8));
      const rows = [0, ...points, 1 - 0.005 / duration, 1 - 0.003 / duration, 1].map((x) => ({
        ms: duration * x, px: 11 * Math.floor(count * x),
      }));
      const { completion, ...without } = sourceClock;
      const before = playback(fitMotion(rows, { sourceClock: without }));
      const plan = playback(fitMotion(rows, { sourceClock }));
      assert.equal(samplePlayback(plan, cut), 11 * count);
      assert.equal(samplePlayback(plan, completion!.beforeMs), 11 * (count - 1));
      for (let j = 1; j < count; j++)
        for (const delta of [-1e-7, 0, 1e-7]) {
          const ms = duration * (j / count) + delta;
          assert.equal(samplePlayback(plan, ms), samplePlayback(before, ms));
        }
    }
  }
});

test('an absent or contradicted completion cannot move a terminal step', async () => {
  const duration = 1000, cut = 999.9994;
  const normal = await probeKeyframeClock(item(duration), (ms) => ms / duration);
  assert.equal(normal.completion, undefined);
  const late = await probeKeyframeClock(item(5.5, 121.315), (ms) => (ms - 121.315) / 5.5);
  assert.equal(late.completion, undefined);
  const rows = track(duration, cut);
  const clock = await probeKeyframeClock(item(duration), (ms) => ms >= cut ? 1 : ms / duration);
  const conflicting = [...rows.slice(0, -1), { ms: 999.9997, px: -30 }, rows.at(-1)];
  for (const [samples, sourceClock] of [[rows, normal], [conflicting, clock]] as const) {
    const fit = fitMotion(samples, { sourceClock });
    assert.equal(fit.sourceCompletionMs, undefined);
    assert.equal(samplePlayback(playback(fit), cut), -30);
  }
  const holdout = [{ ms: 999.998, px: -30 }, { ms: 999.9997, px: -30 }];
  const fit = fitMotion(rows, { sourceClock: clock, holdout });
  assert.equal(fit.sourceCompletionMs, cut);
  assert.equal(fit.holdout!.comparison!.maxErrorPx, 90);
  assert.equal(fit.holdout!.status, 'over-budget');
});

test('serialized completion needs adjacent times and linear pre-completion progress', async () => {
  const cut = 999.9994;
  const sourceClock = await probeKeyframeClock(item(1000), (ms) => ms >= cut ? 1 : ms / 1000);
  const rows = track(1000, cut);
  for (const change of [
    { beforeMs: 999.997 }, { afterMs: 1000 }, { progress: 1 }, { progress: 0.997 },
    { beforeMs: NaN }, { px: 60 },
  ]) {
    const completion = { ...sourceClock.completion!, ...change };
    assert.throws(() => fitMotion(rows, { sourceClock: { ...sourceClock, completion } }));
  }
  const fit = fitMotion(rows, { sourceClock });
  for (const sourceCompletionMs of [-1, 900, 1000, NaN])
    assert.throws(() => playback({ ...fit, sourceCompletionMs }));
});

test('spare position checks catch a disagreement with the isolated completion clock', async () => {
  const cut = 999.9994;
  const sourceClock = await probeKeyframeClock(item(1000), (ms) => ms >= cut ? 1 : ms / 1000);
  const expectedTimesMs = Array.from({ length: 21 }, (_, i) => 50 * i);
  const run = (delta: (ms: number) => number) => fitSeekableMotion({
    expectedTimesMs,
    sourceClock,
    maxSamples: 180,
    measure: (ms) => ({ ms, px: (ms < cut ? 5 : -15) + delta(ms) }),
  });
  const clean = await run(() => 0);
  assert.equal(clean.status, 'within-budget');
  for (const side of ['beforeMs', 'afterMs'] as const) {
    const t = sourceClock.completion![side];
    const result = await run((ms) => ms === t ? 12 : 0);
    assert.equal(result.status, 'over-budget');
    assert.equal(result.fit.holdout!.comparison!.maxErrorPx, 12);
    assert.deepEqual(result.training, clean.training);
    assert.deepEqual(result.reserved, clean.reserved);
    assert.deepEqual(result.fit.sourceTiming, clean.fit.sourceTiming);
    assert.equal(result.requestsMs.length, new Set(result.requestsMs).size);
    assert.ok(result.requestsMs.length <= 180);
  }
});
