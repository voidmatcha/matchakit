import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Part, Sample, SegmentedMotion } from '@matchakit/motion-fit';
type Segmented = SegmentedMotion;
type Linear = Extract<Part, { selected: 'linear' }>;

const expectedTimesMs = Array.from({ length: 25 }, (_, i) => i * 40);
const run = (px: (ms: number) => number, maxSamples = 800) => fitSeekableMotion({
  expectedTimesMs, maxSamples, refineRamps: true,
  measure: (ms) => ({ ms, px: px(ms), readbackMs: ms, resolutionMs: null }),
});

for (const velocity of [-0.14, 0.23]) {
  test('recover a brief return on a straight track at velocity ' + velocity, async () => {
    const line = (ms: number) => 17 + velocity * ms;
    const px = (ms: number) => line(ms) + 60 * Math.max(0, 1 - Math.abs(ms - 454.3) / 5.8);
    const result = await run(px);
    assert.ok(result.training.some((r) => r.px - line(r.ms) > 59.5));
    const plan = playback(result.fit);
    for (let t = 0.035; t < 960; t += 0.113)
      assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
    assert.equal(result.status, 'within-budget');
    assert.equal(result.acquisition.status, 'unknown');
    assert.equal(result.acceptanceEligible, false);
    assert.equal(result.training.length - 1, result.fit.holdout.coveredIntervals);
    assert.ok(result.requestsMs.length <= 800);
    assert.equal(new Set(result.requestsMs).size, result.requestsMs.length);
    const checks = new Set(result.schedule.holdout);
    const changed = await run((t: number) => px(t) + (checks.has(t) ? 10 : 0));
    assert.deepEqual(changed.requestsMs, result.requestsMs);
    assert.deepEqual(changed.training, result.training);
    assert.deepEqual(changed.fit.segments, result.fit.segments);
    assert.equal(changed.status, 'over-budget');
  });
}

for (const width of [0.032, 0.23, 0.51]) {
  test('localize both edges of a short isolated ramp lasting ' + width + ' ms', async () => {
    const start = 379.41;
    const px = (ms: number) => 78 - 131 * Math.min(1, Math.max(0, (ms - start) / width));
    const result = await run(px);
    const plan = playback(result.fit);
    for (let i = -10; i <= 110; i++) {
      const t = start + width * (i / 100);
      assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
    }
    assert.equal(result.status, 'within-budget');
    assert.ok(result.requestsMs.length <= 800);
    assert.equal(result.training.length - 1, result.fit.holdout.coveredIntervals);
    assert.ok(result.reserved.timesMs.every((t) => result.schedule.holdout.includes(t)));
    const checks = new Set(result.schedule.holdout);
    const changed = await run((t: number) => px(t) + (checks.has(t) ? 1 : 0));
    assert.deepEqual(changed.requestsMs, result.requestsMs);
    assert.deepEqual(changed.training, result.training);
    assert.deepEqual(changed.fit.segments, result.fit.segments);
    assert.equal(changed.status, 'over-budget');
  });
}

for (const start of [57.24, 903.41]) {
  for (const drift of [0, 0.002]) {
    test('seek short motion next to a two-sample rest at ' + start + ' with drift ' + drift, async () => {
      const px = (ms: number) => 15 + drift * ms + 82 * Math.min(1, Math.max(0, (ms - start) / 0.05));
      const z = await run(px);
      const plan = playback(z.fit);
      for (let i = -2; i <= 102; i++) {
        const t = start + 0.0005 * i;
        assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5, 'at ' + t);
      }
      assert.ok(z.requestsMs.length <= 800);
      assert.equal(z.training.length - 1, z.fit.holdout.coveredIntervals);
    });
  }
}

test('follow both corners of a narrow ramp on drifting rests', async () => {
  const start = 379.41;
  const px = (ms: number) => 78 + 0.002 * ms - 131 * Math.min(1, Math.max(0, (ms - start) / 0.041));
  const z = await run(px);
  const plan = playback(z.fit);
  for (let i = -2; i <= 102; i++) {
    const t = start + 0.00041 * i;
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5, 'at ' + t);
  }
});

test('padding a short tween preserves its joins and rejects malformed parts', async () => {
  const start = 379.41;
  const px = (ms: number) => 10 - 0.003 * ms + 105 * Math.min(1, Math.max(0, (ms - start) / 0.032));
  const { fit } = await run(px);
  const original = structuredClone(fit);
  const plan = playback(fit);
  assert.deepEqual(fit, original);
  const middle = (fit.segments as Segmented).parts[1];
  assert.ok(plan.parts[1].offsetMs < middle.startMs);
  for (const ms of [0, start - 0.01, start, start + 0.016, start + 0.032, start + 0.042, 960])
    assert.ok(Math.abs(samplePlayback(plan, ms) - px(ms)) <= 0.5);
  for (const change of [
    (part: Linear) => { part.startMs += 0.001; },
    (part: Linear) => { part.fromPx += 1; },
    (part: Linear) => { part.linear.status = 'insufficient' as never; },
    (part: Linear) => { part.durationMs = NaN; },
  ]) {
    const broken = structuredClone(fit);
    change((broken.segments as Segmented).parts[1] as Linear);
    assert.throws(() => playback(broken), /Invalid playback/);
  }
});
