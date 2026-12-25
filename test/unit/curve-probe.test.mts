import test from 'node:test';
import assert from 'node:assert/strict';
import { probeMotion, keyframeTimes } from '#motion-fit/probe.js';
import { compareMotion } from '#motion-fit/compare.js';
import type { ProbeResult } from '#motion-fit/types.js';

type Conditional = Extract<NonNullable<ProbeResult['bound']>, { status: 'conditional' }>;

const stationary = (ms: number) => ({ ms, referencePx: 0, candidatePx: 0 });
const base = { expectedTimesMs: [0, 20, 40], maxSamples: 5, maxErrorPx: 0.5, measure: stationary };

test('seed clock and landmark hints are snapshotted and measured serially, with all evidence retained', async () => {
  const seeds = [...base.expectedTimesMs],
    hints = [20, 0, 37, 37, 60];
  const calls: number[] = [];
  let busy = false;
  const result = await probeMotion({
    ...base,
    expectedTimesMs: seeds,
    keyframeTimesMs: hints,
    async measure(ms: number) {
      assert.equal(busy, false);
      busy = true;
      calls.push(ms);
      seeds.fill(1);
      hints.fill(0);
      await Promise.resolve();
      busy = false;
      return { ...stationary(ms), candidatePx: ms === 37 ? 2 : 0 };
    },
  });
  assert.deepEqual(result.requestsMs, calls);
  assert.deepEqual(result.seedTimesMs, [0, 20, 40]);
  assert.deepEqual(result.keyframeProbesMs, [37]);
  assert.deepEqual(calls.slice(0, 4), [0, 20, 40, 37]);
  assert.equal(new Set(calls).size, 5);
  assert.equal(result.comparison.worstMs, 37);
  assert.equal(result.status, 'over-budget');
  assert.equal(result.stopReason, 'sample-limit');
  assert.equal(result.acceptanceEligible, false);
  assert.equal(result.diagnosticOnly, true);
  assert.deepEqual(
    result.comparison,
    compareMotion(
      result.samples.map(({ ms, referencePx: px }) => ({ ms, px })),
      result.samples.map(({ ms, candidatePx: px }) => ({ ms, px })),
    ),
  );
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('a measured residual steers a later probe and an unobserved pulse stays unverified', async () => {
  const seeded = { ...base, expectedTimesMs: [0, 16, 32, 48], maxSamples: 6 };
  const hidden = (ms: number) => ({ ...stationary(ms), candidatePx: ms === 44 ? 1 : 0 });
  const a = await probeMotion({ ...seeded, measure: hidden });
  assert.equal(a.status, 'no-miss-observed');
  assert.equal(a.bound, null);
  const b = await probeMotion({
    ...seeded,
    measure: (ms) => (ms === 48 ? { ...stationary(ms), candidatePx: 0.5 } : hidden(ms)),
  });
  assert.deepEqual(b.requestsMs, [0, 16, 32, 48, 40, 44]);
  assert.equal(b.status, 'over-budget');
  assert.equal(b.comparison.worstMs, 44);
});

test('an external growth bound supports an inclusive early stop only for resolved gaps', async () => {
  const rate = { ...base, maxSamples: 25, maxErrorRatePxPerMs: 0.125 };
  const r = await probeMotion(rate);
  assert.equal(r.stopReason, 'conditional-bound');
  assert.equal((r.bound as Conditional).status, 'conditional');
  assert.equal((r.bound as Conditional).unresolvedIntervals, 0);
  assert.equal(r.comparison.sampleCount, 9);
  const unresolved = await probeMotion({ ...rate, maxSamples: 4 });
  assert.equal((unresolved.bound as Conditional).unresolvedIntervals, 3);
  assert.deepEqual((unresolved.bound as Conditional).worstIntervalMs, [20, 40]);
  assert.equal(unresolved.stopReason, 'sample-limit');
  const inclusive = await probeMotion({ ...rate, expectedTimesMs: [0, 8] });
  assert.equal(inclusive.comparison.sampleCount, 2);
  const oneUlpExcess = await probeMotion({ ...rate, expectedTimesMs: [0, 8 + 2 ** -49] });
  assert.equal(oneUlpExcess.comparison.sampleCount, 3);
});

test('rank by both endpoint errors with a growth bound; reject contradicted bounds after splitting', async () => {
  const plan = { ...base, maxErrorRatePxPerMs: 0.125, maxSamples: 4 };
  const r = await probeMotion({
    ...plan,
    measure: (ms) => ({ ...stationary(ms), candidatePx: ms === 40 ? 0.5 : 0 }),
  });
  assert.deepEqual(r.requestsMs, [0, 20, 40, 30]);
  const bad = await probeMotion({
    ...plan,
    maxSamples: 7,
    measure: (ms) => ({ ...stationary(ms), candidatePx: ms === 10 ? 2 : 0 }),
  });
  assert.deepEqual(bad.bound, { status: 'contradicted', maxErrorRatePxPerMs: 0.125, intervalMs: [0, 10] });
  assert.equal(bad.status, 'over-budget');
  assert.equal(bad.comparison.sampleCount, 7);
  const constant = await probeMotion({
    ...plan,
    maxErrorRatePxPerMs: 0,
    measure: (ms) => ({ ...stationary(ms), candidatePx: 0.5 }),
  });
  assert.equal(constant.stopReason, 'conditional-bound');
  assert.equal(constant.status, 'no-miss-observed');
});

test('adjacent timestamps cannot fabricate samples or support an unresolved bound', async () => {
  for (const [l, r] of [
    [0, Number.MIN_VALUE],
    [1, 1 + Number.EPSILON],
  ]) {
    const result = await probeMotion({
      ...base,
      expectedTimesMs: [l, r],
      maxErrorRatePxPerMs: Number.MIN_VALUE,
      maxErrorPx: 0,
    });
    assert.equal(result.stopReason, 'resolution-limit');
    assert.equal((result.bound as Conditional).unresolvedIntervals, 1);
    assert.equal(result.comparison.sampleCount, 2);
  }
  const huge = await probeMotion({
    ...base,
    expectedTimesMs: [0, Number.MAX_VALUE],
    maxErrorRatePxPerMs: Number.MAX_VALUE,
  });
  assert.equal((huge.bound as Conditional).unresolvedIntervals, 4);
  assert.equal(huge.comparison.sampleCount, 5);
});

test('reject invalid options and clocks before measurement, reject failed or shifted observations', async () => {
  let calls = 0;
  for (const bad of [
    { expectedTimesMs: [0, 0] },
    { expectedTimesMs: [0, 20, , 40] },
    { expectedTimesMs: [-1, 2] },
    { expectedTimesMs: [1, Infinity] },
    { maxSamples: 2 },
    { maxSamples: 4097 },
    { maxSamples: 5.1 },
    { maxErrorPx: NaN },
    { maxErrorRatePxPerMs: -1 },
    { keyframeTimesMs: [-1] },
    { keyframeTimesMs: null },
    { keyframeTimesMs: [NaN] },
    { keyframeTimesMs: Array(4097).fill(0) },
    { unknown: true },
    { measure: null },
  ])
    await assert.rejects(
      probeMotion({
        ...base,
        measure(ms: number) {
          calls++;
          return stationary(ms);
        },
        ...bad,
      } as never),
    );
  assert.equal(calls, 0);
  for (const bad of [
    null,
    {},
    { ms: 3 },
    { referencePx: NaN },
    { candidatePx: Infinity },
    { gapBefore: true },
    { reason: 'lost' },
    { referencePx: Number.MAX_VALUE, candidatePx: -Number.MAX_VALUE },
  ]) {
    await assert.rejects(
      probeMotion({
        ...base,
        measure: (ms) =>
          ms === 10
            ? ((bad && Object.keys(bad).length ? { ...stationary(ms), ...bad } : bad) as never)
            : stationary(ms),
      }),
    );
  }
  await assert.rejects(
    probeMotion({
      ...base,
      measure: async (ms) => {
        if (ms === 10) throw Error('seek failed');
        return stationary(ms);
      },
    }),
    /seek failed/,
  );
});

test('use timing alone for supported clocks and budget distinct keyframes across the recording', async () => {
  const timing = {
    delay: 5,
    duration: 40,
    direction: 'normal',
    easing: 'linear',
    iterations: 1,
    iterationStart: 0,
  };
  const item = (override: Record<string, unknown>) => ({
    timing: { ...timing, ...override },
    keyframes: [0, 0.25, 1, null].map((computedOffset) => ({
      computedOffset,
      get values() {
        throw Error('read positions');
      },
    })),
  });
  assert.deepEqual(
    keyframeTimes([item({}), item({ direction: 'reverse' }), item({ delay: -5 })]),
    [5, 15, 35, 45],
  );
  for (const override of [
    { duration: 'auto' },
    { iterations: 2 },
    { easing: 'ease' },
    { iterationStart: 1 },
    { delay: null },
  ])
    assert.deepEqual(keyframeTimes([item(override)]), []);
  const guided = await probeMotion({
    ...base,
    maxSamples: 7,
    keyframeTimesMs: [0, 10, 5, 15, 20, 25, 30, 35, 40, 55, 10],
  });
  assert.deepEqual(guided.keyframeProbesMs, [10, 30]);
  assert.deepEqual(guided.unmeasuredKeyframesMs, [25, 35]);
  assert.equal(guided.comparison.sampleCount, 7);
  assert.equal(guided.bound, null);
});
