import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitMotion,
  fitLinear,
  fitSeekableMotion,
  fitCubic,
  probeKeyframeClock,
  playback,
  samplePlayback,
  sampleCubic,
} from '@matchakit/motion-fit';
import { stepCuts } from '#motion-fit/steps.js';
import { fitShortLeg } from '#motion-fit/cubic.js';
import type { Insufficient, MotionFit, Holdout, Comparison, Part, ProgressCut, SeekableResult, StepsFit, Validation, SegmentedMotion } from '@matchakit/motion-fit';

type Fit = MotionFit & {
  segments: SegmentedMotion;
  holdout: Holdout & { comparison: Comparison };
  sourceTiming: NonNullable<MotionFit['sourceTiming']> & {
    progressCuts: ProgressCut[];
    validation: Extract<Validation, { status: 'stable' | 'unstable' }>;
  };
};
type Stepped = Extract<Part, { selected: 'steps' }>;
type Measured = Extract<SeekableResult['joinProbes'][number], { status: 'measured' }>;

const earlier = 0.5 - Number.EPSILON / 4;
const clock = (middle = earlier) => ({
  delayMs: 0,
  durationMs: 1000,
  offsets: [0, 0.5, 1],
  progress: [0, middle, 1],
});
const item = (delay = 0) => ({
  timing: { direction: 'normal', delay, duration: 1000, easing: 'linear', iterations: 1, iterationStart: 0 },
  keyframes: [0, 0.5, 1].map((computedOffset) => ({ computedOffset })),
});
const edge = [0, 100, 250, 400, 499.999984, 499.999992, 500.000008, 500.000016, 550, 650, 900, 1000];
const samples = edge.map((ms) => ({ ms, px: ms < 500 ? 9 : 79 }));

test('an isolated clock chooses a side only inside a real jump bracket', async () => {
  for (const sign of [-1, 1])
    for (const middle of [earlier, 0.5]) {
      const sourceClock = await probeKeyframeClock(item(), (ms) => (ms === 500 ? middle : ms / 1000));
      const rows = samples.map(({ ms, px }) => ({ ms, px: sign * px }));
      const fit = fitMotion(rows, { sourceClock }) as Fit;
      const q = playback(JSON.parse(JSON.stringify(fit)));
      assert.equal(samplePlayback(q, 500), sign * (middle < 0.5 ? 9 : 79));
      for (const r of rows) assert.equal(samplePlayback(q, r.ms), r.px);
      assert.deepEqual(fit.sourceTiming.unresolvedTimesMs, [500]);
      assert.deepEqual(fit.sourceTiming.estimates, []);
      const cut = fit.sourceTiming.progressCuts[0]!;
      assert.equal(cut.side, middle < 0.5 ? 'before' : 'after');
      assert.equal(fit.sampleCount, rows.length);
      assert(fit.validation.reasons.includes('unresolved-step-time'));
      assert.equal(fit.acceptanceEligible, false);
      assert.equal(
        (fitMotion({ samples: rows, pixelStep: 1 }, { sourceClock }) as Fit).sourceTiming.progressCuts,
        undefined,
      );
    }
});

test('withheld positions and diagnostics cannot change clock evidence or evade the error limit', () => {
  const rows = [...samples, { ms: 500, px: 9 }].sort((a, b) => a.ms - b.ms);
  const phase = rows.findIndex((r) => r.ms === 500) % 3;
  const other = rows.map((r) => (r.ms === 500 ? { ...r, px: 79 } : r));
  const check = (points: typeof rows) =>
    (fitMotion(points, { sourceClock: clock() }) as Fit).sourceTiming.validation.folds[phase]!;
  const a = check(rows),
    b = check(other);
  assert.deepEqual(a.timing, b.timing);
  assert.equal(a.maxErrorPx, 0);
  assert.equal(b.maxErrorPx, 70);
  const holdout = [
    { ms: 500, px: 9 },
    { ms: 800, px: 79 },
  ];
  const fit = fitMotion(samples, { sourceClock: clock(0.5), holdout }) as Fit;
  assert.equal(fit.holdout.status, 'over-budget');
  assert.equal(fit.holdout.comparison.maxErrorPx, 70);
  assert.deepEqual(fit.segments, fitMotion(samples, { sourceClock: clock(0.5) }).segments);
});

