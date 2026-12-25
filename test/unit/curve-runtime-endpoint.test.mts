import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion } from '@matchakit/motion-fit';
import type { SourceClock } from '#motion-fit/types.js';

const runtime = (ms: number) => (ms / 1000) * 1000;
const clock = (delayMs: number, end: number): SourceClock => ({
  delayMs, durationMs: end - delayMs, offsets: [0, 0.5, 1], progress: [0, 0.5, 1],
});

test('independent clock replays the exact requested endpoints after a seconds conversion', async () => {
  for (const [start, end, delay] of [[0, 500.001, 7], [0, 1001, 50], [1001, 2100, runtime(1001)]]) {
    const sourceClock = clock(delay, runtime(end));
    const raw = sourceClock.offsets.map((x) => delay + sourceClock.durationMs * x);
    const expectedTimesMs = Array.from({ length: 21 }, (_, i) => start + (end - start) * (i / 20));
    const requests: number[] = [];
    const z = await fitSeekableMotion({
      expectedTimesMs, sourceClock, maxSamples: 99,
      measure(ms) {
        requests.push(ms);
        return { ms, px: Math.max(0, ms - delay) / 10, readbackMs: runtime(ms), resolutionMs: null };
      },
    });
    assert.deepEqual(z.requestsMs, requests);
    assert.equal(z.acquisition.status, 'unknown');
    assert.deepEqual(z.sourceKeyframeTimesMs, raw);
    assert.deepEqual(z.keyframeTimesMs, [start || delay, raw[1], end]);
    assert.equal(z.training[0].ms, start);
    assert.equal(z.training.at(-1)!.ms, end);
    assert.deepEqual(z.fit.sourceTiming!.clock, sourceClock);
    assert.deepEqual(z.fit.sourceTiming!.missingTimesMs, []);
    assert.deepEqual(fitMotion(z.training, { sourceClock, schedule: z.schedule, holdout: z.holdout }), z.fit);
    for (const ms of [start, end]) {
      if (ms !== runtime(ms)) assert.ok(!requests.includes(runtime(ms)));
      assert.equal(z.acquisition.readings.find((r) => r.ms === ms)!.readbackMs, runtime(ms));
    }
  }
});

test('nearby markers and positions are not runtime endpoint aliases', async () => {
  const end = 500.001;
  const expectedTimesMs = [0, 200, end];
  const options = { expectedTimesMs, maxSamples: 31, sourceClock: clock(7, runtime(end)) };
  let calls = 0;
  await assert.rejects(fitSeekableMotion({
    ...options, sourceClock: clock(7, end + 1e-9), measure: (() => calls++) as never,
  }), /inside/);
  assert.equal(calls, 0);
  await assert.rejects(fitSeekableMotion({
    ...options, measure: (ms) => ({ ms: ms === end ? runtime(ms) : ms, px: ms }),
  }), /mismatched clock/);
  const samples = expectedTimesMs.map((ms) => ({ ms, px: ms }));
  assert.throws(() => fitMotion(samples, { sourceClock: clock(7, end + 1e-9) }), /in-range/);
});
