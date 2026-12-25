import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTimedMotion, inspectExit } from '#motion-fit/timing.js';
import type { TimedVisit, TimingPlan } from '#motion-fit/timing.js';

type Frame = TimedVisit['frames'][number];
type Trace = Omit<TimedVisit, 'frames'> & { inputMs: number; frames: Frame[] };

const plan: TimingPlan = {
  clock: 'input',
  targetsMs: [0, 100],
  maxGapMs: 50,
  limits: { position: 0, speed: 0, path: 0 },
};
const track = (id: string, values: (number | null)[], inputMs = 500): Trace => ({
  id,
  inputMs,
  subjectKey: 'card',
  unit: 'px',
  width: 600,
  height: 400,
  frames: values.map((value, i) => ({ ms: inputMs + (100 * i) / (values.length - 1), value })),
});
const visits = (a: (number | null)[], b: (number | null)[], repeat = a) => ({
  ref: track('first', a, 10),
  repeat: track('second', repeat, 1000),
  impl: track('copy', b),
});
const linear = [0, 5, 10];

test('an opposite excursion and a late catch-up cannot hide behind equal distance and endpoints', () => {
  for (const [a, b, error, ms] of [
    [[0, 5, 0], [0, -5, 0], 10, 50],
    [linear, [0, 0, 5, 10, 10], 2.5, 25],
    [[0, 5, 10, 10, 10], linear, 5, 50],
  ] as [number[], number[], number, number][]) {
    const report = compareTimedMotion(visits(a, b), plan);
    const pair = report.pairs['ref-impl'];
    assert.equal(report.acceptanceEligible, false);
    assert.equal(report.status, 'different');
    assert.deepEqual([pair.position.maximum, pair.speed.maximum, pair.path.maximum], [0, 0, 0]);
    assert.equal(pair.interior.maximum, error);
    assert.equal(pair.interior.worst!.ms, ms);
  }
});

test('record interpolation separately from direct observations on both clocks', () => {
  const data = visits(linear, [0, 0, 5, 10, 10]);
  const pair = compareTimedMotion(data, plan).pairs['ref-impl'];
  assert.deepEqual(pair.interior, {
    compared: 3,
    bothObserved: 1,
    leftInterpolated: 2,
    rightInterpolated: 0,
    maximum: 2.5,
    exceeded: 2,
    skippedIntervals: 0,
    worst: {
      ms: 25,
      interval: 0,
      left: { bracketMs: [0, 50], value: 2.5 },
      right: { bracketMs: [25, 25], value: 0 },
    },
  });
  assert.deepEqual(pair.positionEvidence, {
    direct: { compared: 3, exceeded: 0, maximum: 0, worstMs: 0 },
    interpolated: { compared: 2, exceeded: 2, maximum: 2.5, worstMs: 25 },
  });
  for (const v of Object.values(data))
    v.frames.forEach((f) => {
      f.wallMs = 1700000000000 + f.ms - v.inputMs;
    });
  const wall: TimingPlan = { ...plan, clock: 'wall', wallDriftMs: 0, targetsMs: [1700000000000, 1700000000100] };
  assert.equal(compareTimedMotion(data, wall).pairs['ref-impl'].interior.worst!.ms, 1700000000025);
  data.impl.frames[1]!.wallMs! += 1;
  assert.equal(compareTimedMotion(data, wall).samples.impl.issue, 'wall-clock-jump');
});

test('scheduled interpolation cannot be mistaken for direct evidence or mask a smaller observed miss', () => {
  const data = visits(linear, [0, 0, 6, 10, 10]);
  const pair = compareTimedMotion(data, { ...plan, targetsMs: [0, 25, 75, 100] }).pairs['ref-impl'];
  assert.deepEqual(pair.positionEvidence.direct, { compared: 3, exceeded: 1, maximum: 1, worstMs: 50 });
  assert.deepEqual(pair.positionEvidence.interpolated, {
    compared: 2,
    exceeded: 2,
    maximum: 2.5,
    worstMs: 25,
  });
  const empty = compareTimedMotion(data, { ...plan, targetsMs: [10, 20] }).pairs['ref-impl'];
  assert.deepEqual(empty.positionEvidence.direct, { compared: 0, exceeded: 0, maximum: null, worstMs: null });
  assert.equal(empty.positionEvidence.interpolated.compared, 2);
});

