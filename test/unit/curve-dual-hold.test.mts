import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { Insufficient, MotionFit } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;

const offsets = [0, 0.2, 0.6, 0.8, 1];
const sourceClock = { durationMs: 1000, delayMs: 0, offsets, progress: offsets };
const times = [
  0, 48, 95, 144, 172, 193, 200.013, 211, 259, 282, 313, 341, 409, 423, 477, 509, 547, 581, 599.98,
  604, 629, 665, 729, 780, 799.998, 800, 800.002, 853, 910, 980, 999.998, 1000,
];
function position(ms: number) {
  if (ms <= 200) return 0;
  if (ms >= 600) return ms < 800 ? 240 : ms < 1000 ? 280 : 320;
  return 240 * sampleCubic((ms - 200) / 400, [0.22, 0.36, 0.77, 0.53]);
}

test('a cubic between two missing source markers predicts both adjacent levels', () => {
  for (const sign of [1, -1]) {
    const rows = times.map((ms) => ({ ms, px: sign * position(ms) }));
    const fit = fitMotion(rows, { sourceClock });
    assert.deepEqual(fit.sourceTiming!.estimates.map((e) => e.ms), [200, 600]);
    assert.equal(fit.selectionReason, 'estimated-keyframes');
    assert.equal(fit.sampleCount, rows.length);
    assert.equal((fit.segments as Segmented).jumpBrackets![0]!.before.ms, 799.998);
    assert.equal((fit.segments as Segmented).jumpBrackets![0]!.after.ms, 800);
    assert.ok(fit.sourceTiming!.validation.reasons.includes('estimated-source-position'));
    assert.equal(fit.sourceTiming!.validation.status, 'unstable');
    assert.equal(fit.acceptanceEligible, false);
    const plan = playback(JSON.parse(JSON.stringify(fit)));
    for (const ms of [235, 561, 799.998, 800])
      assert.ok(Math.abs(samplePlayback(plan, ms) - sign * position(ms)) < 0.001);
  }
});

test('one conflicting plateau rules out the joint estimate', () => {
  for (const side of [(t: number) => t < 200, (t: number) => t > 600]) {
    const rows = times.map((ms) => ({ ms, px: position(ms) + (side(ms) ? 6 : 0) }));
    assert.deepEqual(fitMotion(rows, { sourceClock }).sourceTiming!.estimates, []);
  }
});

test('the interior needs eight measured points and a separate gap at each edge', () => {
  const rows = times.map((ms) => ({ ms, px: position(ms) }));
  const sparse = rows.filter(({ ms }) => ms <= 200 || ms >= 600 ||
    [200.013, 259, 313, 409, 477, 547, 599.98].includes(ms));
  assert.deepEqual(fitMotion(sparse, { sourceClock }).sourceTiming!.estimates, []);
  const crowded = [0, 0.199, 0.2, 0.8, 1];
  const other = { ...sourceClock, offsets: crowded, progress: crowded };
  assert.deepEqual(fitMotion(rows, { sourceClock: other }).sourceTiming!.estimates, []);
});
