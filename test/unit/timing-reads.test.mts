import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTimedMotion, planTimingReads, inspectExit } from '#motion-fit/timing.js';
import type { TimedVisit, TimingPlan } from '#motion-fit/timing.js';

type Frame = TimedVisit['frames'][number] & { value: number };
type Trace = Omit<TimedVisit, 'frames'> & { inputMs: number; frames: Frame[] };
type Visits = Record<'ref' | 'repeat' | 'impl', Trace>;

const timing: TimingPlan = {
  clock: 'input',
  inputEvent: 'pointerdown',
  targetsMs: [0, 80],
  maxGapMs: 50,
  limits: { position: 2, speed: 1, path: 1 },
};
const quadratic = (t: number) => (t * t) / 100;
const trace = (id: string, times: number[], fn = quadratic, inputMs = 1000): Trace => ({
  id,
  unit: 'px',
  subjectKey: 'card',
  width: 800,
  height: 600,
  inputMs,
  inputEvent: 'pointerdown',
  frames: times.map((t) => ({ ms: inputMs + t, value: fn(t) })),
});
const same = (times: number[], fn?: (t: number) => number, origin?: number) =>
  Object.fromEntries(['ref', 'repeat', 'impl'].map((id) => [id, trace(id, times, fn, origin)])) as Visits;
const staggered = () => ({ ...same([0, 40, 80]), impl: trace('c', [0, 20, 60, 80]) });

test('suggest new reads for chord error, retain the original failure and verify a fresh control', () => {
  const data = staggered(),
    original = structuredClone(data);
  const result = planTimingReads(data, timing);
  assert.equal(result.status, 'requested');
  assert.equal(result.acceptanceEligible, false);
  assert.deepEqual(data, original);
  assert.deepEqual(result.report, compareTimedMotion(data, timing));
  assert.equal(result.report.status, 'different');
  assert.equal(result.report.pairs['ref-impl'].positionEvidence.direct.maximum, 0);
  assert.deepEqual(
    result.requests.map((r) => [r.ms, r.excess]),
    [
      [20, 2],
      [40, 2],
      [60, 2],
    ],
  );
  assert.deepEqual(
    result.requests[0].evidence.map((e) => e.missing),
    ['ref', 'repeat'],
  );
  assert.deepEqual(result.requests[1].evidence[0].bracketMs, [20, 60]);
  const fresh = same([0, 20, 40, 60, 80], quadratic, 3000);
  const verified = planTimingReads(fresh, timing);
  assert.equal(verified.report.status, 'within-limits');
  assert.equal(verified.status, 'not-requested');
  assert.equal(result.report.status, 'different');
});

test('a direct discrepancy is never labeled as an interpolation-only miss', () => {
  const data = staggered();
  data.impl = trace('c', [0, 20, 40, 60, 80], (t) => quadratic(t) + (t === 40 ? 4 : 0));
  for (const targetsMs of [
    [0, 80],
    [0, 40, 80],
  ]) {
    const result = planTimingReads(data, { ...timing, targetsMs });
    assert.equal(result.report.status, 'different');
    assert.equal(result.report.pairs['ref-impl'].positionEvidence.direct.maximum, 4);
    assert.deepEqual(result.requests, []);
  }
});

test('budgets limit distinct instants across pairs, counted in the declared clock', () => {
  const data = staggered();
  const r = planTimingReads(data, timing, { maxExtraTimes: 2 });
  assert.deepEqual(
    r.requests.map((x) => x.ms),
    [20, 40],
  );
  assert.equal(r.truncated, true);
  const epoch = 1700000000000;
  for (const row of Object.values(data)) for (const f of row.frames) f.wallMs = epoch + (f.ms - row.inputMs);
  const p: TimingPlan = {
    clock: 'wall',
    wallDriftMs: 0,
    targetsMs: [epoch, epoch + 20, epoch + 80],
    maxGapMs: 50,
    limits: timing.limits,
  };
  assert.deepEqual(
    planTimingReads(data, p).requests.map((x) => x.ms),
    [epoch + 20, epoch + 40, epoch + 60],
  );
  for (const options of [{ maxExtraTimes: 0 }, { maxExtraTimes: 257 }, { reservedTimesMs: [NaN] }])
    assert.throws(() => planTimingReads(data, timing, options), TypeError);
  data.ref.frames[1]!.gapBefore = true;
  const held = planTimingReads(data, timing);
  assert.equal(held.status, 'blocked');
  assert.deepEqual(held.requests, []);
});

