import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  fitMotion,
  fitSeekableMotion,
  playback,
  samplePlayback,
  sampleCubic,
} from '@matchakit/motion-fit';
import type { Insufficient, MotionFit, Sample, Validation } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;
type Measured = Extract<Validation, { status: 'stable' | 'unstable' }>;

const clock = Array.from({ length: 41 }, (_, i) => 50 + 20 * i);
const bend = 395.5;
const curve = (ms: number) =>
  ms <= bend
    ? 100 * sampleCubic((ms - 50) / (bend - 50), [0.25, 0.15, 0.8, 0.9])
    : 100 - 160 * sampleCubic((ms - bend) / (850 - bend), [0.3, 0.18, 0.75, 0.9]);
const observe = (ms: number) => ({ ms, px: curve(ms) });
const samples = clock.map(observe);
const opts = { sourceKeyframeTimesMs: [bend] };
const train = [
  [0, 0],
  [3, 0],
  [8, 0],
  [14, 0],
  [27.47, 0],
  [27.53, 7],
  [34, 7],
  [47.47, 7],
  [47.53, 14],
  [54, 14],
  [67.499, 14],
  [67.5, 21],
].map(([ms, px]) => ({ ms, px }));

test('independent time supports a missing cubic join without adding a measured position', () => {
  const holdout = clock.slice(1).map((ms) => observe(ms - 10));
  const schedule = { fit: clock, holdout: holdout.map((x) => x.ms) };
  const f = fitMotion(samples, { ...opts, holdout, schedule });
  const meta = f.sourceTiming!;
  assert.equal(f.sampleCount, samples.length);
  assert.equal(f.holdout!.status, 'within-budget');
  assert.deepEqual(meta.missingTimesMs, [bend]);
  assert.deepEqual(meta.unresolvedTimesMs, []);
  assert.equal(meta.estimates.length, 1);
  const [e] = meta.estimates;
  assert.equal(e.ms, bend);
  assert.equal(e.beforeMs, 390);
  assert.equal(e.afterMs, 410);
  assert(Math.abs(e.fromLeftPx - e.fromRightPx) < 0.0001);
  assert(Math.abs(e.px - 100) < 0.0001);
  assert.deepEqual((f.segments as Segmented).ranges, [
    { startIndex: 0, endIndex: 17 },
    { startIndex: 18, endIndex: 40 },
  ]);
  assert.equal((f.sourceTiming!.validation as Measured).sampleCount, samples.length - 2);
  assert(f.sourceTiming!.validation.reasons.includes('estimated-source-position'));
  const plan = playback(JSON.parse(JSON.stringify(f)));
  assert(Math.abs(samplePlayback(plan, bend - 50) - 100) < 0.0001);
  const shifted = holdout.map((x, i) => (i === 16 ? { ...x, px: x.px + 17 } : x));
  const { holdout: changed, ...a } = fitMotion(samples, { ...opts, holdout: shifted, schedule });
  const { holdout: original, ...b } = f;
  assert.deepEqual(a, b);
  assert.equal(changed!.status, 'over-budget');
  assert.throws(
    () =>
      fitMotion(samples, {
        ...opts,
        holdout,
        schedule: { ...schedule, fit: [...clock, bend].sort((a, b) => a - b) },
      }),
    /count/,
  );
});

test('source grid retains the jump brackets and rejects competing or inconsistent clocks', () => {
  const hints = { sourceKeyframeTimesMs: [7.5] };
  const f = fitMotion(train, hints);
  const prior = playback(fitMotion(train));
  assert(samplePlayback(prior, 27.49) > 2);
  assert.deepEqual(f.sourceTiming!.gridTimesMs, [7.5]);
  assert.deepEqual(f.sourceTiming!.unresolvedTimesMs, [7.5]);
  assert.deepEqual(f.sourceTiming!.estimates, []);
  assert(f.validation.reasons.includes('unresolved-step-time'));
  const q = playback(f);
  assert.deepEqual(
    [27.49, 27.51, 47.49, 47.51].map((t) => samplePlayback(q, t)),
    [0, 7, 7, 14],
  );
  assert(
    (f.segments as Segmented).jumpBrackets!.every(
      (b) => train.some((t) => t.ms === b.before.ms) && train.some((t) => t.ms === b.after.ms),
    ),
  );
  for (const times of [[7.5, 7.6], [6.5]])
    assert.deepEqual(fitMotion(train, { sourceKeyframeTimesMs: times }).sourceTiming!.gridTimesMs, []);
  const uneven = train.map((r) => (r.px === 7 ? { ...r, px: 6 } : r));
  assert.deepEqual(fitMotion(uneven, hints).sourceTiming!.gridTimesMs, []);
});

