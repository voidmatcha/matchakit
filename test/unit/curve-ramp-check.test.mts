import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { SeekableOptions, SeekReading } from '@matchakit/motion-fit';
import type { rampChecks as RampChecks } from '#motion-fit/refinement.js';

type Segments = Parameters<typeof RampChecks>[0];

const expectedTimesMs = Array.from({ length: 24 }, (_, i) => i * 20);
for (let i = 0; i < 5; i++)
  for (const offset of [15, 35, 55]) expectedTimesMs.push(480 + i * 70 + offset);
expectedTimesMs.push(830);
function sample(
  pulse: boolean,
  options: Partial<SeekableOptions> = {},
  evidence: (ms: number) => Partial<SeekReading> = () => ({}),
) {
  return fitSeekableMotion({
    expectedTimesMs, maxSamples: 420, refineRamps: true, ...options,
    measure(ms) {
      let px = Math.min(ms, 480) / 3;
      for (const center of [550, 620, 690, 760])
        px += 24 * Math.max(0, Math.min(1, (ms - center) / 13 + 0.5));
      if (pulse) px += 4 * Math.max(0, 1 - Math.abs(ms - 622.5) / 0.8);
      return { ms, px, readbackMs: ms, resolutionMs: null, ...evidence(ms) };
    },
  });
}

test('ramp checks expose an excursion inside a straight leg without fitting its position', async () => {
  const plain = await sample(true, { refineRamps: false });
  const clean = await sample(false);
  const pulse = await sample(true);
  assert.equal(plain.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(pulse.status, 'over-budget');
  assert.deepEqual(clean.requestsMs, pulse.requestsMs);
  assert.deepEqual(plain.requestsMs, pulse.requestsMs.slice(0, plain.requestsMs.length));
  assert.deepEqual(plain.training, pulse.training);
  assert.deepEqual(plain.fit.validation, pulse.fit.validation);
  assert.deepEqual(plain.fit.segments, pulse.fit.segments);
  assert.deepEqual(plain.reserved, pulse.reserved);
  assert.ok(plain.holdout.every(({ ms }) => pulse.schedule.holdout.includes(ms)));
  const { training, holdout, schedule } = pulse;
  assert.deepEqual(fitMotion(training, { holdout, schedule }), pulse.fit);
  const plan = playback(pulse.fit);
  assert.ok(holdout.some(({ ms, px }) => Math.abs(px - samplePlayback(plan, ms)) > 0.5));
});

test('an explicit ramp check respects the remaining budget and clock separation', async () => {
  const plain = await sample(false, { refineRamps: false });
  const maxSamples = plain.requestsMs.length + 1;
  const result = await sample(false, { maxSamples });
  assert.equal(result.requestsMs.length, maxSamples);
  assert.deepEqual(result.requestsMs.slice(0, -1), plain.requestsMs);
  const times = result.requestsMs.toSorted((a, b) => a - b);
  assert.ok(times.slice(1).every((t, i) => t - times[i] > 1e-6));
});

test('both straight leg solvers support disjoint ramp checks without probing holds or curves', async () => {
  const { rampChecks } = await import('#motion-fit/refinement.js');
  const hold = { selected: 'hold' };
  const leg = {
    selected: 'linear', startMs: 11, durationMs: 8, fromPx: 5, toPx: -5,
    linear: { stops: [[0, 0], [1, 1]] },
  };
  const clock = [0, 10, 12, 18, 20];
  for (const reason of ['estimated-clock-linear', 'independent-leg-easing']) {
    const segments = { reasons: ['estimated-keyframes', reason], parts: [hold, leg, hold] };
    const times = rampChecks(segments as Segments, clock, 3, 0.5);
    assert.deepEqual(times, [15, 13.5, 16.5]);
    assert.deepEqual(rampChecks(segments as Segments, clock, 0, 0.5), []);
    const curve = { ...leg, linear: { stops: [[0, 0], [0.5, 0.9], [1, 1]] } };
    assert.deepEqual(rampChecks({ ...segments, parts: [hold, curve, hold] } as Segments, clock, 3, 0.5), []);
    assert.deepEqual(rampChecks({ ...segments, parts: [hold, leg] } as Segments, clock, 3, 0.5), []);
  }
});

test('coarse and conflicting clocks do not authorize extra ramp diagnostics', async () => {
  for (const [evidence, status, result] of [
    [() => ({ resolutionMs: 0.1 }), 'separated', 'within-budget'],
    [(ms: number) => ({ readbackMs: Math.floor(ms) }), 'conflict', 'partial'],
  ] as [(ms: number) => Partial<SeekReading>, string, string][]) {
    const earlier = await sample(false, { refineRamps: false }, evidence);
    const explicit = await sample(false, { refineRamps: true }, evidence);
    assert.deepEqual(explicit.requestsMs, earlier.requestsMs);
    assert.equal(explicit.acquisition.status, status);
    assert.equal(explicit.status, result);
  }
});

test('reject an invalid late ramp check even if the fitted samples all agree', async () => {
  const earlier = await sample(false, { refineRamps: false });
  const old = new Set(earlier.requestsMs);
  await assert.rejects(sample(false, {}, (ms: number) => old.has(ms) ? {} : { gapBefore: true }),
    /Invalid position/);
});
