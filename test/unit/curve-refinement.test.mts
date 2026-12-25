import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, fitSeekableMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { Holdout, Insufficient, MotionFit } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;
type OverBudget = Extract<Holdout, { status: 'over-budget' }>;

const seeds = Array.from({ length: 51 }, (_, i) => 113 + i * 20);
const jumps = (ms: number) => ms < 210.5 ? 10 : ms < 452.15 ? 24 : ms < 976.76 ? -15 : 2;

async function seek(times: number[], px: (ms: number) => number, maxSamples: number, refineJumpTimes?: boolean) {
  const seen: number[] = [];
  const result = await fitSeekableMotion({
    expectedTimesMs: times,
    refineJumpTimes,
    maxSamples,
    measure(ms: number) {
      seen.push(ms);
      return { ms, px: px(ms) };
    },
  });
  assert.deepEqual(result.requestsMs, seen);
  assert.equal(new Set(seen).size, seen.length);
  assert.ok(seen.length <= maxSamples);
  assert.equal(result.acceptanceEligible, false);
  assert.deepEqual(result.schedule.fit, result.training.map((r) => r.ms));
  assert.deepEqual(result.schedule.holdout, result.holdout.map((r) => r.ms));
  assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
  assert.ok(result.reserved.timesMs.every((t) => result.schedule.holdout.includes(t)));
  return result;
}

test('complete batches retain prior checks, fold membership and a measured miss beside the new cut', async () => {
  // Isolate the first pass before optional fine timing adds further batches.
  const full = await seek(seeds, jumps, 301, false);
  const { trainingTimesMs, holdoutTimesMs } = full.jumpRefinement!;
  const ordinary = full.requestsMs.length - trainingTimesMs.length - holdoutTimesMs.length;
  const limited = await seek(seeds, jumps, ordinary + 5);
  const one = await seek(seeds, jumps, ordinary + 6);
  assert.equal(limited.jumpRefinement, undefined);
  assert.equal(one.jumpRefinement!.trainingTimesMs.length, 3);
  assert.deepEqual(full.requestsMs.slice(0, ordinary), limited.requestsMs);
  assert.deepEqual(full.requestsMs.slice(ordinary), [...trainingTimesMs, ...holdoutTimesMs]);
  for (const [i, ms] of limited.schedule.fit.entries())
    assert.equal(full.schedule.fit.indexOf(ms) % 3, i % 3);
  for (const ms of limited.schedule.holdout) assert.ok(full.schedule.holdout.includes(ms));
  assert.ok((full.fit.segments as Segmented).reasons.includes('centered-step-brackets'));
  const plan = playback(full.fit);
  for (const { ms, px } of limited.holdout) assert.equal(samplePlayback(plan, ms - seeds[0]!), px);
  for (const [i, b] of (full.fit.segments as Segmented).jumpBrackets!.entries()) {
    const old = (limited.fit.segments as Segmented).jumpBrackets![i]!;
    assert.ok(b.after.ms - b.before.ms < (old.after.ms - old.before.ms) / 10);
    const next = full.schedule.fit.indexOf(b.after.ms);
    if (full.training[next + 1]!.ms - full.training[next - 2]!.ms > 0.01) {
      assert.equal(b.estimatedMs, b.after.ms);
      continue;
    }
    assert.equal(b.estimatedMs, b.before.ms + (b.after.ms - b.before.ms) / 2);
    for (const sign of [-1, 1]) assert.ok(full.schedule.holdout.includes(b.estimatedMs + sign * 8e-6));
  }
  assert.equal(full.status, 'over-budget');
  assert.ok((full.fit.holdout as OverBudget).misses.insideJumpBrackets > 0);
  assert.ok(full.fit.validation.reasons.includes('unresolved-step-time'));
  assert.deepEqual(full.fit, fitMotion(full.training, { schedule: full.schedule, holdout: full.holdout }));
});

test('altering all withheld positions cannot steer a split or select another model', async () => {
  const good = await seek(seeds, jumps, 301);
  const held = new Set(good.schedule.holdout);
  const changed = await seek(seeds, (ms) => jumps(ms) + (held.has(ms) ? 1000 : 0), 301);
  assert.deepEqual(changed.requestsMs, good.requestsMs);
  assert.deepEqual(changed.training, good.training);
  assert.deepEqual(changed.fit.segments, good.fit.segments);
  assert.deepEqual(changed.fit.validation, good.fit.validation);
  assert.equal((changed.fit.holdout as OverBudget).misses.total, held.size);
  assert.equal(changed.status, 'over-budget');
});

