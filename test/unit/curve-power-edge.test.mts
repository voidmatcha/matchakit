import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { SeekableResult } from '@matchakit/motion-fit';

type Probe = NonNullable<SeekableResult['holdBoundaryProbes']>[number];

for (const reverse of [false, true]) {
  test('an abrupt power easing can hide beside a hold on a ' + (reverse ? 'reversed' : 'forward') + ' clock', async () => {
    const origin = 25.25;
    const expectedTimesMs = Array.from({ length: 31 }, (_, j) => origin + 25 * j);
    const at = origin + (reverse ? 173 : 577);
    const value = (ms: number) => {
      const elapsed = ms - origin;
      const distance = 577 - (reverse ? 750 - elapsed : elapsed);
      return 500 * (1 - Math.max(0, Math.min(1, distance / 480)) ** 0.75);
    };
    const run = (maxSamples: number) => fitSeekableMotion({
      expectedTimesMs,
      maxSamples,
      measure: (ms) => ({ ms, px: value(ms) }),
    });
    const limited = await run(65);
    const full = await run(85);
    const plan = playback(full.fit);
    assert.ok(Math.abs(samplePlayback(plan, at - origin) - value(at)) > 0.5);
    assert.equal(full.status, 'over-budget');
    assert.ok(full.holdout.some((r) => Math.abs(r.ms - at) < 1e-6));
    assert.deepEqual(full.training, limited.training);
    assert.deepEqual(full.reserved, limited.reserved);
    assert.deepEqual(full.fit.validation, limited.fit.validation);
    assert.deepEqual(full.requestsMs.slice(0, limited.requestsMs.length), limited.requestsMs);
    assert.ok(full.requestsMs.length <= 85);
  });
}

test('a stable fold can still leave a steep stop unchecked when the budget runs out', async () => {
  const expectedTimesMs = Array.from({ length: 46 }, (_, i) => (i * 654.75) / 45);
  const value = (ms: number) => -560 * (1 - Math.max(0, Math.min(1, (559.2 - ms) / 432.6)) ** 0.68);
  const run = (maxSamples: number) =>
    fitSeekableMotion({ expectedTimesMs, maxSamples, measure: (ms) => ({ ms, px: value(ms) }) });
  const limited = await run(91);
  const full = await run(96);
  assert.equal(limited.fit.validation.status, 'stable');
  assert.equal(limited.status, 'within-budget');
  assert.equal(limited.requestsMs.length, 91);
  const [probe] = limited.holdBoundaryProbes as [Probe];
  assert.equal(probe.status, 'budget');
  assert.equal(probe.edge, 'end');
  assert.equal(probe.method, 'power');
  assert.ok(Math.abs(probe.ms - 559.2) < 1e-6);
  assert.ok(!limited.requestsMs.includes(probe.ms));
  assert.deepEqual(full.holdBoundaryProbes, [{ ...probe, status: 'measured' }]);
  assert.equal(full.requestsMs.at(-1), probe.ms);
  assert.equal(full.fit.holdout.comparison!.worstMs, probe.ms);
  assert.equal(full.status, 'over-budget');
  assert.deepEqual(full.fit.validation, limited.fit.validation);
  assert.equal(full.acceptanceEligible, false);
});

test('a crossing near a reserved midpoint is never rounded onto that reading', async () => {
  const expectedTimesMs = Array.from({ length: 31 }, (_, i) => i * 25);
  for (const delta of [0.0000005, 0.000002]) {
    const at = 562.5 + delta;
    const result = await fitSeekableMotion({
      expectedTimesMs,
      maxSamples: 85,
      measure: (ms) => ({
        ms,
        px: 500 * (1 - Math.max(0, Math.min(1, (at - ms) / 480)) ** 0.75),
      }),
    });
    const [probe] = result.holdBoundaryProbes as [Probe];
    const measured = delta > 1e-6;
    assert.equal(probe.status, measured ? 'measured' : 'resolution');
    assert.ok(Math.abs(probe.ms - at) < 1e-9);
    assert.notEqual(probe.ms, 562.5);
    assert.ok(result.reserved.timesMs.includes(562.5));
    assert.equal(result.requestsMs.includes(probe.ms), measured);
    assert.equal(result.schedule.holdout.includes(probe.ms), measured);
    assert.ok(result.holdout.some(({ ms }) => ms === 562.5));
  }
});
