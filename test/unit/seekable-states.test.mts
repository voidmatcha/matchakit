import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStepBoundaries } from '../../examples/seekable-motion/steps.mjs';
import type { Sample } from '#motion-fit/index.js';

type Report = {
  status: string;
  requested: number[];
  observed: unknown[];
  rows?: Sample[];
  sourceBrackets?: { sourceMs: number; leftMs: number; rightMs: number }[];
  limitations: string[];
  acceptanceEligible: boolean;
};

const point = (ms: number) => ({
  ms,
  px: ms < 13 ? 0 : ms < 29 ? 100 : -10,
  subjectKey: 'card',
  readbackMs: ms,
  resolutionMs: 1,
});
const rows = [0, 20, 40].map(point);
const opts = { seekable: true, knownDiscrete: true, measure: point };

test('the schedule isolates both changes and preserves every measured position', async () => {
  const seen: number[] = [];
  const x = (await readStepBoundaries(rows, {
    ...opts,
    measure: async (ms: number) => {
      seen.push(ms);
      return point(ms);
    },
  })) as Report;
  assert.equal(x.status, 'observed');
  assert.deepEqual(x.requested, seen);
  assert.equal(new Set(seen).size, seen.length);
  assert.deepEqual(x.observed, seen.map(point));
  for (const t of [12, 13, 28, 29]) assert.ok(seen.includes(t));
  for (const row of rows) assert.ok(!seen.includes(row.ms));
  assert.deepEqual(rows, [0, 20, 40].map(point));
  assert.equal(x.acceptanceEligible, false);
});

test('blocked or partial acquisition cannot provide a replacement training track', async () => {
  for (const options of [
    { knownDiscrete: false },
    { seekable: false },
    { maxExtraSamples: 1 },
    { reservedTimesMs: [10] },
    { reservedTimesMs: [15] },
    { measure: (ms: number) => ({ ...point(ms), subjectKey: 'changed' }) },
    { measure: (ms: number) => ({ ...point(ms), readbackMs: ms + 1 }) },
    { measure: (ms: number) => ({ ...point(ms), gapBefore: true }) },
    { sourceKeyframeTimesMs: [12.8] },
  ]) {
    const report = (await readStepBoundaries(rows, { ...opts, ...options })) as Report;
    assert.equal(report.status, 'inconclusive');
    assert.equal(report.rows, undefined);
    assert.ok(report.requested.every((t) => !options.reservedTimesMs?.includes(t)));
  }
  await assert.rejects(readStepBoundaries(rows, { ...opts, holdout: rows }));
  await assert.rejects(readStepBoundaries(rows, { ...opts, reservedTimesMs: [20] }));
  await assert.rejects(
    readStepBoundaries(rows, {
      ...opts,
      measure: () => {
        throw Error('seek failed');
      },
    }),
    /seek failed/,
  );
});

test('a complete return is invisible between equal states until an independent marker identifies it', async () => {
  const pulse = (ms: number) => ({ ...point(ms), px: ms >= 4 && ms < 7 ? 1 : 0 });
  const zero = [0, 20, 40].map(pulse);
  const blind = (await readStepBoundaries(zero, { ...opts, measure: pulse })) as Report;
  assert.deepEqual(blind.requested, []);
  assert.ok(blind.limitations.includes('equal-endpoints-can-hide-excursions'));
  const found = (await readStepBoundaries(zero, { ...opts, measure: pulse, sourceKeyframeTimesMs: [4] })) as Report;
  assert.equal(found.rows!.find((r) => r.ms === 6)!.px, 1);
  assert.equal(found.rows!.find((r) => r.ms === 7)!.px, 0);
});

test('fractional markers retain their exact time and request real adjacent readings only by opt-in', async () => {
  for (const t of [12.8, 12.000000000000002]) {
    const settings = { ...opts, bracketSubticks: true, sourceKeyframeTimesMs: [t] };
    const x = (await readStepBoundaries(rows, settings)) as Report;
    assert.equal(x.status, 'observed');
    assert.deepEqual(x.sourceBrackets, [{ sourceMs: t, leftMs: 12, rightMs: 13 }]);
    assert.deepEqual(x.requested.slice(0, 2), [12, 13]);
    assert.ok(!x.requested.includes(t));
    assert.deepEqual(x.observed.slice(0, 2), [point(12), point(13)]);
    assert.ok(x.limitations.includes('unobserved-subtick-motion'));
    for (const guard of [{ reservedTimesMs: [12] }, { reservedTimesMs: [13] }, { maxExtraSamples: 1 }]) {
      const y = (await readStepBoundaries(rows, { ...settings, ...guard })) as Report;
      assert.equal(y.status, 'inconclusive');
      assert.deepEqual(y.requested, []);
      assert.equal(y.rows, undefined);
    }
  }
});

test('clock brackets preserve each marker even when they share a pair of readings', async () => {
  const args = { ...opts, bracketSubticks: true };
  const x = (await readStepBoundaries(rows, { ...args, sourceKeyframeTimesMs: [12, 12.1, 12.2, 13] })) as Report;
  assert.deepEqual(
    x.sourceBrackets!.map((b) => b.sourceMs),
    [12.1, 12.2],
  );
  assert.equal(x.requested.filter((t) => t === 12 || t === 13).length, 2);
  for (const sourceKeyframeTimesMs of [[12.1, 12.1], [12.3, 12.1], [40.1], [-0.1], [NaN], [undefined]]) {
    await assert.rejects(readStepBoundaries(rows, { ...args, sourceKeyframeTimesMs }), RangeError);
  }
  const blocked = (await readStepBoundaries(rows, {
    ...args,
    reservedTimesMs: [12.8],
    sourceKeyframeTimesMs: [12.8],
  })) as Report;
  assert.equal(blocked.status, 'inconclusive');
  assert.deepEqual(blocked.requested, []);
});