test('an intermediate height in a narrow interval is retained and stops subsequent jump batches', async () => {
  const initial = await seek(seeds, jumps, 301);
  const t = initial.jumpRefinement!.trainingTimesMs[0];
  const changed = await seek(seeds, (ms) => ms === t ? 17 : jumps(ms), 301);
  assert.ok(changed.training.some((r) => r.ms === t && r.px === 17));
  const old = initial.training.filter((r) => !initial.jumpRefinement!.trainingTimesMs.includes(r.ms));
  const a = old.findLast((r) => r.ms < t), b = old.find((r) => r.ms > t);
  assert.equal(changed.jumpRefinement!.trainingTimesMs.filter((ms) => a!.ms < ms && ms < b!.ms).length, 3);
  assert.equal(changed.status, 'over-budget');
});

function mixed({ delay = 0, ramp = false, cubic = false, origin = 84.23 } = {}) {
  const arrival = 333.173;
  const edges = [arrival, 411.031, 566.129, 640.707, 911.773, 1033.019];
  const levels = [146, 115, 74, 90, 13];
  const times = Array.from({ length: 22 }, (_, i) => origin + arrival * i / 22);
  for (let i = 1; i < edges.length; i++)
    for (const f of [0.17, 0.54, 0.88]) times.push(origin + edges[i - 1]! + f * (edges[i]! - edges[i - 1]!));
  times.push(origin + edges.at(-1)!);
  function px(ms: number) {
    const t = ms - origin;
    if (t < delay) return 74;
    if (t < arrival) {
      const u = (t - delay) / (arrival - delay);
      return 74 - 220 * (cubic ? sampleCubic(u, [0.23, 0.14, 0.79, 0.83]) : u);
    }
    for (let i = 1; i < levels.length; i++) {
      const x = t - edges[i]!;
      if (ramp && x >= -7.13 && x < 9.07)
        return -levels[i - 1]! + (levels[i - 1]! - levels[i]!) * (x + 7.13) / 16.2;
      if (x < 0) return -levels[i - 1]!;
    }
    return -levels.at(-1)!;
  }
  return { times, px, arrival: arrival + origin };
}

test('a moving approach can start and end inside holds without a measured endpoint jump', async () => {
  for (const cubic of [true, false]) {
    const { times, px, arrival } = mixed({ delay: 75.13, cubic });
    const result = await seek(times, px, 400);
    const { departureBracket, entryBracket, parts } = result.fit.segments as Segmented;
    assert.ok(Math.abs(departureBracket!.estimatedMs - times[0]! - 75.13) < 0.001);
    assert.ok(Math.abs(entryBracket!.estimatedMs - arrival) < 0.001);
    assert.equal(parts[0]!.selected, 'hold');
    assert.equal(parts.at(-1)!.selected, 'hold');
    assert.ok(result.fit.validation.reasons.includes('unresolved-step-time'));
    const plan = playback(result.fit);
    for (let ms = times[0]! + 0.31983; ms < times.at(-1)!; ms += 1.7)
      assert.ok(Math.abs(samplePlayback(plan, ms - times[0]!) - px(ms)) < 0.001);
    const marked = fitMotion(result.training, { keyframeTimesMs: [times[7]!] });
    assert.equal((marked.segments as Segmented).departureBracket, undefined);
  }
});

test('continuous ramps between holds remain continuous on a shifted clock', async () => {
  const { times, px } = mixed({ ramp: true, origin: 1000000.125 });
  const limited = await seek(times, px, times.length * 2 - 1);
  assert.equal(limited.status, 'over-budget');
  const result = await seek(times, px, 180);
  assert.ok(result.jumpRefinement!.trainingTimesMs.length > 0);
  assert.equal(result.status, 'within-budget');
  assert.ok((result.fit.segments as Segmented).parts.every((p) => p.selected === 'linear' || p.selected === 'hold'));
  const plan = playback(result.fit);
  for (let ms = times[0]! + 0.31983; ms < times.at(-1)!; ms += 1.7)
    assert.ok(Math.abs(samplePlayback(plan, ms - times[0]!) - px(ms)) < 0.001);
});