test('activation probes account for zero progress after delay without borrowing a position', async () => {
  const sourceClock = await probeKeyframeClock(item(25), (ms) => (ms < 25.001 ? 0 : (ms - 25) / 1000));
  const { beforeMs, afterMs } = sourceClock.activation!;
  assert(beforeMs < 25.001 && afterMs >= 25.001 && afterMs - beforeMs <= 1e-6);
  const rows = [0, 5, 24.9, 25, 25.00001, 25.00102, 58, 100, 200, 350, 450, 525, 670, 900, 1025].map(
    (ms) => ({ ms, px: ms < 25.001 ? 0 : 19 }),
  );
  const fit = fitMotion(rows, { sourceClock }) as Fit,
    plan = playback(fit);
  assert.equal(fit.sourceTiming.progressCuts[0]!.side, 'activation');
  assert.equal(samplePlayback(plan, 25.0009), 0);
  assert.equal(samplePlayback(plan, 25.00101), 19);
  const outside = rows.map((r) => (r.ms === 25.00001 ? { ms: 25.00101, px: 0 } : r));
  const conflict = fitMotion(outside, { sourceClock }) as Fit;
  assert.equal(conflict.sourceTiming.progressCuts, undefined);
  assert.equal(samplePlayback(playback(conflict), 25.00101), 0);
});

test('reject malformed progress evidence and mixed clocks before requesting positions', async () => {
  for (const sourceClock of [
    null,
    { ...clock(), px: 13 },
    clock(0.49),
    clock(NaN),
    { ...clock(), offsets: [0, 0, 1] },
    { ...clock(), progress: [0, 1] },
    { ...clock(), activation: { beforeMs: 0, afterMs: 1, progress: 0.001 } },
  ]) {
    assert.throws(() => fitMotion(samples, { sourceClock } as never));
    let reads = 0;
    await assert.rejects(
      fitSeekableMotion({ sourceClock, expectedTimesMs: edge, maxSamples: 85, measure: () => ++reads } as never),
    );
    assert.equal(reads, 0);
  }
  for (const key of ['sourceKeyframeTimesMs', 'keyframeTimesMs'])
    assert.throws(() => fitMotion(samples, { sourceClock: clock(), [key]: [500] }), /without/);
  for (const opts of [{ direction: 'reverse' }, { iterations: 2 }, { easing: 'ease' }])
    await assert.rejects(probeKeyframeClock({ ...item(), timing: { ...item().timing, ...opts } }, () => 0));
  await assert.rejects(probeKeyframeClock(item(), () => null));
});

test('the seekable clock is snapshotted before the first measurement', async () => {
  const sourceClock = clock();
  const ref = await fitSeekableMotion({
    sourceClock,
    expectedTimesMs: Array.from({ length: 31 }, (_, i) => (1000 * i) / 30),
    maxSamples: 201,
    measure: (ms) => {
      sourceClock.progress[1] = 0.25;
      return { ms, px: ms <= 500 ? 10 : 20 };
    },
  }) as SeekableResult & { fit: Fit };
  assert.deepEqual(ref.fit.sourceTiming.clock, clock());
  assert.deepEqual(ref.keyframeTimesMs, [0, 500, 1000]);
  assert(ref.requestsMs.length <= 201);
  assert.equal(ref.status, 'within-budget');
});

test('narrow intervals constrain an omitted plateau reading without excusing a displaced jump', () => {
  const rows = [
    [0, 0],
    [12, 0],
    [19.99, 0],
    [20.01, 10],
    [33, 10],
    [39.99, 10],
    [40.01, 20],
    [50, 20],
    [55, 20],
    [60.01, 30],
    [65, 30],
    [79.995, 30],
    [80, 40],
  ].map(([ms, px]) => ({ ms, px }));
  const cuts = stepCuts(rows, []);
  assert.equal(cuts.find((c) => c.left.ms === 55)!.atMs, 60);
  for (const changed of [
    rows.map((r) => (r.ms === 60.01 ? { ...r, ms: 59 } : r)),
    rows.map((r) => (r.px === 30 ? { ...r, px: 31 } : r)),
    rows.map((r) => (r.ms === 39.99 ? { ...r, ms: 35 } : r)),
    rows.map((r) => (r.ms === 55 ? { ...r, ms: 51 } : r)),
  ])
    assert(!stepCuts(changed, []).some((c) => c.atMs === 60));
});

