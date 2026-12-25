import assert from 'node:assert/strict';
import test from 'node:test';
import { readEffectClock, replayScrollDelivery } from '@matchakit/motion-fit';

type Recorded = Parameters<typeof replayScrollDelivery>[0];
type Log = Recorded & {
  marks: Recorded['marks'][number][];
  events: Recorded['events'][number][];
  follow: Recorded['follow'][number][];
};
type Measured = Extract<ReturnType<typeof readEffectClock>, { status: 'measured' }>;

const percentage = (value: number) => ({ unit: 'percent', value });
function effect(currentTime: number | ReturnType<typeof percentage> | null, timing: Record<string, unknown> = {}) {
  return {
    currentTime,
    effect: {
      getComputedTiming: () => ({
        duration: 900, delay: 0, endDelay: 0, iterations: 1, iterationStart: 0,
        direction: 'normal', fill: 'both', ...timing,
        get progress() { throw Error('Do not use animated progress'); },
      }),
    },
  };
}

test('a scroll effect clock spans its own duration, even when the range starts late', () => {
  const v = readEffectClock(effect(percentage(20), { duration: percentage(30) }));
  assert.equal(v.status, 'measured');
  assert.equal(v.unit, 'percent');
  assert.equal(v.fraction, 2 / 3);
  assert.equal(v.phase, 'active');
  assert.equal(readEffectClock(effect(450)).fraction, 0.5);
  assert.equal(readEffectClock(effect(450, { delay: 90 })).fraction, 0.4);
  assert.equal((readEffectClock(effect(0, { delay: 90 })) as Measured).phase, 'before');
  assert.equal((readEffectClock(effect(1000)) as Measured).phase, 'after');
});

test('missing, incompatible and inactive effect clocks cannot certify a phase', () => {
  for (const animation of [
    null, effect(null), effect(NaN), effect(32, { duration: 0 }),
    effect(32, { endDelay: -50 }), effect(32, { iterationStart: 0.5 }),
    effect(32, { direction: 'reverse' }), effect(32, { iterations: 2 }),
    effect(percentage(20)), effect(20, { duration: percentage(100) }),
    effect(percentage(20), { duration: percentage(40), delay: 12 }),
    effect(-1, { fill: 'none' }), effect(900, { fill: 'backwards' }),
    { effect: { getComputedTiming() { throw Error('detached'); } } } as never,
  ]) {
    const result = readEffectClock(animation);
    assert.equal(result.status, 'unmeasured');
    assert.equal(result.fraction, null);
  }
});

function log(): Log {
  return {
    inputMs: 48, timesMs: [16, 32, 48], offsetsPx: [90, 60, 20, 0], paired: true,
    marks: [0, 0, 2, 2].map((serial, tick) => ({ serial, tick, ms: 48 + tick * 16 })),
    events: [1, 1, 3].map((tick, i) => ({
      kind: 'scroll', tick, ms: 64 + i * 16, serial: i + 1, trusted: true,
    })),
    follow: [1, 2, 3].map((serial, i) => ({
      serial, frame: i + 1, ms: 64 + i * 16, endMs: 64 + i * 16,
    })),
  };
}

test('replay an independently supplied path using only the events delivered by each read', () => {
  const trial = log();
  const result = replayScrollDelivery(trial);
  assert.equal(result.status, 'replayed');
  assert.equal(result.acceptanceEligible, false);
  assert.deepEqual(result.callback, [90, 90, 20, 20]);
  assert.deepEqual(result.follow, [90, 60, 20, 0]);
  const unpaired = replayScrollDelivery({ ...trial, paired: false, follow: [] });
  assert.deepEqual(unpaired.callback, result.callback);
  assert.equal(unpaired.follow, null);
  const shifted = replayScrollDelivery({ ...trial, offsetsPx: [92, 62, 22, 2] });
  assert.deepEqual(shifted.callback, [92, 92, 22, 22]);
  assert.deepEqual(result.callback, [90, 90, 20, 20]);
});

test('delivery replay rejects a future, missing, untrusted or out-of-order event', () => {
  for (const damage of [
    (r) => r.events.pop(), (r) => r.follow.pop(), (r) => r.marks.shift(),
    (r) => (r.events[0].trusted = false), (r) => (r.events[0].serial = 0),
    (r) => (r.events[0].ms = 63), (r) => (r.events[1].ms = 96),
    (r) => (r.events[1].tick = 2), (r) => (r.marks[1].serial = 2),
    (r) => (r.marks[2].serial = 0), (r) => (r.follow[1].endMs++),
    (r) => (r.follow[2].serial = 2), (r) => (r.follow[0].serial = 2),
  ] as ((r: Log) => unknown)[]) {
    const r = log();
    damage(r);
    const result = replayScrollDelivery(r);
    assert.equal(result.status, 'unmeasured', String(damage));
    assert.equal(result.callback, null);
    assert.equal(result.follow, null);
  }
  assert.throws(() => replayScrollDelivery({ ...log(), offsetsPx: [0, 1, 2] }));
});
