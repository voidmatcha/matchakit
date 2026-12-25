import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';

const times = [0, 57, 57.001, 57.002, 103], levels = [5, 5, -43, 5, 5];
const parts = times.slice(1).map((t, i) => ({
  startMs: times[i], durationMs: t - times[i], fromPx: levels[i], toPx: levels[i + 1],
  ...(i === 0 || i === 3 ? { selected: 'hold', hold: { css: 'linear' } } :
    { selected: 'linear', linear: { status: 'approximation', css: 'linear(0 0%, 1 100%)' } }),
}));
const report = { startMs: 0, durationMs: 103, fromPx: 5, toPx: 5, selected: 'segments',
  segments: { status: 'segmented', reasons: ['estimated-clock-linear'], parts } };

test('the easing of a brief return reaches its peak and comes back to zero', () => {
  const plan = playback(report);
  assert.equal(plan.parts.length, 3);
  const middle = plan.parts[1];
  assert.equal(middle.motion.ease(0), 0);
  assert.equal(middle.gsap.ease(1), 0);
  assert.equal(middle.toPx, -43);
  for (const [ms, value] of [[56, 5], [57, 5], [57.0005, -19], [57.001, -43], [57.0015, -19], [57.002, 5], [60, 5]])
    assert.ok(Math.abs(samplePlayback(plan, ms) - value) < 1e-6);
});

test('an arbitrary input easing must still reach its reported endpoint', () => {
  const altered = structuredClone(report);
  altered.segments.parts[1].linear.css = 'linear(0 0%, 1 50%, 0 100%)';
  assert.throws(() => playback(altered), /linear endpoints/);
});

test('a compact pair of held edges can also share the peak', () => {
  const linear = (css) => ({ status: 'approximation', css });
  const up = { selected: 'linear', startMs: 0, durationMs: 100, fromPx: 7, toPx: 57,
    linear: linear('linear(0 0%, 0 99.999%, 1 100%)') };
  const down = { selected: 'linear', startMs: 100, durationMs: 100, fromPx: 57, toPx: 7,
    linear: linear('linear(0 0%, 1 0.002%, 1 100%)') };
  const clip = { startMs: 0, durationMs: 200, fromPx: 7, toPx: 7, selected: 'segments',
    segments: { status: 'segmented', reasons: ['directional-reversal'], parts: [up, down] } };
  const plan = playback(clip);
  assert.equal(plan.parts.length, 3);
  for (const [ms, value] of [[99.998, 7], [99.9995, 32], [100, 57], [100.001, 32], [100.003, 7]])
    assert.ok(Math.abs(samplePlayback(plan, ms) - value) < 1e-6);
  up.durationMs -= 0.00001;
  assert.throws(() => playback(clip), /gap/);
});

function windows(origin) {
  const part = (startMs, fromPx, toPx, css) => ({
    startMs, durationMs: 100, fromPx, toPx, selected: 'windowed', windowed: { status: 'ambiguous', css },
  });
  const up = part(origin, 5, 75, 'linear(0 0%, 0 99.999998%, 1 100%)');
  const down = part(origin + 100, 75, 5, 'linear(0 0%, 1 0.0000024%, 1 100%)');
  return { startMs: origin, durationMs: 200, fromPx: 5, toPx: 5, selected: 'segments',
    segments: { status: 'segmented', reasons: ['directional-reversal'], parts: [up, down] } };
}

test('compact windows preserve short legs without rounding through an absolute origin', () => {
  const local = playback(windows(0));
  assert.equal(local.parts.length, 3);
  const large = windows(2 ** 30);
  for (const kind of ['windowed', 'linear']) {
    for (const part of large.segments.parts) {
      part.selected = kind;
      part.linear = { status: 'approximation', css: part.windowed.css };
    }
    const plan = playback(large);
    for (const t of [99.999998, 99.999999, 100, 100.0000012, 100.0000024])
      assert.ok(Math.abs(samplePlayback(plan, t) - samplePlayback(local, t)) < 0.00001);
  }
});