test('a seven-point segment needs leave-one-out prediction while standalone fit still needs eight', () => {
  const samples = [0, 0.11, 0.3, 0.45, 0.65, 0.84, 1].map((t) => ({
    ms: t * 300,
    px: 110 - 290 * sampleCubic(t, [0.39, 0.16, 0.85, 0.97]),
  }));
  assert.equal((fitCubic(samples) as Insufficient).reason, 'sample-count');
  const fit = fitShortLeg(samples, 0.5)!;
  assert.deepEqual(fit.reasons, ['sparse-leg']);
  assert.equal(fit.status, 'ambiguous');
  assert(Math.abs(sampleCubic(0.24, fit.points) - sampleCubic(0.24, [0.39, 0.16, 0.85, 0.97])) < 0.00001);
  for (const changed of [
    samples.slice(1),
    samples.map((p, i) => (i === 3 ? { ...p, px: p.px + 2 } : p)),
    samples.map((p, i) => (i === 3 ? { ...p, px: samples[2]!.px } : p)),
  ])
    assert.equal(fitShortLeg(changed, 0.5), undefined);
});

test('whole source steps use the same seconds ratio for fitting and replay', () => {
  const durationMs = 1187;
  const sourceClock = { durationMs, delayMs: 0, offsets: [0, 1], progress: [0, 1] };
  const times = Array.from({ length: 49 }, (_, i) => (i * durationMs) / 48);
  const rows = times.map((ms) => ({
    ms,
    px: Math.min(2, Math.floor((ms / 1000 / (durationMs / 1000)) * 3)) * 50,
  }));
  const fit = fitMotion(rows, { sourceClock }) as Fit;
  assert.equal((fit.steps as Extract<StepsFit, { status: 'approximation' }>).clock, 'seconds');
  const plan = playback(fit);
  for (const { ms, px } of rows) assert.equal(samplePlayback(plan, ms), px);
  assert.equal(fit.sourceTiming.validation.maxErrorPx, 0);
});

test('a two-level midpoint needs both sustained levels and a bracket around the predicted time', () => {
  const points = [
    [0, 0],
    [10, 0],
    [20, 0],
    [30, 0],
    [59.98, 0],
    [60.02, 50],
    [80, 50],
    [100, 50],
    [110, 50],
  ];
  const rows = points.map(([ms, px]) => ({ ms, px }));
  const fitted = stepCuts(rows, [10]);
  assert.equal(fitted.length, 1);
  assert.equal(fitted[0]!.atMs, 60);
  for (const invalid of [
    rows.map((r) => (r.ms === 30 ? { ...r, px: 1 } : r)),
    rows.map((r) => (r.ms === 59.98 ? { ...r, ms: 60.01 } : r)),
    rows.filter((r) => r.ms < 80 || r.ms === 110),
  ])
    assert.deepEqual(stepCuts(invalid, [10]), []);
  assert.deepEqual(stepCuts(rows, []), []);
});

test('a delayed train with just one seed per level approaches progress zero from rest', async () => {
  const expectedTimesMs = Array.from({ length: 26 }, (_, i) => i * 20);
  const delay = 51;
  const measure = (ms: number) => ({
    ms,
    px: ms < delay + 0.001 ? 0 : Math.min(10, 1 + Math.floor((ms - delay) / 20)) * 12,
  });
  const request = { expectedTimesMs, keyframeTimesMs: [delay, delay + 200], measure };
  const full = await fitSeekableMotion({ ...request, maxSamples: 500 });
  const limited = await fitSeekableMotion({ ...request, maxSamples: 55 });
  const probes = full.joinProbes.filter((p) => p.ms === delay) as Measured[];
  assert.deepEqual(
    probes.map((p) => p.side),
    ['before', 'before', 'after', 'after', 'after'],
  );
  const approach = probes.map((p) => p.reading.ms);
  assert(approach.every((ms, i) => i === 0 || ms > approach[i - 1]!));
  assert.deepEqual(
    probes.map((p) => p.reading.px),
    [0, 0, 0, 0, 12],
  );
  assert(approach[1]! < delay && approach[2]! > delay);
  assert(approach[3]! < delay + 0.001 && approach[4]! > delay + 0.001);
  assert.deepEqual(full.reserved.timesMs, limited.reserved.timesMs);
  assert(full.requestsMs.length <= 500);
  assert.equal(full.requestsMs.length, new Set(full.requestsMs).size);
  assert(full.reserved.timesMs.every((ms) => full.schedule.holdout.includes(ms)));
  assert.equal(limited.requestsMs.length, 55);
});

