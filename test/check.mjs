import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
for (const id of [
  '@matchakit/motion-fit',
  '@matchakit/motion-fit/compare',
  '@matchakit/motion-fit/assert',
  '@matchakit/motion-fit/probe',
  '@matchakit/motion-fit/timing',
  '@matchakit/motion-fit/playwright',
  '@matchakit/capture-ready',
]) {
  const esm = await import(id),
    cjs = require(id);
  const expected = Object.keys(cjs);
  const wrapped = globalThis.Deno?.version?.deno && import.meta.resolve(id).endsWith('.cjs');
  if (wrapped) {
    // Deno may resolve a dynamic import to a literal require's CJS entry.
    assert.equal(esm.default, cjs);
    assert.equal(esm['module.exports'], cjs);
    assert.equal(esm.__esModule, true);
    assert.deepEqual(
      Object.keys(esm).sort(),
      [...expected, '__esModule', 'default', 'module.exports'].sort(),
    );
  } else assert.deepEqual(Object.keys(esm).sort(), expected.sort());
  for (const k of expected) assert.equal(esm[k], cjs[k]);
  console.log(id, expected.length, 'shared exports', wrapped ? '(CJS namespace)' : '(ESM)');
}
const { inspectCaptureTiming } = require('@matchakit/capture-ready');
assert.equal(
  inspectCaptureTiming({ requestedMs: 450, beforeMs: 460, afterMs: 480, earlyMs: 5, lateMs: 100 }).status,
  'within-window',
);
const { fitLinear, assertMotion } = require('@matchakit/motion-fit');
const track = [
  { ms: 0, px: 0 },
  { ms: 50, px: 5 },
  { ms: 100, px: 10 },
  { ms: 150, px: 15 },
  { ms: 200, px: 20 },
];
assert.equal(fitLinear(track).maxErrorPx, 0);
assertMotion(track, track, { maxErrorPx: 0 });

const probe = require('@matchakit/motion-fit/probe');
assert.deepEqual(Object.keys(probe).sort(), ['keyframeTimes', 'probeMotion']);
assert.equal(probe.probeMotion, require('@matchakit/motion-fit').probeMotion);
assert.equal(require('@matchakit/motion-fit/assert').assertMotion, assertMotion);
assert.equal(
  inspectCaptureTiming({ requestedMs: 450, beforeMs: 460, afterMs: 660, earlyMs: 5, lateMs: 100 }).status,
  'outside-window',
);
assert.throws(
  () =>
    assertMotion(
      track,
      track.map((v, i) => (i === 2 ? { ...v, px: 16 } : v)),
      { maxErrorPx: 0 },
    ),
  { name: 'MotionAssertionError' },
);
const { explainFit, fitMotion } = require('@matchakit/motion-fit');
const { inspectCapture } = require('@matchakit/capture-ready');
const keyed = track.map((r) => ({ ...r, subjectKey: 'card-a' }));
keyed[2].subjectKey = 'card-b';
assert.equal(fitLinear(keyed).reason, 'invalid-subject');
assert.throws(() => fitMotion(keyed), /subjectKey/);
assert.equal(explainFit(fitMotion(track)).status, 'unverified');
assert.equal(explainFit(fitMotion(track)).acceptanceEligible, false);
const failed = await inspectCapture(
  {
    evaluate: async () => {
      throw Error('closed page');
    },
  },
  { selector: '.card' },
);
assert.equal(failed.status, 'inconclusive');
assert.equal(failed.acceptanceEligible, false);

const {
  readEffectClock, replayScrollDelivery, fitScrollLeg, projectScrollLayer,
  compareScrollLayers, compareScrollRepeats, inspectScrollPhases,
  fitScrollInertia, projectScrollInertia,
} = require('@matchakit/motion-fit');
assert.equal(readEffectClock({ currentTime: 50, effect: { getComputedTiming: () => ({
  duration: 100, delay: 0, endDelay: 0, iterations: 1, iterationStart: 0,
  direction: 'normal', fill: 'both',
}) } }).fraction, 0.5);
const legRows = (step) => Array.from({ length: 61 }, (_, i) => ({
  scrollPx: step * i, box: [0, 100 - step * i, 20, 10],
}));
const legFit = fitScrollLeg('down', legRows(1), legRows(0.75));
assert.equal(legFit.validation.status, 'pass');
assert.deepEqual(projectScrollLayer(legFit.model, 'down', [12.5, 61]).boxes,
  [[0, 87.5, 20, 10], null]);