test('two smooth legs can meet beside a separate staircase without changing its playback', () => {
  const tail = Array.from({ length: 25 }, (_, i) => ({
    ms: 870 + i * 20,
    px: -60 + 15 * Math.floor((i + 1) / 5),
  }));
  const rows = [...samples, ...tail];
  const earlier = fitMotion(rows, { keyframeTimesMs: [850] });
  const fitted = fitMotion(rows, { sourceKeyframeTimesMs: [bend, 850] });
  assert.deepEqual(
    (fitted.segments as Segmented).parts.map((p) => p.selected),
    ['cubic', 'cubic', 'steps'],
  );
  assert.deepEqual((fitted.segments as Segmented).parts.at(-1), (earlier.segments as Segmented).parts.at(-1));
  assert(Math.abs(samplePlayback(playback(earlier), bend - 50) - 100) > 0.5);
  assert(Math.abs(samplePlayback(playback(fitted), bend - 50) - 100) < 0.0001);
  assert.equal(fitted.sourceTiming!.estimates[0]!.ms, bend);
  assert.equal(fitted.sampleCount, rows.length);
});

test('every fold is reproducible from its retained positions and the independent source clock', () => {
  const rows = [...samples, observe(bend)].sort((a, b) => a.ms - b.ms);
  const f = fitMotion(rows, opts);
  const { sourceTiming, ...baseline } = f;
  assert.deepEqual(baseline, fitMotion(rows, { keyframeTimesMs: [bend] }));
  assert.deepEqual(sourceTiming!.missingTimesMs, []);
  for (const phase of [0, 1, 2]) {
    const train: Sample[] = [],
      test: Sample[] = [];
    rows.forEach((x, i) => (i && i < rows.length - 1 && i % 3 === phase ? test : train).push(x));
    const m = fitMotion(train, { ...opts, validate: false });
    const replay = playback(m);
    const errors = test.map(({ ms, px }) => Math.abs(px - samplePlayback(replay, ms - 50)));
    const fold = (sourceTiming!.validation as Measured).folds[phase]!;
    assert.equal(Math.max(...errors), fold.maxErrorPx);
    assert.deepEqual(fold.timing!.estimates, m.sourceTiming!.estimates);
    if (test.some((r) => r.ms === bend)) {
      assert.equal(fold.timing!.estimates.length, 1);
      const mutant = rows.map((r) => (r.ms === bend ? { ...r, px: r.px + 25 } : r));
      const other = (fitMotion(mutant, opts).sourceTiming!.validation as Measured).folds[phase]!;
      assert.deepEqual(other.timing, fold.timing);
      assert(other.maxErrorPx > 24.99);
    }
  }
});
test('empty, discontinuous and quantized evidence cannot manufacture a continuous boundary', () => {
  const flat = fitMotion(
    samples.map((r) => ({ ...r, px: 8 })),
    opts,
  );
  assert.equal(flat.selected, null);
  assert.equal(flat.sourceTiming!.validation.status, 'insufficient');
  for (const f of [
    fitMotion(
      samples.map((r) => (r.ms > bend ? { ...r, px: r.px + 12 } : r)),
      opts,
    ),
    fitMotion(samples, { sourceKeyframeTimesMs: [395, 397] }),
    fitMotion({ samples, pixelStep: 1 }, opts),
    fitMotion(samples, { sourceKeyframeTimesMs: [51] }),
  ])
    assert.deepEqual(f.sourceTiming!.estimates, []);
  assert.throws(() => fitMotion(samples, { keyframeTimesMs: [bend] }), /measured/);
  assert.throws(() => fitMotion(samples, { ...opts, keyframeTimesMs: [] }), /either/);
  for (const bad of [null, [NaN], ['60'], [60, 60], [80, 70], [49], [851], Array(130).fill(80), Array(1)])
    assert.throws(() => fitMotion(samples, { sourceKeyframeTimesMs: bad } as never), /sourceKeyframeTimesMs/);
});
test('source-clock seeks reuse every measured position, budget and validation time', async () => {
  const inputs = { expectedTimesMs: clock, maxSamples: 121, measure: observe };
  const original = await fitSeekableMotion({ ...inputs, keyframeTimesMs: [bend] });
  const next = await fitSeekableMotion({ ...inputs, ...opts });
  const { sourceTiming, ...fit } = next.fit;
  assert.deepEqual({ ...next, fit }, original);
  assert((sourceTiming!.validation as Measured).folds.some((f) => f.timing!.missingTimesMs.includes(bend)));
  let reads = 0;
  await assert.rejects(
    fitSeekableMotion({ ...inputs, ...opts, keyframeTimesMs: [bend], measure: (() => ++reads) as never }),
    /either/,
  );
  for (const times of [
    [400, 380],
    [400, 400],
  ])
    await assert.rejects(
      fitSeekableMotion({ ...inputs, sourceKeyframeTimesMs: times, measure: (() => ++reads) as never }),
      /ordered distinct/,
    );
  assert.equal(reads, 0);
});
test('checkout CLI keeps the measured clock strict and makes the alternative explicit', () => {
  const folder = mkdtempSync(join(tmpdir(), 'curve-clock-'));
  try {
    const hints = join(folder, 'source.json');
    writeFileSync(hints, JSON.stringify([bend]));
    const run = (...args: string[]) =>
      spawnSync(
        process.execPath,
        [fileURLToPath(new URL('../fixtures/dispatch.mts', import.meta.url)), 'fit-motion', ...args, '-'],
        { input: JSON.stringify(samples), encoding: 'utf8' },
      );
    assert.equal(run('--keyframes', hints).status, 1);
    assert.equal(run('--keyframes', hints, '--source-keyframes', hints).status, 1);
    const ok = run('--source-keyframes', hints);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).sourceTiming.estimates[0].ms, bend);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a delayed runtime converts duration before addition and never moves an observed timestamp', async () => {
  for (const [delay, duration] of [
    [7.28125, 2011],
    [5.125, 1001],
  ]) {
    const end = delay + duration;
    const last = delay + (duration / 1000) * 1000;
    assert.notEqual(last, end);
    const times = [delay, 513, last];
    const inputs = { expectedTimesMs: [0, 400, end], measure: (ms: number) => ({ ms, px: ms / 10 }), maxSamples: 17 };
    for (const key of ['keyframeTimesMs', 'sourceKeyframeTimesMs']) {
      const r = await fitSeekableMotion({ ...inputs, [key]: times });
      assert.deepEqual(r.sourceKeyframeTimesMs, times);
      assert.deepEqual(r.keyframeTimesMs, [delay, 513, end]);
      assert.equal(r.training.at(-1)!.ms, end);
      assert(!r.requestsMs.includes(last));
      await assert.rejects(
        fitSeekableMotion({
          ...inputs,
          [key]: times,
          measure: (ms: number) => ({ ms: ms === end ? last : ms, px: ms }),
        }),
        /mismatched clock/,
      );
      let calls = 0;
      for (const bad of [
        [delay, 513, end + 1e-9],
        [delay, last, end + 1],
        [delay, 513, end, end + 1e-9],
      ])
        await assert.rejects(fitSeekableMotion({ ...inputs, [key]: bad, measure: (() => ++calls) as never }));
      assert.equal(calls, 0);
    }
  }
});