test('the packaged CLI reads a separate source clock and rejects mixed flags', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const cli = fileURLToPath(new URL('../fixtures/cli.mts', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'curve-clock-'));
  try {
    const file = join(dir, 'clock.json');
    writeFileSync(file, JSON.stringify(clock()));
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [cli, '--motion', '--source-clock', file, ...args, '-'], {
        input: JSON.stringify(samples),
        encoding: 'utf8',
      });
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).sourceTiming.progressCuts[0]!.side, 'before');
    assert.equal(run('--source-keyframes', file).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a delayed staircase keeps its period when a retained hold ends just after the delay', () => {
  const sourceClock = {
    delayMs: 100,
    durationMs: 400,
    offsets: [0, 1],
    progress: [0, 1],
    activation: { beforeMs: 100.0009995, afterMs: 100.001, progress: 0.001 / 400 },
  };
  const rows = [
    0, 50, 99, 100.000008, 100.0011, 120, 170, 199.995, 200.01, 250, 299.99, 300.02,
    350, 399.995, 400.01, 450, 480, 500,
  ].map((ms) => ({
    ms,
    px: ms < 100.001 ? 0 : Math.min(4, Math.floor(ms / 100)) * 20,
  }));
  const fit = fitMotion(rows, { sourceClock }) as Fit;
  const plan = playback(fit);
  for (const row of rows) assert.equal(samplePlayback(plan, row.ms), row.px);
  assert.equal(samplePlayback(plan, 300.000002), 60);
  assert.equal(fit.acceptanceEligible, false);
});

test('measured and omitted source joins keep steps on the calibrated progress clock', () => {
  const progress = (ms: number) => (ms / 1000 - 0.033) / 0.7;
  const clock = { delayMs: 33, durationMs: 700, offsets: [0, 0.4, 1], progress: [0, progress(313), 1] };
  const step = (ms: number) => 10 * Math.floor(((progress(ms) - 0.4) / 0.6) * 6);
  const times = [0, 33, 61, 117, 187, 257, 312.999992, 313.000008];
  for (let t = 383; t < 733; t += 70) times.push(t - 10, t - 0.005, t + 0.005, t + 10);
  times.push(723, 732.995, 733);
  const rows = times.map((ms) => ({
    ms,
    px: ms < 312 ? (313 - Math.max(33, ms)) / 10 : ms < 314 ? 0 : ms === 733 ? 60 : step(ms),
  }));
  for (const measured of [false, true]) {
    const samples = measured ? [...rows, { ms: 313, px: 0 }].sort((a, b) => a.ms - b.ms) : rows;
    const fit = fitMotion(samples, { sourceClock: clock }) as Fit;
    const plan = playback(JSON.parse(JSON.stringify(fit)));
    for (let t = 383; t < 733; t += 70)
      for (const ms of [t - 0.000001, t, t + 0.000001]) assert.equal(samplePlayback(plan, ms), step(ms));
    assert.equal(fit.sourceTiming.unresolvedTimesMs.includes(313), !measured);
    if (!measured) {
      assert(fit.sourceTiming.validation.reasons.includes('unresolved-step-time'));
      continue;
    }
    const part = fit.segments.parts.at(-1) as Stepped;
    assert.equal(part.steps.css, 'steps(6, end)');
    assert.equal(part.steps.sourceCutsMs!.length, 5);
    assert.equal(plan.parts.length, fit.segments.parts.length + 5);
    for (const invalid of [[], [1], [NaN, 453, 523, 593, 663], [384, 453, 523, 593, 663]]) {
      const broken = structuredClone(fit);
      (broken.segments.parts.at(-1) as Stepped).steps.sourceCutsMs = invalid;
      assert.throws(() => playback(broken), /source step/);
    }
  }
});

