import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion, samplePlayback, playback } from '@matchakit/motion-fit';

const times = Array.from({ length: 51 }, (_, i) => 20 * i);
function ramps(ms: number) {
  let x = Math.min(100, ms / 2.13);
  for (const [i, t] of [320, 500, 720, 900].entries())
    x += (i % 2 ? 24 : -47) * Math.max(0, Math.min(1, (ms - t + 8) / 18));
  return x;
}
const run = (refineRamps: boolean, px = ramps, maxSamples = 400) => fitSeekableMotion({
  expectedTimesMs: times, maxSamples, refineRamps, measure: (ms) => ({ ms, px: px(ms) }),
});

test('support both edges of a short ramp with one interior seed between two holds', async () => {
  const old = await run(false);
  const full = await run(true);
  assert.equal(old.status, 'over-budget');
  assert.equal(full.status, 'within-budget');
  assert.deepEqual(full.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  assert.deepEqual(full.reserved.timesMs, old.reserved.timesMs);
  assert.ok(full.requestsMs.length <= 400);
  assert.equal(new Set(full.requestsMs).size, full.requestsMs.length);
  assert.equal(full.fit.holdout.coveredIntervals, full.training.length - 1);
  for (const [i, ms] of old.schedule.fit.entries()) assert.equal(full.schedule.fit.indexOf(ms) % 3, i % 3);
  for (const ms of old.schedule.holdout) assert.ok(full.schedule.holdout.includes(ms));
  assert.deepEqual(full.fit, fitMotion(full.training, { holdout: full.holdout, schedule: full.schedule }));
  const plan = playback(full.fit);
  for (let ms = 0.193; ms < 1000; ms += 0.713)
    assert.ok(Math.abs(samplePlayback(plan, ms) - ramps(ms)) < 0.5);
  const held = new Set(full.schedule.holdout);
  const perturbed = await run(true, (ms) => ramps(ms) + (held.has(ms) ? 2 : 0));
  assert.deepEqual(perturbed.requestsMs, full.requestsMs);
  assert.deepEqual(perturbed.fit.segments, full.fit.segments);
  assert.equal(perturbed.status, 'over-budget');
});

test('insufficient budget and an unsupported approach do not justify extra ramp reads', async () => {
  assert.deepEqual(await run(true, ramps, 120), await run(false, ramps, 120));
  const rounded = (ms: number) => Math.round(ramps(ms));
  assert.deepEqual(await run(true, rounded), await run(false, rounded));
  await assert.rejects(run(1 as never), /refineRamps/);
});

test('a single interior reading between repeated rest poses can reveal a narrow continuous ramp', async () => {
  const px = (ms: number) => -32 + 164 * Math.max(0, Math.min(1, (ms - 394.319) / 13.781));
  const before = await run(false, px);
  const after = await run(true, px);
  assert.equal(before.status, 'over-budget');
  assert.equal(after.status, 'within-budget');
  assert.deepEqual(after.requestsMs.slice(0, before.requestsMs.length), before.requestsMs);
  const plan = playback(after.fit);
  for (let ms = 370.119; ms < 430; ms += 0.12)
    assert.ok(Math.abs(samplePlayback(plan, ms) - px(ms)) <= 0.5);
});

test('resolve a single ramp hidden entirely between distinct rest levels', async () => {
  const px = (ms: number) => 64 - 93 * Math.min(1, Math.max(0, (ms - 462.386) / 6.143));
  const old = await run(false, px);
  const result = await run(true, px);
  assert.equal(old.status, 'over-budget');
  assert.equal(result.status, 'within-budget');
  assert.deepEqual(result.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  assert.deepEqual(result.reserved.timesMs, old.reserved.timesMs);
  for (const [i, ms] of old.schedule.fit.entries()) assert.equal(result.schedule.fit.indexOf(ms) % 3, i % 3);
  const plan = playback(result.fit);
  for (let t = 455.019; t < 490; t += 0.107)
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
});

test('a single non-rest seed can be the shoulder of a short return trip', async () => {
  const px = (ms: number) => 7 + 39 * Math.max(0, 1 - Math.abs(ms - 461.176) / 8.231);
  const result = await run(true, px);
  assert.equal(result.status, 'within-budget');
  const plan = playback(result.fit);
  for (let t = 430.017; t < 490; t += 0.113)
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
  const held = new Set(result.schedule.holdout);
  const noisy = await run(true, (ms) => px(ms) + (held.has(ms) ? 2 : 0));
  assert.deepEqual(noisy.requestsMs, result.requestsMs);
  assert.deepEqual(noisy.training, result.training);
  assert.deepEqual(noisy.fit.segments, result.fit.segments);
  assert.equal(noisy.status, 'over-budget');
});

test('check a possible step when every new ramp reading still matches a rest level', async () => {
  const px = (ms: number) => ms < 413.2769 ? 82 : -55;
  const result = await run(true, px);
  const i = result.training.findIndex((r) => r.px === -55);
  assert.ok(result.training[i].ms - result.training[i - 1].ms <= 0.01);
  assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
  assert.equal(result.acceptanceEligible, false);
  const plan = playback(result.fit);
  for (const t of [413.265, 413.288])
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
  for (const cap of [101, 124, 125, 149, 196, 197, 203, 250]) {
    const z = await run(true, px, cap);
    assert.ok(z.requestsMs.length <= cap);
    assert.equal(z.requestsMs.length, new Set(z.requestsMs).size);
    assert.equal(z.fit.holdout.coveredIntervals, z.training.length - 1);
  }
});

test('longer runs and shorter ramps can alternate between sustained holds', async () => {
  const px = (ms: number) => {
    let value = Math.min(80, 80 * ms / 215.637);
    for (const [start, duration, dy] of [[281.73, 82.17, -63], [487.72, 71.47, 95], [721.37, 54.26, -52]])
      value += dy * Math.max(0, Math.min(1, (ms - start) / duration));
    return value;
  };
  const result = await run(true, px, 650);
  const plan = playback(result.fit);
  for (let t = 0.059; t < 1000; t += 0.703)
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
  assert.equal(result.status, 'within-budget');
});

test('bounded jitter can prompt a scan without snapping, averaging or deleting readings', async () => {
  const px = (ms: number) => -36 + 133 * Math.max(0, Math.min(1, (ms - 464.723) / 8.631)) +
    0.043 * Math.sin(ms * 0.319);
  const old = await run(false, px);
  const z = await run(true, px);
  assert.equal(old.status, 'over-budget');
  assert.ok(z.requestsMs.length > old.requestsMs.length);
  assert.deepEqual(z.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  for (const r of [...z.training, ...z.holdout]) assert.equal(r.px, px(r.ms));
  assert.equal(z.stationary, null);
  const plan = playback(z.fit);
  for (let t = 0.095; t < 1000; t += 0.193)
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
  const drift = (ms: number) => px(ms) + 0.031 * ms;
  assert.deepEqual(await run(true, drift), await run(false, drift));
});

test('an unobserved return between equal seeds can receive independent ramp support', async () => {
  const px = (ms: number) => 8 + 46 * Math.max(0, 1 - Math.abs(ms - 367.013) / 4.693);
  const old = await run(false, px, 700);
  const z = await run(true, px, 700);
  assert.equal(old.fit.selected, null);
  assert.ok(z.training.some((r) => r.px !== 8));
  assert.deepEqual(z.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  assert.deepEqual(z.reserved.timesMs, old.reserved.timesMs);
  assert.ok(z.requestsMs.length <= 700);
  const plan = playback(z.fit);
  for (let t = 350.093; t < 390; t += 0.151)
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5);
  const held = new Set(z.schedule.holdout);
  const shifted = await run(true, (ms) => px(ms) + (held.has(ms) ? 1 : 0), 700);
  assert.deepEqual(shifted.requestsMs, z.requestsMs);
  assert.deepEqual(shifted.fit.segments, z.fit.segments);
  assert.equal(shifted.status, 'over-budget');
  const rest = await run(true, () => 8, 700);
  assert.equal(rest.stationary!.status, 'constant-samples');
  assert.equal(rest.fit.selected, null);
});

test('extra ramp reads preserve prior gap checks and reject invalid late measurements', async () => {
  const opts = { expectedTimesMs: times, maxSamples: 800, maxGapMs: 6 };
  const measure = (ms: number) => ({ ms, px: 14 });
  const old = await fitSeekableMotion({ ...opts, measure });
  const z = await fitSeekableMotion({ ...opts, measure, refineRamps: true });
  assert.deepEqual(z.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  assert.ok(z.requestsMs.length > old.requestsMs.length);
  assert.equal(z.fit.holdout.gaps!.overLimit, 0);
  assert.equal(z.fit.holdout.coveredIntervals, z.training.length - 1);
  const added = z.requestsMs[old.requestsMs.length];
  for (const bad of [{ gapBefore: true }, { px: NaN }, { ms: added + 0.1 }]) {
    await assert.rejects(fitSeekableMotion({
      ...opts, refineRamps: true,
      measure: (ms) => ms === added ? { ...measure(ms), ...bad } : measure(ms),
    }), /Invalid position or mismatched clock/);
  }
  const conflict = await fitSeekableMotion({
    ...opts, refineRamps: true,
    measure: (ms) => ({ ...measure(ms), readbackMs: ms === added ? 0 : ms, resolutionMs: 0.001 }),
  });
  assert.deepEqual(conflict.requestsMs, z.requestsMs);
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.equal(conflict.stationary, null);
});
