import assert from 'node:assert/strict';
import test from 'node:test';
import { playback, samplePlayback } from '#motion-fit/playback.js';
import { analyzeTrack } from '@matchakit/motion-fit';
import type { MotionFit, Playback } from '@matchakit/motion-fit';
type Report = Parameters<typeof playback>[0];

const track = (selected = 'linear', css = 'linear', extra: object = {}) => ({
  startMs: 60,
  durationMs: 400,
  fromPx: 200,
  toPx: 20,
  selected,
  [selected as 'linear']: { status: 'approximation', css },
  ...extra,
}) as MotionFit;
const close = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} versus ${expected}`);

test('single axis settings keep the whole measured duration and seconds units', () => {
  const report = track();
  const original = structuredClone(report);
  const plan = playback(report as Report);
  assert.equal(plan.durationMs, 400);
  const part = plan.parts[0];
  assert.equal(part.offsetMs, 0);
  assert.equal(part.fromPx, 200);
  assert.equal(part.toPx, 20);
  assert.equal(part.motion.type, 'tween');
  assert.equal(part.motion.duration, 0.4);
  assert.equal(part.gsap.duration, 0.4);
  assert.equal(part.motion.ease, part.gsap.ease);
  assert.equal(samplePlayback(plan, 0), 200);
  assert.equal(samplePlayback(plan, 100), 155);
  assert.equal(samplePlayback(plan, 400), 20);
  assert.deepEqual(report, original);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.parts) && Object.isFrozen(part.motion));
});

test('cubic callbacks recover the polynomial when x is the Bezier parameter', () => {
  const plan = playback(track('cubic', 'cubic-bezier(0.3333333333333333, 0, 0.6666666666666666, 1)'));
  for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
    const expected = 3 * t * t - 2 * t * t * t;
    close(plan.parts[0].motion.ease(t), expected);
    close(plan.parts[0].gsap.ease(t), expected);
    close(samplePlayback(plan, t * 400), 200 - 180 * expected);
  }
});

test('steps preserve jump-end boundaries and the final jump', () => {
  const plan = playback(track('steps', 'steps(4, end)'));
  for (const [t, expected] of [
    [0, 0],
    [0.24999, 0],
    [0.25, 0.25],
    [0.49999, 0.25],
    [0.5, 0.5],
    [0.99999, 0.75],
    [1, 1],
  ]) {
    assert.equal(plan.parts[0].gsap.ease(t), expected);
    assert.equal(samplePlayback(plan, t * 400), 200 - 180 * expected);
  }
});

test('full-duration linear stops retain window holds and spring overshoot', () => {
  for (const model of ['windowed', 'spring']) {
    const plan = playback(track(model, 'linear(0 0%, 0 25%, 1.2 50%, 1 75%, 1 100%)'));
    for (const [ms, expected] of [
      [0, 200],
      [50, 200],
      [100, 200],
      [150, 92],
      [200, -16],
      [250, 2],
      [300, 20],
      [350, 20],
      [400, 20],
    ])
      close(samplePlayback(plan, ms), expected);
    assert.equal(plan.parts[0].motion.duration, 0.4);
    assert.equal(plan.parts[0].offsetMs, 0);
    assert.equal('delay' in plan.parts[0].motion, false);
  }
});

test('explicit linear stops handle exponent notation and intermediate negative displacement', () => {
  const plan = playback(track('linear', 'linear(0 0%, -2.5e-1 2.5e1%, 1 1e2%)', { fromPx: 5, toPx: 105 }));
  assert.equal(samplePlayback(plan, 100), -20);
  close(samplePlayback(plan, 250), 42.5);
});

test('segmented clips preserve offsets, duration, idle spans and continuous position', () => {
  const parts = [
    track('hold', 'linear', { startMs: 60, durationMs: 100, fromPx: 200, toPx: 200 }),
    track('linear', 'linear', { startMs: 160, durationMs: 200, fromPx: 200, toPx: 20 }),
    track('hold', 'linear', { startMs: 360, durationMs: 100, fromPx: 20, toPx: 20 }),
  ];
  const report = track('segments', undefined, { segments: { parts } });
  const plan = playback(report as Report);
  assert.deepEqual(
    plan.parts.map((p) => p.offsetMs),
    [0, 100, 300],
  );
  assert.deepEqual(
    plan.parts.map((p) => p.motion.duration),
    [0.1, 0.2, 0.1],
  );
  for (const [ms, px] of [
    [0, 200],
    [50, 200],
    [100, 200],
    [200, 110],
    [300, 20],
    [350, 20],
    [400, 20],
  ])
    close(samplePlayback(plan, ms), px);
});

test('actual analysis output can play a smooth measured scalar clip', () => {
  const rows = Array.from({ length: 31 }, (_, i) => ({
    ms: 120 + i * 20,
    px: 10 + 100 * (3 * (i / 30) ** 2 - 2 * (i / 30) ** 3),
  }));
  const report = analyzeTrack(rows);
  const plan = playback(report as Report);
  assert.equal(plan.durationMs, 600);
  for (const row of rows) close(samplePlayback(plan, row.ms - 120), row.px, 0.6);
});

test('runtime progress and sample time must be finite and inside the original clip', () => {
  const plan = playback(track());
  for (const time of [-1, 400.001, NaN, Infinity, '30', null])
    assert.throws(() => samplePlayback(plan, time as never), RangeError);
  for (const time of [-0.01, 1.001, NaN, Infinity, '0.5', null])
    assert.throws(() => plan.parts[0].motion.ease(time as never), RangeError);
  for (const other of [null, {}, { ...plan }, structuredClone({ durationMs: 400, parts: [] })])
    assert.throws(() => samplePlayback(other as never, 0), RangeError);
});

test('invalid and unsupported CSS never becomes a default ease', () => {
  const invalid = [
    'ease',
    'var(--ease)',
    'cubic-bezier(0,0,1)',
    'cubic-bezier(-.1,0,1,1)',
    'cubic-bezier(0,0,1.1,1)',
    'cubic-bezier(0,Infinity,1,1)',
    'cubic-bezier(0,1e309,1,1)',
    'steps(0, end)',
    'steps(2.5, end)',
    'steps(3, start)',
    'steps(1000001, end)',
    'linear(0,1)',
    'linear(0 0%, 1 50%)',
    'linear(1 0%,1 100%)',
    'linear(0 0%, .2 50%, .4 50%, 1 100%)',
    'linear(0 0%, .2 60%, .4 50%, 1 100%)',
    'linear(0 0%,.2 -10%,1 100%)',
    'linear(0 0%, 1 NaN%)',
    'linear(0 0%,1 100%) extra',
    'linear(0 0%, 1 20% 100%)',
    '',
    undefined,
  ];
  for (const css of invalid)
    assert.throws(() => playback(track('linear', css, { linear: { css } })), RangeError, String(css));
});

test('refuses absent selected models, unavailable fits and unsupported zero travel', () => {
  for (const report of [
    null,
    {},
    track(null as never),
    track('unknown', 'linear'),
    track('spring', undefined, { spring: {} }),
    track('linear', 'linear', { linear: { status: 'insufficient', css: 'linear' } }),
    track('hold', 'linear', { fromPx: 0, toPx: 1 }),
    track('hold', 'steps(2, end)', { fromPx: 0, toPx: 0 }),
    track('spring', 'linear', { fromPx: 0, toPx: 0 }),
  ])
    assert.throws(() => playback(report as never), RangeError);
});

test('refuses invalid clocks or displacement ranges', () => {
  for (const extra of [
    { startMs: -1 },
    { startMs: NaN },
    { durationMs: 0 },
    { durationMs: -1 },
    { durationMs: Infinity },
    { fromPx: true },
    { toPx: NaN },
    { fromPx: -Number.MAX_VALUE, toPx: Number.MAX_VALUE },
    { startMs: Number.MAX_VALUE, durationMs: 1 },
    { startMs: 0, durationMs: Number.MIN_VALUE },
  ])
    assert.throws(() => playback(track('linear', 'linear', extra)), RangeError);
});

test('segments must cover exactly the original clip with continuous positions', () => {
  const a = track('linear', 'linear', { durationMs: 200, toPx: 110 });
  const b = track('linear', 'linear', { startMs: 260, durationMs: 200, fromPx: 110 });
  for (const parts of [
    [],
    [a],
    [{ ...a, startMs: 61 }, b],
    [a, { ...b, startMs: 261 }],
    [a, { ...b, startMs: 259 }],
    [a, { ...b, fromPx: 111 }],
    [a, { ...b, toPx: 21 }],
    [a, { ...b, durationMs: 201 }],
    [a, { ...b, selected: 'segments', segments: { parts: [b] } }],
  ])
    assert.throws(() => playback(track('segments', undefined, { segments: { parts } })), RangeError);
  assert.throws(
    () => playback(track('segments', undefined, { segments: { status: 'insufficient', parts: [a, b] } })),
    RangeError,
  );
});

test('an explicit full-clip hold is representable', () => {
  const plan = playback(track('hold', 'linear', { fromPx: 12, toPx: 12 }));
  for (const ms of [0, 100, 400]) assert.equal(samplePlayback(plan, ms), 12);
});

test('interior end jumps switch at the next offset and terminal jumps remain explicit', () => {
  const offsets = [0, 100 / 3, 100, 400];
  const values = [200, 20, 90, 20];
  const parts = offsets.slice(1).map((end, i) =>
    track('steps', 'steps(1, end)', {
      startMs: 60 + offsets[i],
      durationMs: end - offsets[i],
      fromPx: values[i],
      toPx: values[i + 1],
    }),
  );
  const report = { ...track(), selected: 'segments', segments: { status: 'segmented', parts } };
  const snapshot = structuredClone(report);
  const plan = playback(report as Report);
  assert.deepEqual(report, snapshot);
  for (const [i, p] of plan.parts.entries()) {
    assert.equal(samplePlayback(plan, p.offsetMs), values[i]);
    assert.equal(samplePlayback(plan, offsets[i + 1] - 0.0001), values[i]);
    if (i === 2) {
      assert.equal(p.css, 'steps(1, end)');
      assert.equal(p.toPx, 20);
      assert(!('jumpToPx' in p));
    } else {
      assert.equal(p.fromPx, p.toPx);
      assert.equal(p.css, 'linear');
      assert.equal(p.jumpToPx, plan.parts[i + 1].fromPx);
    }
  }
  assert.equal(samplePlayback(plan, 400), 20);
});

test('continuity rounding must never allow duplicate cut offsets', () => {
  const startMs = 1e9;
  const parts = [
    track('steps', 'steps(1, end)', { startMs, durationMs: 1e-6, toPx: 100 }),
    track('linear', 'linear', { startMs, durationMs: 400, fromPx: 100 }),
  ];
  assert.throws(
    () => playback({ ...track(), startMs, selected: 'segments', segments: { status: 'segmented', parts } } as never),
    /collapsed segment offset/,
  );
});