const scrollPlan = { roles: ['card'], timesMs: [16, 32], deltaY: 32, clientX: 10, clientY: 40, inputMs: 32 };
const geometry = (scrollPx, y) => ({
  documentPx: scrollPx, 'card.x': 0, 'card.y': y, 'card.width': 20, 'card.height': 10,
});
const [input, ...frames] = [0, 16, 32].map((scrollPx, frame) => ({
  frame, ms: 32 + scrollPx, endMs: 32 + scrollPx,
  rafMs: frame ? 32 + scrollPx : null, px: geometry(scrollPx, 0),
}));
const scrollCapture = {
  subjects: [{ role: 'card', selector: '#card', identity: { tag: 'div' }, count: 1, visible: true }],
  trace: { inputMs: 32, eventMs: 32, previousRafMs: 32, input, frames,
    action: { type: 'wheel', deltaX: 0, deltaY: 32, clientX: 10, clientY: 40, deltaMode: 0 } },
  paired: true, hold: 56,
  wall: frames.map(({ frame }) => ({ frame, hold: 56.5 })),
  marks: [input, ...frames].map(({ frame: tick, ms }) => ({ tick, ms, serial: tick === 2 ? 1 : 0 })),
  follow: frames.map(({ frame, ms }) => ({ frame, ms, endMs: ms, serial: 1, px: geometry(frame * 16, 3) })),
  events: [{ kind: 'scroll', tick: 1, serial: 1, trusted: true, ms: 48 }],
};
assert.equal(compareScrollLayers({ plan: scrollPlan, reference: scrollCapture,
  candidate: structuredClone(scrollCapture) }).status, 'pass');
const repeated = compareScrollRepeats({ plan: scrollPlan,
  captures: [scrollCapture, structuredClone(scrollCapture)] });
assert.equal(repeated.status, 'pass');
assert.equal(repeated.acceptanceEligible, false);
const phases = inspectScrollPhases({ plan: scrollPlan, holdMs: 56, capture: scrollCapture });
assert.equal(phases.status, 'changed');
assert.equal(phases.rows[0].maxShiftPx, 3);
assert.equal(phases.visual, 'unmeasured');
const delivered = replayScrollDelivery({ inputMs: 32, timesMs: [16, 32], offsetsPx: [0, 16, 32],
  paired: true, marks: scrollCapture.marks, events: scrollCapture.events, follow: scrollCapture.follow });
assert.equal(delivered.status, 'replayed');
assert.deepEqual(delivered.callback, [0, 0, 16]);
assert.deepEqual(delivered.follow, [0, 16, 16]);

const inertiaTrial = (distance) => {
  const leg = (up) => {
    let value = up ? distance : 0;
    return Array.from({ length: 61 }, (_, i) => {
      const scrollPx = up ? distance * Math.exp(-i / 12) : distance * (1 - Math.exp(-i / 12));
      if (i) value = 0.95 * value + 0.05 * scrollPx;
      return { ms: i * 16, scrollPx, box: [value, 2 * value, 80, 40] };
    });
  };
  return { down: leg(false), up: leg(true) };
};
const inertia = fitScrollInertia([500, 600, 700].map(inertiaTrial));
assert.equal(inertia.validation.method, 'leave-one-distance-out');
assert.equal(inertia.validation.independent, false);
assert.equal(inertia.acceptanceEligible, false);
const freshLeg = inertiaTrial(550).down;
const inertialProjection = projectScrollInertia(inertia, freshLeg);
assert.ok(inertialProjection.boxes.every((box, i) => box !== null &&
  box.every((value, j) => Math.abs(value - freshLeg[i].box[j]) < 0.5)));
assert.equal(inertialProjection.acceptanceEligible, false);
console.log('Functional consumer checks passed.');

const { compareTimedMotion, inspectExit, planTimingReads } = require('@matchakit/motion-fit/timing');
const exit = inspectExit([{ ms: 0, present: ['a'] }, { ms: 10, present: [] }], {
  ids: ['a'], fromMs: 0, toMs: 10, maxGapMs: 10,
});
assert.equal(exit.status, 'one-way');
const visit = (id, turn) => ({
  id, subjectKey: 'card', unit: 'px', width: 320, height: 200, inputMs: 100,
  frames: [0, turn, 0].map((value, i) => ({ ms: 100 + i * 10, value })),
});
const timing = compareTimedMotion({ ref: visit('a', 5), repeat: visit('b', 5), impl: visit('c', -5) }, {
  clock: 'input', targetsMs: [0, 20], maxGapMs: 10, limits: { position: 0, speed: 0, path: 0 },
});
assert.equal(timing.status, 'different');
assert.equal(timing.pairs['ref-impl'].interior.maximum, 10);
assert.equal(timing.pairs['ref-impl'].positionEvidence.direct.exceeded, 1);
assert.equal(timing.acceptanceEligible, false);
const followUp = planTimingReads({ref:visit('a',5),repeat:visit('b',5),impl:visit('c',-5)},timing.plan);
assert.deepEqual(followUp.report, timing);
assert.deepEqual(followUp.requests, []);
