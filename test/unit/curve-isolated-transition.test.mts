import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Holdout, Sample, SeekableResult } from '@matchakit/motion-fit';

type OverBudget = Extract<Holdout, { status: 'over-budget' }>;

const times = Array.from({ length: 41 }, (_, i) => 24 * i);
const run = (position: (ms: number) => number, refineRamps: boolean, maxSamples = 500) => fitSeekableMotion({
  expectedTimesMs: times, maxSamples, refineRamps,
  measure: (ms) => ({ ms, px: position(ms), readbackMs: ms, resolutionMs: null }),
});

function retained(old: SeekableResult, z: SeekableResult) {
  assert.deepEqual(z.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  assert.deepEqual(z.reserved.timesMs, old.reserved.timesMs);
  assert.equal(new Set(z.requestsMs).size, z.requestsMs.length);
  for (const [i, t] of old.schedule.fit.entries()) assert.equal(z.schedule.fit.indexOf(t) % 3, i % 3);
  for (const t of old.schedule.holdout) assert.ok(z.schedule.holdout.includes(t));
  assert.equal(z.training.length - 1, z.fit.holdout.coveredIntervals);
  assert.equal(z.acceptanceEligible, false);
  assert.equal(z.acquisition.status, 'unknown');
}

for (const drift of [0, 0.0027]) {
  test('resolve both sides of an abrupt change with drift ' + drift, async () => {
    const t = 318.23874;
    const px = (ms: number) => (ms < t ? 27 : -76) + drift * ms;
    const old = await run(px, false);
    const z = await run(px, true);
    retained(old, z);
    const plan = playback(z.fit);
    for (const ms of [t - 0.00021, t + 0.00021])
      assert.ok(Math.abs(samplePlayback(plan, ms) - px(ms)) <= 0.5);
    assert.equal(z.fit.validation.status, 'unstable');
    assert.equal(z.status, (z.fit.holdout as OverBudget).misses?.total ? 'over-budget' : 'within-budget');
    const checks = new Set(z.schedule.holdout);
    const altered = await run((ms) => px(ms) + (checks.has(ms) ? 1 : 0), true);
    assert.deepEqual(altered.requestsMs, z.requestsMs);
    assert.deepEqual(altered.training, z.training);
    assert.deepEqual(altered.fit.linear, z.fit.linear);
  });
}

test('seek the moving corners of a fast ramp on a slowly drifting track', async () => {
  const px = (ms: number) => 18 + 0.003 * ms + 95 * Math.min(1, Math.max(0, (ms - 253.337) / 4.19));
  const old = await run(px, false);
  const z = await run(px, true);
  retained(old, z);
  assert.equal(old.status, 'over-budget');
  assert.equal(z.status, 'within-budget');
  const plan = playback(z.fit);
  for (let ms = 0.069; ms < 960; ms += 0.127)
    assert.ok(Math.abs(samplePlayback(plan, ms) - px(ms)) <= 0.5);
});

test('look again for a return missed on the first pass without fitting withheld values', async () => {
  const px = (ms: number) => 13 + 22 * Math.max(0, 1 - Math.abs(ms - 351.63) / 1.45);
  const initial = await run(px, false, 800);
  const z = await run(px, true, 800);
  retained(initial, z);
  assert.ok(z.training.some((r) => r.px > 13.5));
  const held = new Set(z.schedule.holdout);
  const changed = await run((ms) => px(ms) + (held.has(ms) ? 5 : 0), true, 800);
  assert.deepEqual(changed.requestsMs, z.requestsMs);
  assert.deepEqual(changed.training, z.training);
  assert.deepEqual(changed.fit.segments, z.fit.segments);
  assert.equal(changed.status, 'over-budget');
});

test('bounded diagnostic coverage can contradict quiet seeds at a low budget', async () => {
  const px = (ms: number) => 13 + 22 * Math.max(0, 1 - Math.abs(ms - 6) / 1.5);
  const ordinary = await run(px, false, 150);
  const scan = await run(px, true, 150);
  retained(ordinary, scan);
  assert.deepEqual(scan.training, ordinary.training);
  assert.equal(scan.stationary!.status, 'variation-observed');
  assert.equal(scan.fit.selected, null);
  assert.ok(scan.requestsMs.length <= 150);
  assert.equal((await run(() => 13, true, 150)).stationary!.status, 'constant-samples');
});

test('a hidden brief reversal can be localized despite small changes on both sides', async () => {
  const trend = (ms: number) => 0.067 * Math.sin(ms / 51);
  const px = (ms: number) => trend(ms) + 82 * Math.max(0, 1 - Math.abs(ms - 375.975) / 5.13);
  const before = await run(px, false, 800);
  const z = await run(px, true, 800);
  retained(before, z);
  assert.ok(z.training.some((r) => r.px > 80));
  assert.ok(z.requestsMs.length <= 800);
  assert.equal(z.status, 'within-budget');
  for (const r of [...z.training, ...z.holdout]) assert.equal(r.px, px(r.ms));
  const plan = playback(z.fit);
  for (let t = 362.004; t < 391; t += 0.067)
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
  const held = new Set(z.schedule.holdout);
  const changed = await run((ms) => px(ms) + (held.has(ms) ? 5 : 0), true, 800);
  assert.deepEqual(changed.requestsMs, z.requestsMs);
  assert.deepEqual(changed.training, z.training);
  assert.deepEqual(changed.fit.segments, z.fit.segments);
  assert.equal(changed.status, 'over-budget');
});

test('a straight sampled path can conceal a return between seeds at low budget', async () => {
  const px = (ms: number) => ms / 3 - 12 * Math.max(0, 1 - Math.abs(ms - 6) / 1.5);
  const old = await run(px, false, 150);
  const z = await run(px, true, 150);
  retained(old, z);
  assert.deepEqual(z.training, old.training);
  assert.equal(old.status, 'within-budget');
  assert.equal(z.status, 'over-budget');
  assert.equal((await run((ms) => ms / 3, true, 150)).status, 'within-budget');
});

test('keep a low-amplitude quantized track in training and check it without reclassification', async () => {
  const px = (ms: number) => 9 + 0.14 * Math.round(Math.sin(ms / 31));
  const old = await run(px, false, 800);
  const z = await run(px, true, 800);
  retained(old, z);
  assert.ok(z.requestsMs.length > old.requestsMs.length);
  assert.deepEqual(z.training, old.training);
  assert.equal(z.fit.selected, old.fit.selected);
  assert.deepEqual(z.fit.validation, old.fit.validation);
  assert.equal(z.acquisition.status, 'unknown');
});

test('late transition probes retain exact timestamps and flag conflicts with native spacing', async () => {
  const px = (ms: number) => ms < 318.23874 ? 27 : -76;
  const ordinary = await run(px, false);
  const z = await run(px, true);
  const last = z.requestsMs.at(-1)!;
  assert.ok(!ordinary.requestsMs.includes(last));
  const measure = (late: Partial<Sample>) => fitSeekableMotion({
    expectedTimesMs: times, maxSamples: 500, refineRamps: true,
    measure: (ms) => ({ ms, px: px(ms), readbackMs: ms, resolutionMs: 1e-7, ...(ms === last ? late : {}) }),
  });
  const reliable = await measure({});
  assert.equal(reliable.acquisition.status, 'separated');
  const conflict = await measure({ resolutionMs: 1 });
  assert.deepEqual(conflict.requestsMs, z.requestsMs);
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.ok(conflict.acquisition.unresolved.some((pair) => pair.includes(last)));
  assert.equal(conflict.status, 'partial');
  for (const late of [{ ms: last + 1e-9 }, { gapBefore: true }, { reason: 'late' }, { px: NaN }])
    await assert.rejects(measure(late), /Invalid position or mismatched clock/);
});
