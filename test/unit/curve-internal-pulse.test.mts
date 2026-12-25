import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';
import type { Sample, SeekReading } from '#motion-fit/types.js';

const expectedTimesMs = Array.from({ length: 51 }, (_, i) => i * 20);
const position = (ms: number) => ms < 240 ? ms / 3 : ms < 720 ? 80 : 80 + (ms - 720) / 4;
const run = (
  height: number,
  refineRamps: boolean,
  maxSamples = 400,
  change?: (ms: number) => Partial<SeekReading>,
) => fitSeekableMotion({
  expectedTimesMs, maxSamples, refineRamps,
  measure: (ms) => ({
    ms, px: position(ms) + height * Math.max(0, 1 - Math.abs(ms - 487.5) / 1.7),
    readbackMs: ms, resolutionMs: null, ...change?.(ms),
  }),
});

test('an internal hold may conceal a short return between reserved readings', async () => {
  const base = await run(22, false);
  const clean = await run(0, true);
  const hidden = await run(22, true);
  assert.equal(base.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(hidden.status, 'over-budget');
  assert.deepEqual(hidden.requestsMs.slice(0, base.requestsMs.length), base.requestsMs);
  assert.deepEqual(hidden.requestsMs, clean.requestsMs);
  assert.deepEqual(hidden.training, base.training);
  assert.deepEqual(hidden.fit.segments, base.fit.segments);
  assert.deepEqual(hidden.fit.validation, base.fit.validation);
  assert.deepEqual(hidden.reserved, base.reserved);
  assert.ok(hidden.requestsMs.length <= 400);
  assert.equal(hidden.acquisition.status, 'unknown');
  assert.equal(hidden.fit.holdout.coveredIntervals, hidden.training.length - 1);
  for (const { ms } of base.holdout) assert.ok(hidden.schedule.holdout.includes(ms));
  const ms = hidden.requestsMs[base.requestsMs.length];
  const changed = (row: Partial<Sample>) => run(0, true, 400, (t) => t === ms ? row : {});
  for (const bad of [{ ms: ms + 0.01 }, { gapBefore: true }, { px: NaN }])
    await assert.rejects(changed(bad), RangeError);
  const conflict = await changed({ readbackMs: 0 });
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.equal(conflict.status, 'partial');
});