test('a tiny measured join before a held terminal level cannot turn subsequent jumps into ramps', () => {
  const times = [0, 10, 25, 40, 49, 50, 50.00001, 55, 59.996, 60.004, 65, 69.996,
    70.004, 75, 79.996, 80.004, 85, 89.996, 90.004, 95, 100];
  for (const sign of [-1, 1]) {
    const rows = times.map((ms) => ({
      ms,
      px: sign * (ms < 50 ? 50 - ms : ms === 50 ? 1e-12 : Math.min(4, Math.floor((ms - 50) / 10)) * 12),
    }));
    const sourceClock = { delayMs: 0, durationMs: 100, offsets: [0, 0.5, 1], progress: [0, 0.5, 1] };
    const fit = fitMotion(rows, { sourceClock }) as Fit;
    const plan = playback(fit);
    assert.equal(samplePlayback(plan, 59.999), 0);
    assert.equal(samplePlayback(plan, 60.001), sign * 12);
    assert.equal(samplePlayback(plan, 50), sign * 1e-12);
    assert.equal(Math.abs(samplePlayback(plan, 50.00001)), 0);
    assert.equal(fitLinear(rows.slice(5, 7)).status, 'insufficient');
    assert.equal(fit.acceptanceEligible, false);
  }
});

test('a completed source clock preserves interior crossings when seconds division ends below one', () => {
  const progress = (ms: number) => (ms / 1000 - 0.123) / 0.9;
  assert(progress(1023) < 1);
  const sourceClock = {
    delayMs: 123,
    durationMs: 900,
    offsets: [0, 0.2, 1],
    progress: [0, progress(303), 1],
  };
  const position = (ms: number) =>
    ms <= 303 ? 0 : ms === 1023 ? 40 : 10 * Math.floor(((progress(ms) - 0.2) / 0.8) * 4);
  const times = [0, 123, 124, 302, 303, 304];
  const cuts = [483, 663, 843];
  for (const ms of cuts) times.push(ms - 1, ms - 0.003, ms + 0.003, ms + 1);
  times.push(1022, 1022.997, 1023);
  const samples = times.map((ms) => ({ ms, px: position(ms) }));
  const fit = fitMotion(samples, { sourceClock }) as Fit;
  const plan = playback(JSON.parse(JSON.stringify(fit)));
  for (const ms of cuts)
    for (const t of [ms - 0.00001, ms, ms + 0.00001])
      assert.equal(samplePlayback(plan, t), position(t));
  assert.deepEqual(fit.sourceTiming.clock, sourceClock);
});

test('a separately bracketed jump does not discard the calibrated cuts of another leg', () => {
  const progress = (ms: number) => (ms / 1000 - 0.001) / 0.3;
  const sourceClock = {
    delayMs: 1,
    durationMs: 300,
    offsets: [0, 0.2, 1],
    progress: [0, progress(61), 1],
  };
  const position = (ms: number) =>
    ms < 31 ? -25 : ms <= 61 ? 0 : ms === 301 ? 40 : 10 * Math.floor(((progress(ms) - 0.2) / 0.8) * 4);
  const times = [0, 1, 2, 30.997, 31.003, 32, 60, 61, 62];
  for (const ms of [121, 181, 241]) times.push(ms - 1, ms - 0.003, ms + 0.003, ms + 1);
  times.push(300, 300.997, 301);
  const samples = times.map((ms) => ({ ms, px: position(ms) }));
  const fit = fitMotion(samples, { sourceClock }) as Fit;
  const plan = playback(JSON.parse(JSON.stringify(fit)));
  for (const ms of [180.99999, 181, 181.00001]) assert.equal(samplePlayback(plan, ms), position(ms));
  assert.equal((fit.segments.parts.at(-1) as Stepped).steps.sourceCutsMs!.length, 3);
  assert(fit.validation.reasons.includes('unresolved-step-time'));
  for (const { ms, px } of samples) assert.equal(samplePlayback(plan, ms), px);
});

