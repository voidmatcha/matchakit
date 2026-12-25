import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion, probeMotion, readTrack } from '@matchakit/motion-fit';
import type { Acquisition, Sample, SeekableResult, SeekReading } from '#motion-fit/types.js';

const expectedTimesMs = Array.from({ length: 13 }, (_, i) => i * 10);
function seek(evidence: (ms: number) => Partial<SeekReading>, px = (ms: number) => ms) {
  return fitSeekableMotion({
    expectedTimesMs, maxSamples: 25,
    measure: (ms) => ({ ms, px: px(ms), ...evidence(ms) }),
  });
}

test('a missing native readback cannot erase a known requested spacing conflict', async () => {
  const control = await seek(() => ({}));
  for (const missing of [55, 50, 60]) {
    const evidence = (ms: number) => ({
      readbackMs: ms === missing ? undefined : ms,
      resolutionMs: ms === 55 ? 5.01 : 1,
    });
    const result = await seek(evidence);
    assert.deepEqual(result.requestsMs, control.requestsMs);
    assert.deepEqual(result.acquisition.missingMs, [missing]);
    assert.equal(result.acquisition.readings.length, 24);
    assert.deepEqual(result.acquisition.unresolved, [[50, 55], [55, 60]]);
    assert.equal(result.acquisition.status, 'conflict');
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.fit.holdout.comparison, control.fit.holdout.comparison);
    assert.equal((await seek(evidence, () => 2)).stationary, null);
    assert.equal((await seek(evidence, (ms) => ms + Number(ms === 55))).status, 'over-budget');
    const attach = (r: Sample) => ({ ...r, ...evidence(r.ms) });
    assert.throws(() => fitMotion(result.training.map(attach), {
      holdout: result.holdout.map(attach), schedule: result.schedule,
    }), /clock/);
  }
});

test('missing evidence stays unknown at legal spacing and never supplies native positions', async () => {
  const equal = await seek(() => ({ resolutionMs: 5 }));
  assert.equal(equal.acquisition.status, 'unknown');
  assert.equal(equal.status, 'within-budget');
  assert.deepEqual(equal.acquisition.readings, []);
  assert.deepEqual(equal.acquisition.missingMs, equal.requestsMs);
  const dense = await seek(() => ({ resolutionMs: 6 }));
  assert.equal(dense.acquisition.unresolved.length, 24);
  assert.equal(dense.status, 'partial');
  const probe = await probeMotion({
    expectedTimesMs, maxSamples: 13, maxErrorPx: 0.5, maxErrorRatePxPerMs: 0,
    measure: (ms) => ({ ms, referencePx: 1, candidatePx: 1, resolutionMs: 11 }),
  });
  assert.equal(probe.acquisition.reference.status, 'conflict');
  assert.equal(probe.acquisition.candidate.status, 'conflict');
  assert.equal(probe.bound, null);
});

test('declared minimum spacing is checked exactly even if subtraction rounds up', () => {
  const samples = [Number.MIN_VALUE, 5].map((ms) => ({ ms, px: 2, resolutionMs: 5 }));
  assert.equal(samples[1].ms - samples[0].ms, 5);
  assert.throws(() => readTrack(samples), /clock/);
  samples[0].ms = 0;
  assert.deepEqual(readTrack(samples).samples, samples);
});

test('saved acquisition preserves declared spacing even when only that clock reading is missing', async () => {
  for (const resolutionMs of [5, 5.01]) {
    const result = await seek((ms) => ms === 55
      ? { resolutionMs }
      : { readbackMs: ms, resolutionMs: 1 });
    const { acquisition, training, holdout, schedule } = JSON.parse(JSON.stringify(result)) as SeekableResult;
    assert.deepEqual(acquisition.missingMs, [55]);
    assert.deepEqual(acquisition.missingReadbackResolutions, [{ ms: 55, resolutionMs }]);
    assert.ok(acquisition.readings.every((r) => r.ms !== 55));
    const clocks = new Map([...acquisition.readings, ...acquisition.missingReadbackResolutions!]
      .map((r) => [r.ms, r] as const));
    const attach = ({ ms, px }: Sample) => {
      const { readbackMs, resolutionMs } = clocks.get(ms) as Acquisition['readings'][number];
      return { ms, px, readbackMs, resolutionMs };
    };
    const replay = () => fitMotion(training.map(attach), { holdout: holdout.map(attach), schedule });
    if (resolutionMs > 5) {
      assert.equal(result.status, 'partial');
      assert.throws(replay, /clock/);
    } else {
      const fit = replay();
      assert.equal(fit.acquisition!.status, 'unknown');
      assert.deepEqual(fit.acquisition!.missingReadbackResolutions, acquisition.missingReadbackResolutions);
      assert.equal(fit.holdout!.status, 'within-budget');
    }
  }
});

test('paired acquisition keeps missing resolution evidence on the corresponding side only', async () => {
  const { acquisition } = await probeMotion({
    expectedTimesMs, maxSamples: 13, maxErrorPx: 0.5,
    measure: (ms) => ({
      ms, referencePx: 2, candidatePx: 2, resolutionMs: 2,
      referenceReadbackMs: ms === 30 ? undefined : ms,
      candidateReadbackMs: ms === 70 ? undefined : ms,
    }),
  });
  for (const [side, ms] of [['reference', 30], ['candidate', 70]] as const) {
    assert.deepEqual(acquisition[side].missingReadbackResolutions, [{ ms, resolutionMs: 2 }]);
    assert.equal(acquisition[side].status, 'unknown');
  }
});
