import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fitMotion } from '@matchakit/motion-fit';

const train = Array.from({ length: 17 }, (_, i) => ({ ms: 50 + i * 20, px: 80 - i * 5 }));
const between = train.slice(1).map(({ ms, px }) => ({ ms: ms - 10, px: px + 2.5 }));
const mutant = between.map((row, i) => (i === 7 ? { ...row, px: row.px + 5 } : row));

test('disjoint observations can contradict a stable fit without retuning or changing its clock', () => {
  const base = fitMotion(train);
  assert.equal(base.validation.status, 'stable');
  const { holdout, ...same } = fitMotion(train, { holdout: mutant });
  assert.deepEqual(same, base);
  assert.equal(holdout!.status, 'over-budget');
  assert.equal(holdout!.comparison!.worstMs, 200);
  assert.equal(holdout!.comparison!.maxErrorPx, 5);
  assert.equal(holdout!.comparison!.acceptanceEligible, false);
  assert.deepEqual(holdout!.comparison!.atWorst, { referencePx: 47.5, candidatePx: 42.5 });
  const ok = fitMotion(train, { holdout: between, validate: false });
  assert.equal(ok.validation.status, 'unchecked');
  assert.equal(ok.holdout!.status, 'within-budget');
  assert.equal(ok.holdout!.coveredIntervals, 16);
  assert.equal(ok.holdout!.intervalCount, 16);
  assert.equal(ok.holdout!.firstUncoveredMs, null);
});

test('partial support reports the first uncovered interval and never hides a known miss', () => {
  const sparse = between.filter((_, i) => i !== 4);
  sparse.push({ ms: 365, px: 1.25 });
  const partial = fitMotion(train, { holdout: sparse }).holdout;
  assert.equal(partial!.status, 'partial');
  assert.deepEqual(partial!.firstUncoveredMs, [130, 150]);
  assert.equal(partial!.coveredIntervals, 15);
  const missed = fitMotion(train, { holdout: mutant.slice(1) }).holdout;
  assert.equal(missed!.status, 'over-budget');
  assert.equal(missed!.coveredIntervals, 15);
  const flat = train.map((s) => ({ ...s, px: 1 }));
  assert.equal(fitMotion(flat, { holdout: between }).holdout!.status, 'no-fit');
});

test('reused timestamps, invalid evidence and incompatible axes fail before scoring', () => {
  for (const holdout of [
    null,
    [],
    between.slice(0, 1),
    train,
    [train[0], ...between],
    [...between, train.at(-1)],
    [{ ms: 49, px: 1 }, ...between],
    [...between, { ms: 371, px: 1 }],
    [{ ms: 50.00000001, px: 80 }, ...between],
    [{ ...between[0], gapBefore: true }, ...between.slice(1)],
    { samples: between, issues: ['lost tracking'] },
  ])
    assert.throws(() => fitMotion(train, { holdout }));
  const video = (axis: string, samples: unknown) => ({
    schemaVersion: 1,
    diagnosticOnly: true,
    acceptanceEligible: false,
    wholeCloneCertified: false,
    status: 'observed',
    axis,
    dpr: 1,
    issues: [],
    samples,
  });
  assert.throws(() => fitMotion(video('x', train), { holdout: video('y', between) }), /axes/);
});

test('CLI separates a suggested playback from unavailable, invalid and over-budget evidence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'curve-holdout-'));
  try {
    const path = join(dir, 'between.json');
    const plan = join(dir, 'plan.json');
    writeFileSync(plan, JSON.stringify({ fit: train.map((r) => r.ms), holdout: between.map((r) => r.ms) }));
    const run = (samples: unknown, held: unknown, ...flags: string[]) => {
      writeFileSync(path, JSON.stringify(held));
      return spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL('../fixtures/dispatch.mts', import.meta.url)),
          'fit-motion',
          '-',
          '--holdout',
          path,
          ...flags,
        ],
        { encoding: 'utf8', input: JSON.stringify(samples), timeout: 10000 },
      );
    };
    const result = run(train, mutant);
    assert.equal(result.status, 3, result.stderr);
    assert.equal(JSON.parse(result.stdout).holdout.status, 'over-budget');
    assert.equal(run(train, between).status, 0);
    const hints = join(dir, 'keyframes.json');
    writeFileSync(hints, '[50,170,370]');
    const timed = run(train, between, '--keyframes', hints, '--schedule', plan);
    assert.equal(timed.status, 0, timed.stderr);
    assert(JSON.parse(timed.stdout).segments.reasons.includes('measured-keyframes'));
    writeFileSync(hints, '[50,171,370]');
    assert.equal(run(train, between, '--keyframes', hints).status, 1);
    assert.equal(JSON.parse(run(train, between, '--schedule', plan).stdout).holdout.scheduleChecked, true);
    assert.equal(run(train, between.slice(1), '--schedule', plan).status, 1);
    assert.equal(run(train, between.slice(1)).status, 3);
    assert.equal(run(train, train).status, 1);
    assert.equal(
      run(
        train.map((s) => ({ ...s, px: 0 })),
        between,
      ).status,
      2,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every subset of two prescribed clocks needs all planned observations', () => {
  const schedule = { fit: [0, 12, 24, 36], holdout: [4, 8, 16, 20, 28, 32] };
  const subset = (times: number[], bits: number) => times.filter((_, i) => bits & (1 << i)).map((ms) => ({ ms, px: ms }));
  const train = subset(schedule.fit, 15);
  const between = subset(schedule.holdout, 63);
  const sparse = fitMotion(train, { holdout: between.slice(1) });
  assert.equal(sparse.holdout!.status, 'within-budget');
  assert.equal(sparse.holdout!.scheduleChecked, false);
  let checked = 0;
  for (let mask = 0; mask < 1024; mask++) {
    const fit = () =>
      fitMotion(subset(schedule.fit, mask), { holdout: subset(schedule.holdout, mask >> 4), schedule });
    if (mask === 1023) {
      const result = fit();
      assert.equal(result.holdout!.status, 'within-budget');
      assert.equal(result.holdout!.scheduleChecked, true);
      assert.equal(result.acceptanceEligible, false);
    } else assert.throws(fit, /samples|schedule/);
    checked++;
  }
  assert.equal(checked, 1024);
  for (const options of [
    { schedule },
    { holdOut: between },
    { holdout: between, schedule: { fit: schedule.fit } },
    { holdout: between, schedule: { ...schedule, extra: [] } },
    { holdout: between, schedule: { ...schedule, fit: [0, 12, 25, 36] } },
    { holdout: between, schedule: { ...schedule, holdout: [4, 8, 15, 20, 28, 32] } },
  ])
    assert.throws(() => fitMotion(train, options as never), /schedule|holdOut/);
});
