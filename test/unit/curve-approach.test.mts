import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { SegmentedMotion } from '@matchakit/motion-fit';
type Segmented = SegmentedMotion;

const expectedTimesMs = Array.from({ length: 36 }, (_, i) => i * 30);
const approach = (ms: number) => Math.min(Math.max(ms - 21.3, 0), 602) * 0.4;
const jumps = [711.42, 804.86, 892.09, 980.71];
const position = (ms: number) => approach(ms) + 20 * jumps.filter((t) => ms >= t).length;

test('resolve a delayed approach without losing observations around later jumps', async () => {
  for (const sign of [-1, 1]) {
    const measure = (ms: number) => ({ ms, px: sign * position(ms) });
    // Compare the ramp scan with the same jump policy in both arms.
    const options = { expectedTimesMs, measure, maxSamples: 800, refineJumpTimes: false };
    const original = await fitSeekableMotion(options);
    const result = await fitSeekableMotion({ ...options, refineRamps: true });
    const plan = playback(result.fit);
    let peak = 0;
    for (let ms = 0.2; ms < 700; ms += 0.37)
      peak = Math.max(peak, Math.abs(samplePlayback(plan, ms) - measure(ms).px));
    assert.ok(peak <= 0.5, String(peak));
    assert.deepEqual(result.requestsMs.slice(0, original.requestsMs.length), original.requestsMs);
    assert.deepEqual(result.reserved.timesMs, original.reserved.timesMs);
    assert.deepEqual((result.fit.segments as Segmented).jumpBrackets, (original.fit.segments as Segmented).jumpBrackets);
    assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
    assert.equal(result.fit.validation.status, 'unstable');
    for (const h of original.holdout) assert.ok(result.schedule.holdout.includes(h.ms));
    for (const [i, ms] of original.schedule.fit.entries())
      assert.equal(result.schedule.fit.indexOf(ms) % 3, i % 3);
  }
});

test('default jump refinement checks a rest hidden inside the first seed interval', async () => {
  for (const sign of [-1, 1]) {
    const measure = (ms: number) => ({ ms, px: sign * position(ms) });
    const options = { expectedTimesMs, measure, maxSamples: 800 };
    const ordinary = await fitSeekableMotion({ ...options, refineJumpTimes: false });
    const result = await fitSeekableMotion(options);
    const plan = playback(result.fit);
    for (let ms = 0.22; ms < 700; ms += 0.41)
      assert.ok(Math.abs(samplePlayback(plan, ms) - measure(ms).px) <= 0.5, String(ms));
    assert.ok((result.fit.segments as Segmented).departureBracket);
    assert.ok((result.fit.segments as Segmented).entryBracket);
    assert.deepEqual(result.requestsMs.slice(0, ordinary.requestsMs.length), ordinary.requestsMs);
    assert.ok(result.requestsMs.length <= ordinary.requestsMs.length * 1.2);
    assert.equal(result.fit.validation.status, 'unstable');
    assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
  }
});

test('the hidden departure uses training only and survives scheduled replay', async () => {
  const run = (change?: Set<number>) => fitSeekableMotion({
    expectedTimesMs,
    maxSamples: 800,
    measure: (ms) => ({ ms, px: position(ms) + (change?.has(ms) ? 30 : 0) }),
  });
  const result = await run();
  const { schedule, training, holdout } = result;
  const altered = await run(new Set(schedule.holdout));
  assert.deepEqual(altered.requestsMs, result.requestsMs);
  assert.deepEqual(altered.training, training);
  assert.deepEqual(altered.fit.segments, result.fit.segments);
  assert.deepEqual(altered.fit.validation, result.fit.validation);
  assert.deepEqual(fitMotion(training, { holdout, schedule }), result.fit);
  assert.equal(result.acceptanceEligible, false);
  const probes = training.filter((r) => r.ms > 0 && r.ms < expectedTimesMs[1]);
  assert.equal(probes.length, 3);
  for (const r of probes) assert.ok(schedule.fineTimesMs!.includes(r.ms));
  const conflicting = await run(new Set([probes[0].ms]));
  assert.deepEqual(conflicting.training.find((r) => r.ms === probes[0].ms), { ms: probes[0].ms, px: 30 });
  assert.equal((conflicting.fit.segments as Segmented).departureBracket, undefined);
  assert.notEqual(conflicting.fit.validation.status, 'stable');
});
