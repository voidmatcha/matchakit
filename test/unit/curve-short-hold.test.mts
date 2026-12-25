import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, sampleCubic, samplePlayback } from '@matchakit/motion-fit';
import type { Insufficient, MotionFit } from '@matchakit/motion-fit';

type Segmented = Exclude<MotionFit['segments'], Insufficient>;

test('short holds on a linear clock use the intersections of the measured legs', () => {
  for (const n of [1, 2, 3]) {
    for (const sign of [-1, 1]) {
      const at = (ms: number) => sign * Math.min(150, Math.max(0, ms - 35), (352 - ms) * 150 / 145);
      const times = [0, 19, 42, 58, 80, 95, 111, 129, 150, 172, ...[192, 196, 200].slice(0, n),
        215, 225, 247, 265, 287, 303, 325, 342, 352];
      const rows = times.map((ms) => ({ ms: ms + 123, px: at(ms) }));
      const fit = fitMotion(rows);
      assert.equal(fit.sampleCount, rows.length);
      assert.equal(fit.acceptanceEligible, false);
      assert.ok((fit.segments as Segmented).reasons.includes('uncertain-hold-edge'));
      assert.equal(fit.validation.status, 'unstable');
      assert.ok(fit.validation.reasons.includes('uncertain-hold-edge'));
      const plan = playback(JSON.parse(JSON.stringify(fit)));
      for (let t = 0; t <= 352; t += 0.5)
        assert.ok(Math.abs(samplePlayback(plan, t) - at(t)) < 0.001);
      const bad = fitMotion(rows, { holdout: [{ ms: 155, px: sign * 4 }, { ms: 320, px: 0 }] });
      assert.deepEqual(bad.segments, fit.segments);
      assert.equal(bad.holdout!.status, 'over-budget');
      assert.ok(!(fitMotion({ samples: rows, pixelStep: 1 }).segments as Segmented).reasons?.includes('estimated-clock-linear'));
    }
  }
});

test('a level beyond the reach of one straight leg does not create a dwell', () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ ms: i * 10, px: i === 12 ? 160 : Math.min(i, 24 - i) * 10 }));
  const fit = fitMotion(rows);
  assert.ok(!(fit.segments as Segmented).reasons?.includes('uncertain-hold-edge'));
  assert.ok(!(fit.segments as Segmented).parts?.some(p => p.selected === 'hold'));
});

test('a measured plateau can bound a missing cubic departure before a staircase', () => {
  const keyframeTimesMs = [500, 750];
  for (const sign of [-1, 1]) {
    for (const near of [[], [150.000008]]) {
      const times = [0, 30, 65, 90, 110, 138, ...near,
        ...Array.from({ length: 15 }, (_, j) => 160 + j * 22),
        500, 535, 590, 700, 749.999995, 750, 750.000005, 790, 860, 950, 1000];
      const at = (t: number) => {
        if (t <= 150) return 0;
        if (t >= 500) return sign * (t >= 750 ? 272 : 250);
        return sign * 250 * sampleCubic((t - 150) / 350, [0.35, 0.32, 0.65, 0.61]);
      };
      const rows = times.map(ms => ({ ms, px: at(ms) }));
      const fit = fitMotion(rows, { keyframeTimesMs });
      assert.equal(fit.sampleCount, rows.length);
      assert.equal(fit.validation.status, 'unstable');
      assert.equal(fit.acceptanceEligible, false);
      const [bracket] = (fit.segments as Segmented).departureBrackets!;
      for (const t of [bracket!.estimatedMs, bracket!.reducedMs]) {
        assert.ok(t > bracket!.before.ms && t < bracket!.after.ms);
        assert.ok(Math.abs(t - 150) < 0.001);
      }
      const plan = playback(fit);
      for (const t of [145, 150, 155, 260, 493, 749.999, 750, 751])
        assert.ok(Math.abs(samplePlayback(plan, t) - at(t)) < 0.001);
      const changed = rows.map(r => r.ms === 110 ? { ...r, px: sign * 2 } : r);
      assert.equal((fitMotion(changed, { keyframeTimesMs }).segments as Segmented).departureBrackets, undefined);
    }
  }
});
