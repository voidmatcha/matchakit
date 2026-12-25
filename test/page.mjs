// Exercise the installed libraries on rendered DOM samples from an offline page.
import assert from 'node:assert/strict';
import { assertMotion, compareMotion } from '@matchakit/motion-fit';
import { compareTimedMotion, planTimingReads } from '@matchakit/motion-fit/timing';
import { inspectCapture } from '@matchakit/capture-ready';

export async function checkPage(page) {
  await page.setContent(
    '<style>body{margin:0}div{width:24px;height:24px;background:blue}</style><div id="ref"></div><div id="copy"></div>',
  );
  const capture = () => inspectCapture(page, { selector: '#copy' });
  assert.equal((await capture()).status, 'clear');
  await page.evaluate(() =>
    (() => {
      const el = document.querySelector('#copy');
      el.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(120px)' }], {
        duration: 400,
        iterations: Infinity,
      });
    })(),
  );
  const running = await capture();
  assert.equal(running.status, 'blocked');
  assert(running.reasons.includes('active-animation'));
  const times = Array.from({ length: 21 }, (_, i) => i * 20);
  const captureTracks = (times) =>
    page.evaluate(
      (times) =>
        (() => {
          document.getAnimations().forEach((a) => a.cancel());
          // Use the browser compositor's requested time, with a separate DOM read for each subject.
          const measure = (id, duration, schedule = times) => {
            const el = document.querySelector(id);
            const anim = el.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(120px)' }], {
              duration,
              fill: 'both',
              easing: 'ease-in-out',
            });
            anim.pause();
            const samples = schedule.map((ms) => {
              anim.currentTime = ms;
              return {
                ms,
                readbackMs: anim.currentTime,
                px: el.getBoundingClientRect().left,
                subjectKey: 'card',
              };
            });
            anim.cancel();
            return samples;
          };
          return {
            sparseRef: measure('#ref', 320, [0, 40, 80]),
            sparseRepeat: measure('#ref', 320, [0, 40, 80]),
            sparseCopy: measure('#copy', 320, [0, 20, 60, 80]),
            reference: measure('#ref', 320),
            repeat: measure('#ref', 320),
            copy: measure('#copy', 320),
            slow: measure('#copy', 400),
          };
        })(),
      times,
    );
  const tracks = await captureTracks(times);
  const options = { expectedTimesMs: times, maxGapMs: 20, maxErrorPx: 0.5 };
  assertMotion(tracks.reference, tracks.copy, options);
  assert.throws(() => assertMotion(tracks.reference, tracks.slow, options), { name: 'MotionAssertionError' });
  const slower = compareMotion(tracks.reference, tracks.slow);
  assert.equal(slower.endErrorPx, 0);
  // Both transitions cover the same distance over the entire window.
  // Keep all intermediate browser readbacks, even with only two targets.
  const trace = (id, readings = tracks) => ({
    id,
    width: page.viewportSize().width,
    height: page.viewportSize().height,
    subjectKey: 'card',
    unit: 'px',
    inputMs: 0,
    frames: readings[id].map(({ readbackMs, px }) => ({ ms: readbackMs, value: px })),
  });
  // Same underlying CSS easing, independently observed on staggered grids.
  const advice = planTimingReads(
    {
      ref: trace('sparseRef'),
      repeat: trace('sparseRepeat'),
      impl: trace('sparseCopy'),
    },
    { clock: 'input', targetsMs: [0, 80], maxGapMs: 45, limits: { position: 0.5, speed: 1, path: 1 } },
  );
  assert.equal(advice.report.status, 'different');
  assert.equal(advice.report.pairs['ref-impl'].positionEvidence.direct.maximum, 0);
  assert.equal(advice.status, 'requested');
  assert.deepEqual(
    advice.requests.map((row) => row.ms).sort((a, b) => a - b),
    [20, 40, 60],
  );
  // Re-seek every subject and use the actual readback clock. Keep the
  // original discrepancy even when fresh measurements resolve it.
  const schedule = [0, ...advice.requests.map((row) => row.ms), 80].sort((a, b) => a - b);
  const fresh = await captureTracks(schedule);
  const verified = compareTimedMotion(
    {
      ref: trace('reference', fresh),
      repeat: trace('repeat', fresh),
      impl: trace('copy', fresh),
    },
    advice.report.plan,
  );
  assert.equal(verified.status, 'within-limits');
  assert.equal(verified.pairs['ref-impl'].positionEvidence.direct.compared, 5);
  assert.equal(verified.pairs['ref-impl'].positionEvidence.interpolated.compared, 0);
  assert.equal(advice.report.status, 'different');
  const inspect = (id) =>
    compareTimedMotion(
      {
        ref: trace('reference'),
        repeat: trace('repeat'),
        impl: trace(id),
      },
      { clock: 'input', targetsMs: [0, 400], maxGapMs: 21, limits: { position: 0.5, speed: 1, path: 0.5 } },
    );
  assert.equal(inspect('copy').status, 'within-limits');
  const delayed = inspect('slow');
  assert.equal(delayed.status, 'different');
  const pair = delayed.pairs['ref-impl'];
  assert.equal(pair.position.maximum, 0);
  assert.equal(pair.interior.maximum, slower.maxErrorPx);
  assert.equal(pair.interior.bothObserved, 19);
  assert.equal(pair.positionEvidence.direct.compared, 21);
  assert.equal(pair.positionEvidence.direct.worstMs, slower.worstMs);
  assert.equal(pair.positionEvidence.interpolated.maximum, null);
  assert(slower.maxErrorPx > 10);
  assert.equal((await capture()).status, 'clear');
  return {
    sampleCount: times.length,
    running: running.status,
    matchingPx: compareMotion(tracks.reference, tracks.copy).maxErrorPx,
    delayedPeakPx: slower.maxErrorPx,
    delayedEndPx: slower.endErrorPx,
    interiorPeakPx: pair.interior.maximum,
    interpolationOnlyPx: advice.report.pairs['ref-impl'].positionEvidence.interpolated.maximum,
    followUpMs: advice.requests.map((row) => row.ms),
    freshDirectPx: verified.pairs['ref-impl'].positionEvidence.direct.maximum,
    worstMs: slower.worstMs,
  };
}
