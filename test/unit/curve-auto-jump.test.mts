import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { fitMotion, fitSeekableMotion } from '@matchakit/motion-fit';
import type { SeekableOptions } from '#motion-fit/types.js';

const expectedTimesMs = Array.from({ length: 41 }, (_, i) => 12.125 + 25 * i);
const position = (ms: number) => ms < 173.4821 ? -12 : ms < 510.1237 ? 46 : ms < 804.3027 ? -18 : 20;
const run = (options: Partial<SeekableOptions> = {}, measure: SeekableOptions['measure'] = (ms) => ({ ms, px: position(ms) })) =>
  fitSeekableMotion({ expectedTimesMs, maxSamples: 500, measure, ...options });

test('the default narrows uncertain steps within spare reads and keeps the original checks', async () => {
  const old = await run({ refineJumpTimes: false });
  const result = await run();
  assert.ok(result.fineTimesMs?.length);
  assert.ok(result.requestsMs.length <= Math.floor(old.requestsMs.length * 1.2));
  assert.deepEqual(result.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  assert.deepEqual(result.reserved.timesMs, old.reserved.timesMs);
  for (const row of old.holdout)
    assert.deepEqual(result.holdout[result.schedule.holdout.indexOf(row.ms)], row);
  for (const [i, row] of old.training.entries()) {
    const j = result.schedule.fit.indexOf(row.ms);
    assert.equal(j % 3, i % 3);
    assert.deepEqual(result.training[j], row);
  }
  assert.equal(old.status, 'over-budget');
  assert.equal(result.status, 'within-budget');
  assert.equal(result.fit.validation.status, 'unstable');
  assert.equal(result.acceptanceEligible, false);
  const limited = { maxSamples: 2 * expectedTimesMs.length - 1 };
  assert.deepEqual(await run(limited), await run({ ...limited, refineJumpTimes: false }));
});

test('smooth motion, keyframe hints and unsuitable clocks keep the ordinary acquisition', async () => {
  for (const [options, measure] of [
    [{}, (ms) => ({ ms, px: ms })],
    [{}, (ms) => ({ ms, px: 12 })],
    [{ keyframeTimesMs: [173.4821, 510.1237, 804.3027] }, undefined],
    [{ sourceKeyframeTimesMs: [173.4821, 510.1237, 804.3027] }, undefined],
    [{}, (ms) => ({ ms, px: position(ms), resolutionMs: 0.001 })],
    [{}, (ms) => ({ ms, px: position(ms), readbackMs: Math.round(ms) })],
  ] as [Partial<SeekableOptions>, SeekableOptions['measure']?][]) {
    const old = await run({ ...options, refineJumpTimes: false }, measure);
    assert.deepEqual(await run(options, measure), old);
  }
});

test('a saved schedule reproduces fine timing through the API and CLI', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'seek-jump-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const result = await run({ refineJumpTimes: true });
  const { training, holdout, schedule, fineTimesMs } = JSON.parse(JSON.stringify(result));
  assert.deepEqual(schedule.fineTimesMs, fineTimesMs);
  assert.deepEqual(fitMotion(training, { holdout, schedule }), result.fit);
  assert.deepEqual(fitMotion(training, { holdout, schedule, fineTimesMs }), result.fit);
  assert.throws(() => fitMotion(training, { holdout, schedule, fineTimesMs: [] }), /fineTimesMs/);
  for (const invalid of [null, [0], [fineTimesMs[0], fineTimesMs[0]], [holdout[0].ms]]) {
    assert.throws(() => fitMotion(training, { holdout, schedule: { ...schedule, fineTimesMs: invalid } }), /fineTimesMs/);
  }
  for (const [name, value] of Object.entries({ training, holdout, schedule }))
    writeFileSync(join(path, name), JSON.stringify(value));
  const cli = fileURLToPath(new URL('../fixtures/cli.mts', import.meta.url));
  const child = spawnSync(process.execPath, [
    cli, '--motion', '--holdout', join(path, 'holdout'), '--schedule', join(path, 'schedule'), join(path, 'training'),
  ], { encoding: 'utf8' });
  assert.equal(result.status, 'over-budget');
  assert.equal(child.status, 3, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), JSON.parse(JSON.stringify(result.fit)));
});

test('the jump policy is fixed before the first asynchronous measurement', async () => {
  const options: SeekableOptions = {
    expectedTimesMs, maxSamples: 500, refineJumpTimes: false,
    measure(ms) {
      delete options.refineJumpTimes;
      return { ms, px: position(ms) };
    },
  };
  const first = await fitSeekableMotion(options);
  assert.equal(first.fineTimesMs, undefined);
  assert.deepEqual(first, await run({ refineJumpTimes: false }));
  assert.deepEqual(await fitSeekableMotion(options), await run());
});