test('sparse coverage suggests only real instants and makes no claim about blank intervals', () => {
  const data = same([0, 40, 80], (t) => t);
  data.impl = trace('c', [-5, 35, 75, 90], (t) => t);
  const r = planTimingReads(data, timing);
  assert.equal(r.report.status, 'within-limits');
  assert.equal(r.sparseIntervals, 2);
  assert.equal(r.requests[0].excess, 0);
  assert.deepEqual(
    r.requests.map((q) => q.ms),
    [0],
  );
  const sparse = planTimingReads(data, { ...timing, targetsMs: [10, 20] });
  assert.equal(sparse.sparseIntervals, 3);
  assert.deepEqual(sparse.requests, []);
});

test('a transition origin cannot replace a declared input event and erase latency', () => {
  const times = [0, 100, 200, 300],
    normal = (t: number) => Math.min(100, t),
    late = (t: number) => normal(Math.max(0, t - 100));
  const data = same(times, normal);
  const plan = { ...timing, maxGapMs: 100, targetsMs: [0, 100, 200] };
  data.impl = trace('c', times, normal, 6000);
  assert.equal(compareTimedMotion(data, plan).status, 'within-limits');
  data.impl = trace('c', times, late);
  const slow = compareTimedMotion(data, plan);
  assert.equal(slow.status, 'different');
  assert.equal(slow.pairs['ref-impl'].position.maximum, 100);
  data.impl.inputMs += 100;
  data.impl.inputEvent = 'transitionstart';
  const mixed = compareTimedMotion(data, plan);
  assert.equal(mixed.status, 'unresolved');
  assert.equal(mixed.samples.impl.firstFrameOffsetMs, -100);
  assert.equal(mixed.samples.impl.issue, 'input-event-mismatch');
  assert.equal(mixed.pairs['ref-repeat'].position.observed, 3);
  delete data.impl.inputEvent;
  assert.equal(compareTimedMotion(data, plan).status, 'unresolved');
  const legacy: Extract<TimingPlan, { clock: 'input' }> = { ...timing, targetsMs: [0, 100, 200], maxGapMs: 100 };
  delete legacy.inputEvent;
  assert.equal(compareTimedMotion(data, legacy).status, 'unresolved');
  assert.throws(() => compareTimedMotion(data, { ...plan, inputEvent: ' ' }), TypeError);
});

test('an exact fractional grid is recognized only across the complete raw clock', () => {
  const gap = 1000 / 60;
  const plan = { ...timing, maxGapMs: gap, targetsMs: [0, 100] };
  const inspect = (row: Trace, origin: number) =>
    inspectExit(
      row.frames.map((f, i) => ({ ...f, present: i < 3 ? ['x'] : [] })),
      { ids: ['x'], fromMs: origin, toMs: origin + 100, maxGapMs: gap },
    );
  for (const start of [0, 1000])
    for (const step of [(i: number) => i * gap, (i: number) => (i * 1000) / 60]) {
      const data = same(
        Array.from({ length: 7 }, (_, i) => step(i)),
        (t) => t,
        start,
      );
      assert.equal(compareTimedMotion(data, plan).status, 'within-limits');
      assert.equal(inspect(data.impl, start).status, 'one-way');
      for (const change of [
        (frames: Frame[]) => {
          frames[3]!.ms += 0.001;
        },
        (frames: Frame[]) => {
          frames.splice(3, 1);
        },
        (frames: Frame[]) => {
          frames[3]!.gapBefore = true;
        },
      ]) {
        const copy = structuredClone(data);
        change(copy.impl.frames);
        assert.equal(compareTimedMotion(copy, plan).status, 'unresolved');
        assert.equal(inspect(copy.impl, start).status, 'unresolved');
      }
    }
});