test('circle wrap uses the shortest step and refuses an ambiguous half turn', () => {
  const options = { ...plan, period: 360 };
  const ref = [350, 0, 10];
  const check = (impl: number[]) => compareTimedMotion(visits(ref, impl), options);
  assert.equal(check([-10, -5, 0, 5, 10]).status, 'within-limits');
  assert.equal(check([350, 355, 0, 0, 10]).pairs['ref-impl'].interior.maximum, 5);
  assert.equal(check([350, 170, 10]).status, 'unresolved');
  const out = compareTimedMotion(visits([350, 355, 350], [350, 345, 350]), options);
  assert.equal(out.pairs['ref-impl'].interior.maximum, 10);
});

test('keep both controls, gaps, missing input and unsupported references visible', () => {
  const zero = [0, 0, 0];
  const testPair = (a: (number | null)[], b: (number | null)[], c?: (number | null)[]) => compareTimedMotion(visits(a, b, c), plan);
  assert.equal(testPair(linear, linear, [0, 0, 10]).status, 'reference-variable');
  assert.equal(testPair(zero, linear).status, 'unresolved');
  assert.equal(testPair(linear, zero).status, 'different');
  const options = { ...plan, targetsMs: [0, 50, 100] };
  const input = visits(linear, [0, 2.5, 5, 7.5, 10]);
  input.impl.frames[1].gapBefore = true;
  const result = compareTimedMotion(input, options);
  assert.equal(result.status, 'unresolved');
  const pair = result.pairs['repeat-impl'];
  assert.deepEqual(pair.path.errors, [null, 0]);
  assert.equal(pair.interior.skippedIntervals, 1);
  assert.equal(pair.interior.compared, 1);
  assert.equal(pair.interior.worst!.ms, 75);
  assert.equal(result.pairs['ref-repeat'].interior.maximum, null);
  input.repeat.frames = input.ref.frames;
  assert.equal(compareTimedMotion(input, options).pairs['ref-repeat'].issue, 'reused-visit');
  assert.equal(compareTimedMotion({}, options).status, 'unresolved');
  assert.equal(testPair(linear, [0, null, 10]).status, 'unresolved');
  assert.throws(() => compareTimedMotion(input, { ...options, limits: {} } as never), TypeError);
});

test('every observed interior time agrees with an independent piecewise linear oracle', () => {
  const times = [3, 19, 20, 40, 81, 98];
  const options = { ...plan, targetsMs: times, maxGapMs: 30, limits: { ...plan.limits, position: 1 } };
  const at = (rows: Frame[], t: number) => {
    const i = rows.findIndex((row) => row.ms >= t);
    const p = rows[i]!;
    if (p.ms === t) return p.value!;
    const q = rows[i - 1]!;
    return (q.value! * (p.ms - t) + p.value! * (t - q.ms)) / (p.ms - q.ms);
  };
  for (let a = 7; a <= 17; a++)
    for (let b = 8; b <= 18; b++) {
      const make = (id: string, step: number) => ({
        ...track(id, [], 0),
        frames: Array.from({ length: 1 + Math.ceil(100 / step) }, (_, i) => ({
          ms: i * step,
          value: Math.sin((i * step) / 5) * 20,
        })),
      });
      const input = { ref: make('r', a), repeat: make('s', a), impl: make('i', b) };
      const x = input.ref.frames,
        y = input.impl.frames;
      const probes = [...new Set([...x, ...y].map((f) => f.ms))].filter(
        (t) => t > 3 && t < 98 && !times.includes(t),
      );
      const errors = probes.map((t) => Math.abs(at(x, t) - at(y, t)));
      const observed = compareTimedMotion(input, options).pairs['ref-impl'].interior;
      assert.equal(observed.compared, probes.length);
      assert.equal(observed.exceeded, errors.filter((e) => e > 1).length);
      assert.ok(Math.abs(observed.maximum! - Math.max(...errors)) < 1e-10);
      assert.equal(
        observed.bothObserved + observed.leftInterpolated + observed.rightInterpolated,
        probes.length,
      );
    }
});

test('arbitrary exit order is valid, reentry is different and missing frames are unresolved', () => {
  const ids = ['a', 'b'];
  const exit = (rows: (string[] | null)[]) =>
    inspectExit(
      rows.map((present, ms) => ({ ms, present })),
      {
        ids,
        fromMs: 0,
        toMs: 3,
        maxGapMs: 1,
      },
    );
  assert.equal(exit([ids, ['a'], [], []]).status, 'one-way');
  assert.equal(exit([ids, ['b'], [], []]).status, 'one-way');
  assert.equal(exit([ids, null, [], []]).status, 'unresolved');
  assert.equal(exit([ids, ['b', 'b'], [], []]).status, 'unresolved');
  const bad = exit([ids, ['a'], ['b'], []]);
  assert.equal(bad.status, 'different');
  assert.deepEqual(bad.reentered, [{ ms: 2, key: 'b' }]);
});