test('a small measured change between two staircases must not stretch into a ramp', () => {
  const times = [0, 20, 80];
  for (const ms of [100, 200, 300, 400, 600, 700, 800, 900])
    times.push(ms - 10, ms - 0.001, ms + 0.001, ms + 10);
  times.push(420, 450, 476, 500, 524, 550, 580, 950, 990, 1000);
  times.sort((a, b) => a - b);
  for (const sign of [-1, 1]) {
    const position = (ms: number) =>
      sign * (ms < 500 ? 10 * Math.floor(ms / 100) : 40.75 - 9 * Math.min(4, Math.floor((ms - 500) / 100)));
    const rows = times.map((ms) => ({ ms, px: position(ms) }));
    const fit = fitMotion(rows, { sourceClock: clock(0.5) }) as Fit;
    const plan = playback(fit);
    for (const ms of [478, 495, 499.99999, 500, 500.00001, 515])
      assert.equal(samplePlayback(plan, ms), position(ms));
    assert(fit.segments.jumpBrackets!.some(({ before, after }) => before.ms === 476 && after.ms === 500));
    assert(fit.validation.reasons.includes('unresolved-step-time'));
  }
});

test('two supported staircases bracket a small change at a withheld source offset', () => {
  const times = [0, 20, 50, 80, 420, 450, 476, 499.99999, 500, 524, 550, 580, 950, 990, 1000];
  for (const ms of [100, 200, 300, 400, 600, 700, 800, 900])
    times.push(ms - 10, ms - 0.002, ms - 0.001, ms + 0.001, ms + 0.002, ms + 10);
  times.sort((a, b) => a - b);
  for (const sign of [-1, 1]) {
    const rows = times.map((ms) => ({
      ms,
      px: sign * (ms < 500 ? 10 * Math.floor(ms / 100) : 40.75 - 9 * Math.min(4, Math.floor((ms - 500) / 100))),
    }));
    const fit = fitMotion(rows, { sourceClock: clock(0.5) }) as Fit;
    const fold = fit.sourceTiming.validation.folds[times.indexOf(500) % 3]!;
    assert(fold.timing!.unresolvedTimesMs.includes(500));
    assert(fold.maxErrorPx <= 0.5, JSON.stringify(fold));
    assert(fold.timing!.progressCuts!.some((cut) => cut.ms === 500 && cut.side === 'after'));
    for (const control of [
      fitMotion(rows, { sourceClock: clock(earlier) }),
      fitMotion(rows.map((r) => (r.ms === 499.99999 ? { ...r, ms: 499 } : r)), {
        sourceClock: clock(0.5),
      }),
    ] as Fit[]) {
      const other = control.sourceTiming.validation.folds[times.indexOf(500) % 3]!;
      assert(!other.timing!.progressCuts?.some((cut) => cut.ms === 500));
      assert(other.maxErrorPx > 0.5);
    }
    assert.notEqual(fit.sourceTiming.validation.status, 'stable');
  }
});

test('a boundary probe cannot contradict another observation on the same forward clock', async () => {
  const delay = 28;
  const valid = (ms: number) => (ms - delay) / 1000;
  const good = await probeKeyframeClock(item(delay), valid);
  assert.deepEqual(good.progress, [0, 0.5, 1]);
  for (const bad of [
    (ms: number) => ms === delay + 0.01 ? 0.8 : valid(ms),
    (ms: number) => ms === delay + 1000 - 1e-6 ? 0.1 : valid(ms),
  ]) await assert.rejects(probeKeyframeClock(item(delay), bad), /progress/);
  const short = { ...item(delay), keyframes: [0, 0.000005, 1].map((computedOffset) => ({ computedOffset })) };
  const seen = new Set<number>();
  await assert.rejects(probeKeyframeClock(short, (ms: number) => {
    if (seen.has(ms)) return 0;
    seen.add(ms);
    return valid(ms);
  }), /progress/);
});

test('a serialized activation must agree with progress at the next marker', async () => {
  const delayMs = 22, durationMs = 1000;
  const offsets = [0, 0.000004, 1];
  const afterMs = delayMs + durationMs * offsets[1];
  for (const shift of [0, -0.0000001]) {
    const activation = { beforeMs: afterMs - 0.0000004, afterMs: afterMs + shift, progress: offsets[1] + 1e-10 };
    const sourceClock = { delayMs, durationMs, offsets, progress: offsets, activation };
    let calls = 0;
    await assert.rejects(fitSeekableMotion({
      expectedTimesMs: [0, 500, 1022], sourceClock, maxSamples: 50,
      measure: (ms) => { calls++; return { ms, px: ms }; },
    }), /activation/);
    assert.equal(calls, 0);
  }
});