test('a real overrun cannot round down in subtraction, including a signed window', () => {
  const data = same([0.01, 80.01], (t) => t, 0);
  assert.equal(80.01 - 0.01, 80);
  const plan = { ...timing, targetsMs: [0.01, 80.01], maxGapMs: 80 };
  assert.equal(compareTimedMotion(data, plan).status, 'unresolved');
  const exit = inspectExit(
    [
      { ms: -80.01, present: ['a'] },
      { ms: -0.01, present: [] },
    ],
    { fromMs: -80.01, toMs: -0.01, maxGapMs: 80, ids: ['a'] },
  );
  assert.equal(exit.status, 'unresolved');
});

test('reject held-out evidence before reading values and keep a scheduling buffer', () => {
  const data = staggered();
  const guarded = planTimingReads(data, timing, { reservedTimesMs: [59, 21], reservedMarginMs: 1 });
  assert.deepEqual(
    guarded.requests.map((q) => q.ms),
    [40],
  );
  assert.deepEqual(guarded.report, compareTimedMotion(data, timing));
  Object.defineProperty(data.impl.frames[2], 'value', {
    get() {
      throw Error('read a held-out measurement');
    },
  });
  assert.throws(
    () => planTimingReads(data, timing, { reservedTimesMs: [60] }),
    /reserved validation timestamp/,
  );
  assert.throws(() => planTimingReads(data, timing, { reservedMarginMs: -1 }), TypeError);
});

test('a pair cap reports dropped suggestions, with the worst times first', () => {
  const data = same([0, 80]);
  data.impl = trace('c', [0, 10, 20, 30, 40, 50, 60, 70, 80]);
  const result = planTimingReads(data, { ...timing, maxGapMs: 80 });
  assert.deepEqual(
    result.requests.map((q) => q.ms),
    [40, 30, 50],
  );
  assert.equal(result.truncated, true);
});

test('wall and elapsed clocks have independent gap limits', () => {
  const epoch = 1700000000000;
  const data = same([0, 40, 80]);
  for (const row of Object.values(data))
    row.frames.forEach((f) => {
      f.wallMs = epoch + (f.ms - row.inputMs);
    });
  const plan: TimingPlan = {
    clock: 'wall',
    wallDriftMs: 2,
    maxGapMs: 40,
    targetsMs: [epoch, epoch + 80],
    limits: timing.limits,
  };
  assert.equal(compareTimedMotion(data, plan).status, 'within-limits');
  for (const field of ['ms', 'wallMs'] as const) {
    const copy = structuredClone(data);
    copy.impl.frames[1]![field]! += 1;
    assert.equal(compareTimedMotion(copy, plan).status, 'unresolved');
  }
  assert.throws(() => planTimingReads(data, plan, { reservedTimesMs: [epoch + 40] }), /reserved validation/);
});

test('coverage budget spans a long staggered recording without creating artificial timestamps', () => {
  const times = Array.from({ length: 51 }, (_, i) => i * 100);
  const data = same(times, (t) => t);
  data.impl = trace(
    'other',
    times.map((t) => t - 10),
    (t) => t,
  );
  const plan = { ...timing, targetsMs: times.slice(0, -1), maxGapMs: 100 };
  const result = planTimingReads(data, plan);
  const selected = result.requests.map((row) => row.ms);
  assert.equal(result.report.status, 'within-limits');
  assert.equal(result.truncated, true);
  assert.equal(new Set(selected).size, 8);
  assert.ok(selected.every((t) => times.includes(t) || times.includes(t + 10)));
  const ordered = [0, ...selected.slice().sort((a, b) => a - b), 4900];
  assert.ok(ordered.slice(1).every((t, i) => t - ordered[i] <= 900));
  const altered = structuredClone(data);
  altered.impl.frames[1]!.value += 10;
  const mixed = planTimingReads(altered, plan, { maxExtraTimes: 3 });
  assert.ok(mixed.requests[0].excess > 0);
  assert.ok(mixed.requests.at(-1)!.ms > 1000);
  assert.deepEqual(mixed, planTimingReads(altered, plan, { maxExtraTimes: 3 }));
});
