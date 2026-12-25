import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';
import type { Insufficient, MotionFit, StepsFit } from '@matchakit/motion-fit';

type Clip = MotionFit & { steps: Exclude<StepsFit, Insufficient> & { sourceCutsMs?: number[] } };

const steps = (count: number, durationMs = 0.613) =>
  ({
  selected: 'steps', startMs: 0, durationMs, fromPx: 12, toPx: -108,
  steps: { status: 'approximation', css: 'steps(' + count + ', end)', count },
  }) as Clip;

test('an explicit terminal set owns only the exact ending instant', () => {
  for (const count of [1, 3, 8]) {
    const report = steps(count);
    const end = report.durationMs;
    const original = playback(report);
    const plan = playback(report, { terminalSet: true });
    assert.equal(original.parts.length, 1);
    assert.equal(plan.durationMs, end);
    assert.equal(plan.parts.length, 2);
    const [first, last] = plan.parts;
    assert.equal(first.motion.duration, end / 1000);
    assert.equal(first.jumpToPx, report.toPx);
    assert.equal(first.toPx, report.toPx + 120 / count);
    assert.equal(last.offsetMs, end);
    assert.equal(last.fromPx, report.toPx);
    assert.equal(last.toPx, report.toPx);
    assert.equal(last.motion.duration, 0);
    assert.equal(last.gsap.duration, 0);
    assert.equal(samplePlayback(plan, end), report.toPx);
    for (let i = 1; i <= count; i++) {
      const t = end * (i / count);
      for (const ms of [t - 0.000001, t])
        assert.equal(samplePlayback(plan, ms), samplePlayback(original, ms));
    }
  }
});

test('calibrated fractional cuts and a measured early completion keep their clocks', () => {
  const part = steps(4);
  const end = part.durationMs;
  part.steps.sourceCutsMs = [end / 4, end / 2, 3 * end / 4];
  const clip = { ...part, selected: 'segments', segments: { status: 'segmented', parts: [part] } };
  const plan = playback(clip as never, { terminalSet: true });
  assert.deepEqual(plan.parts.map((p) => p.offsetMs), [0, ...part.steps.sourceCutsMs, end]);
  assert.equal(samplePlayback(plan, end - 1e-9), -78);
  assert.equal(samplePlayback(plan, end), -108);
  const early = end - 0.0007;
  const measured = playback({ ...clip, sourceCompletionMs: early } as never, { terminalSet: true });
  assert.equal(measured.parts.at(-1)!.offsetMs, early);
  assert.equal(samplePlayback(measured, early - 1e-9), -78);
  assert.equal(samplePlayback(measured, early), -108);
});

test('terminal set is explicit and never repairs malformed motion', () => {
  for (const options of [{ terminalSet: 1 }, { terminalSet: null }, { setTerminal: true }])
    assert.throws(() => playback(steps(2), options as never));
  for (const css of ['steps(0, end)', 'steps(1, start)', 'steps(2, end) extra'])
    assert.throws(() => playback({ ...steps(2), steps: { css } } as never, { terminalSet: true }));
  const held = { ...steps(2), steps: { css: 'steps(2, jump-none)' } };
  assert.equal(playback(held as Clip, { terminalSet: true }).parts.length, 1);
});
