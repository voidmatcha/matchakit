import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareScrollLayers,
  inspectScrollPhases,
} from '@matchakit/motion-fit';
import type { FrameObservation, ScrollPhaseCapture, ScrollProjection, ScrollTrialPlan } from '#motion-fit/types.js';

type Capture = ScrollPhaseCapture & {
  wall: ScrollPhaseCapture['wall'][number][];
  marks: ScrollPhaseCapture['marks'][number][];
  follow: ScrollPhaseCapture['follow'][number][];
  events: ScrollPhaseCapture['events'][number][];
};
type Plan = ScrollTrialPlan & { roles: string[] };

function example(): { plan: Plan; capture: Capture; holdMs: number } {
  const plan = { roles: ['card'], clientX: 10, clientY: 40, deltaY: 32, inputMs: 32, timesMs: [16, 32] };
  const px = (s: number, y: number): Record<string, number> => ({
    documentPx: s, 'card.x': 0, 'card.y': y, 'card.width': 20, 'card.height': 10,
  });
  const [input, ...frames] = [0, 16, 32].map((s, frame) => ({
    frame, ms: 32 + s, endMs: 32 + s, rafMs: frame ? 32 + s : null, px: px(s, 0),
  }));
  const capture = {
    subjects: [{ role: 'card', selector: '#card', identity: { tag: 'div' }, count: 1, visible: true }],
    trace: {
      inputMs: 32, eventMs: 32, previousRafMs: 32, input, frames,
      action: { type: 'wheel', deltaX: 0, deltaY: 32, clientX: 10, clientY: 40, deltaMode: 0 },
    } as Capture['trace'],
    paired: true,
    hold: 56,
    wall: frames.map(({ frame }) => ({ frame, hold: 56.5 })),
    marks: [input, ...frames].map(({ frame: tick, ms }) => ({ tick, ms, serial: tick === 2 ? 1 : 0 })),
    follow: frames.map(({ frame, ms }) => ({ frame, ms, endMs: ms, serial: 1, px: px(frame * 16, 3) })),
    events: [{ kind: 'scroll', tick: 1, serial: 1, trusted: true, ms: 48 }],
  } as Capture;
  return { plan, capture, holdMs: 56 };
}

test('a second read diagnoses movement and can never repair the callback score', () => {
  const e = example();
  const candidate: ScrollProjection = {
    kind: 'projection', timesMs: [16, 32], offsetsPx: [0, 16, 32],
    boxes: { card: [0, 3, 3].map((y) => [0, y, 20, 10]) },
  };
  const score = () => compareScrollLayers({ plan: e.plan, reference: e.capture, candidate });
  const original = score();
  const copy = structuredClone(e);
  const report = inspectScrollPhases(e);
  assert.equal(report.status, 'changed');
  assert.equal(report.acceptanceEligible, false);
  assert.equal(report.visual, 'unmeasured');
  assert.deepEqual(report.scrollEventFrames, [1]);
  assert.deepEqual(report.rows[0].changedFrames, [1, 2]);
  assert.deepEqual(report.rows[0].changedWithScroll, [1]);
  assert.equal(report.rows[0].maxShiftPx, 3);
  assert.equal(original.status, 'fail');
  assert.deepEqual(e, copy);
  assert.deepEqual(score(), original);
});

test('same-clock phase evidence requires a complete paired schedule and event order', () => {
  for (const damage of [
    (c) => (c.paired = false), (c) => (c.hold = 112), (c) => (c.wall[0].hold = 0),
    (c) => (c.problem = 'missing post'), (c) => c.follow.pop(),
    (c) => (c.follow[0].px.documentPx += 0.01), (c) => (c.follow[1].frame = 1),
    (c) => c.marks.pop(), (c) => (c.marks[2].serial = 0),
    (c) => (c.follow[0].ms++), (c) => (c.follow[1].endMs++),
    (c) => (c.trace.frames[0].endMs++), (c) => (c.trace.eventMs--),
    (c) => delete (c.trace.input as { endMs?: number }).endMs, (c) => delete (c.trace.frames[1] as Partial<FrameObservation>).endMs,
    (c) => c.events.pop(), (c) => (c.events[0].trusted = false),
    (c) => (c.events[0].ms--), (c) => (c.events[0].tick++),
    (c) => (c.follow[0].px['card.y'] = null as never), (c) => (c.subjects[0].lostFrame = 1),
  ] as ((c: Capture) => unknown)[]) {
    const input = example();
    damage(input.capture);
    const result = inspectScrollPhases(input);
    assert.equal(result.status, 'unmeasured', String(damage));
    assert.equal(result.rows[0].maxShiftPx, null);
  }
  assert.throws(() => inspectScrollPhases({ ...example(), holdMs: 0 }));
});

test('the 0.5px boundary and isolated missing subjects retain their original meaning', () => {
  const e = example();
  for (const f of e.capture.follow) f.px['card.y'] = 0.5;
  assert.equal(inspectScrollPhases(e).status, 'stable');
  e.plan.roles.push('unknown');
  const result = inspectScrollPhases(e);
  assert.equal(result.status, 'unmeasured');
  assert.deepEqual(result.rows.map((r) => r.status), ['stable', 'unmeasured']);
  assert.deepEqual(result.rows[0].changedFrames, []);
});

test('an event before the callback is distinct from one between reads at the same time', () => {
  const e = example();
  e.capture.events[0].tick = 0;
  e.capture.marks[1].serial = 1;
  e.capture.follow[0].px['card.y'] = 0;
  const report = inspectScrollPhases(e);
  assert.equal(report.status, 'changed');
  assert.deepEqual(report.scrollEventFrames, []);
  assert.deepEqual(report.rows[0].changedFrames, [2]);
  assert.deepEqual(report.rows[0].changedWithScroll, []);
  e.capture.events[0].tick = 1;
  assert.equal(inspectScrollPhases(e).status, 'unmeasured');
});