test('a later confirmed singleton can support a second look at a sparse entrance', async () => {
  const start = 93.87, cut = 365.93;
  const changes = [402.4, 462.84, 485.2, 507.95];
  const px = (ms: number) => {
    const t = ms - start;
    return t < cut ? -91 + 170 * t / cut : 79 - 74 * changes.filter((edge) => t >= edge).length;
  };
  const times = [
    ...Array.from({ length: 17 }, (_, i) => cut * i / 17),
    387.51, 404.25, 413.73, 430.08, 448.1, 474.02, 491.12, 497.2, 502.1, 512.1, 546.51, 578.1,
  ].map((t) => start + t);
  const limited = await seek(times, px, 174);
  assert.equal((limited.fit.segments as Segmented).entryBracket, undefined);
  assert.ok((limited.fit.holdout as OverBudget).misses.outsideJumpBrackets > 0);
  const full = await seek(times, px, 500);
  assert.ok(Math.abs((full.fit.segments as Segmented).entryBracket!.estimatedMs - start - cut) < 1e-6);
  assert.equal((full.fit.segments as Segmented).jumpBrackets!.length, changes.length);
  for (const [i, { before, after }] of (full.fit.segments as Segmented).jumpBrackets!.entries())
    assert.ok(before.ms < start + changes[i]! && start + changes[i]! <= after.ms);
  assert.equal((full.fit.holdout as OverBudget).misses.outsideJumpBrackets, 0);
  assert.ok(full.fit.validation.reasons.includes('unresolved-step-time'));
});

test('a monotone series of ramps still gets support after a single linear() first fit', async () => {
  const times = Array.from({ length: 20 }, (_, i) => 630 * i / 20);
  for (let j = 0; j <= 4; j++)
    for (const f of [0.22, 0.49, 0.79]) times.push(630 + (j + f) * 78);
  times.push(1020);
  function px(ms: number) {
    if (ms < 630) return -90 + ms * 190 / 630;
    let x = 100;
    for (let j = 1; j <= 4; j++) x += 23 * Math.min(1, Math.max(0, (ms - 630 - j * 78 + 10) / 20));
    return x;
  }
  const result = await seek(times, px, 400);
  assert.ok(result.jumpRefinement?.trainingTimesMs.length! > 0);
  assert.equal(result.status, 'within-budget');
  assert.equal((result.fit.segments as Segmented).parts.filter((p) => p.selected === 'linear').length, 5);
  const plan = playback(result.fit);
  for (let ms = times[0]! + 0.71983; ms < times.at(-1)!; ms += 1.31)
    assert.ok(Math.abs(samplePlayback(plan, ms - times[0]!) - px(ms)) < 0.001);
});

test('tight jump brackets preserve both ends of a delayed approach', () => {
  for (const cubic of [false, true]) {
    const origin = 21.315, delay = 49.91;
    const { times, px, arrival } = mixed({ delay, cubic, origin });
    for (const cut of [411.031, 566.129, 640.707, 911.773])
      for (const offset of [-0.001, -0.000006, 0.000006, 0.001])
        times.push(origin + cut + offset);
    const rows = times.sort((a, b) => a - b).map((ms) => ({ ms, px: Math.fround(px(ms)) }));
    const fit = fitMotion(rows);
    const plan = playback(fit);
    for (let ms = origin + 0.21; ms < arrival + 23; ms += 0.41)
      assert.ok(Math.abs(samplePlayback(plan, ms - origin) - px(ms)) <= 0.5, String(ms));
    assert.ok(Math.abs((fit.segments as Segmented).departureBracket!.estimatedMs - origin - delay) < 0.001);
    assert.ok(Math.abs((fit.segments as Segmented).entryBracket!.estimatedMs - arrival) < 0.001);
    assert.equal((fit.segments as Segmented).jumpBrackets!.length, 4);
    assert.equal(fit.validation.status, 'unstable');
    const marked = fitMotion(rows, { keyframeTimesMs: [times[8]!] });
    assert.equal((marked.segments as Segmented).departureBracket, undefined);
  }
});
