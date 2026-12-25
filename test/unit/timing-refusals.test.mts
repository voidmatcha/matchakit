// Recordings and plans that must never be compared, and the rules that turn pairs into a status.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTimedMotion } from '#motion-fit/timing.js';
import { fitCubic, planMotionReads } from '#motion-fit/index.js';
import type { TimedVisit, TimingPlan } from '#motion-fit/timing.js';
import type { Sample } from '#motion-fit/index.js';

type Copy = Omit<TimedVisit, 'frames'> & { frames: TimedVisit['frames'][number][] };
type ReadOptions = Parameters<typeof planMotionReads>[1];

const limits = { position: 0, speed: 0, path: 0 };
const input: TimingPlan = { clock: 'input', targetsMs: [0, 100], maxGapMs: 50, limits };
const wall: TimingPlan = { clock: 'wall', targetsMs: [0, 100], maxGapMs: 50, wallDriftMs: 1, limits };
const visit = (id: string, values: number[], start = 500): Copy => ({
  id,
  inputMs: start,
  subjectKey: 'card',
  unit: 'px',
  width: 600,
  height: 400,
  frames: values.map((value: number, i: number) => ({ ms: start + 50 * i, wallMs: 50 * i, value })),
});
const visits = (impl = [0, 5, 10], ref = [0, 5, 10], repeat = ref) => ({
  ref: visit('first', ref, 10),
  repeat: visit('second', repeat, 1000),
  impl: visit('copy', impl),
});

test('visits that differ in one identity field are not compared', () => {
  assert.equal(compareTimedMotion(visits(), input).status, 'within-limits');
  for (const [key, value] of [['subjectKey', 'menu'], ['unit', 'deg'], ['width', 601], ['height', 401]] as [string, string | number][]) {
    const data = visits();
    data.impl[key as 'id'] = value as never;
    const report = compareTimedMotion(data, input);
    assert.equal(report.pairs['ref-impl'].issue, 'unpaired-visits', key);
    assert.equal(report.status, 'unresolved', key);
  }
  const same = visits();
  same.impl.id = same.ref.id;
  assert.equal(compareTimedMotion(same, input).pairs['ref-impl'].issue, 'reused-visit');
});

test('each invalid visit field leaves the comparison unresolved', () => {
  for (const [key, values] of Object.entries({
    id: ['', undefined], subjectKey: [' '], unit: [''], incomplete: [true],
    width: [0, -1, 1.5, '600'], height: [0, -1, 1.5, '400'],
  }))
    for (const value of values) {
      const data = visits();
      data.impl[key as 'id'] = value as never;
      const report = compareTimedMotion(data, input);
      assert.equal(report.samples.impl.issue, 'invalid-visit', key + ' ' + value);
      assert.equal(report.status, 'unresolved');
    }
});

test('a broken frame clock or an incomplete frame is named and never compared', () => {
  const cases: [string, TimingPlan, (v: Copy) => unknown][] = [
    ['incomplete-visit', input, (v: Copy) => (v.frames = null as never)],
    ['incomplete-visit', input, (v: Copy) => (v.frames = v.frames.slice(0, 1))],
    ['incomplete-visit', input, (v: Copy) => (v.inputMs = -1)],
    ['incomplete-visit', input, (v: Copy) => (v.inputMs = undefined)],
    ['incomplete-visit', input, (v: Copy) => (v.frames[1].incomplete = true)],
    ['incomplete-visit', input, (v: Copy) => (v.frames[1].reason = 'hidden')],
    ['invalid-frame-clock', input, (v: Copy) => (v.frames[1] = null as never)],
    ['invalid-frame-clock', input, (v: Copy) => (v.frames[1].ms = NaN)],
    ['invalid-frame-clock', input, (v: Copy) => (v.frames[1].ms = v.frames[0].ms)],
    ['invalid-frame-clock', input, (v: Copy) => (v.frames[2].ms = v.frames[0].ms)],
    ['invalid-frame-clock', wall, (v: Copy) => (v.frames[0].ms = -1)],
    ['invalid-clock', wall, (v: Copy) => (v.frames[1].wallMs = undefined)],
    ['invalid-clock', wall, (v: Copy) => (v.frames[1].wallMs = 0)],
    ['wall-clock-jump', wall, (v: Copy) => (v.frames[1].wallMs = 48)],
  ];
  assert.equal(compareTimedMotion(visits(), wall).status, 'within-limits');
  for (const [issue, plan, spoil] of cases) {
    const data = visits();
    spoil(data.impl);
    const report = compareTimedMotion(data, plan);
    assert.equal(report.samples.impl.issue, issue, spoil.toString());
    assert.equal(report.status, 'unresolved');
  }
});

test('every plan value outside its range throws', () => {
  const cases: [TimingPlan, object][] = [
    [input, { clock: 'raf' }], [input, { maxGapMs: 0 }], [input, { maxGapMs: NaN }],
    [input, { period: 0 }], [input, { period: -360 }], [input, { period: Infinity }],
    [input, { targetsMs: [0] }], [input, { targetsMs: [0, NaN] }], [input, { targetsMs: [0, 0] }],
    [input, { targetsMs: [100, 0] }], [input, { targetsMs: Array.from({ length: 4097 }, (_, i) => i) }],
    [input, { limits: undefined }], [wall, { wallDriftMs: -1 }], [wall, { wallDriftMs: undefined }],
    [wall, { inputEvent: 'click' }], [input, { inputEvent: ' ' }],
    ...['position', 'speed', 'path'].flatMap((key) =>
      [-1, NaN, undefined].map((value): [TimingPlan, object] => [input, { limits: { ...limits, [key]: value } }])),
  ];
  for (const [base, change] of cases)
    assert.throws(() => compareTimedMotion(visits(), { ...base, ...change } as never), TypeError, JSON.stringify(change));
});

test('one excess in either comparison is enough, and an idle side never passes', () => {
  const wide = { position: 5, speed: 1000, path: 1000 };
  const status = (data: ReturnType<typeof visits>, own = wide) => compareTimedMotion(data, { ...input, limits: own }).status;
  assert.equal(status(visits([0, 5, 14])), 'within-limits');
  // The copy is within 5 px of the first visit and 8 px from the second.
  assert.equal(status(visits([0, 5, 6], [0, 5, 10], [0, 5, 14])), 'different');
  assert.equal(status(visits([0, 5, 14], [0, 5, 6], [0, 5, 10])), 'different');
  assert.equal(status(visits([0, 5, 10], [0, 5, 10], [0, 5, 16])), 'reference-variable');
  for (const [key, tight] of [['speed', 9], ['path', 0.9]] as [string, number][])
    assert.equal(status(visits([0, 5, 11]), { ...wide, [key]: tight }), 'different', key);
  const idle = [0, 0, 0], small = [0, 1, 2];
  assert.equal(status(visits(idle, small)), 'different');
  assert.equal(status(visits(small, idle, small)), 'reference-variable');
  assert.equal(status(visits(small, small, idle)), 'reference-variable');
  assert.equal(status(visits(small, idle)), 'unresolved');
});

test('a fitter refuses each kind of invalid sample', () => {
  const rows = (): Sample[] => Array.from({ length: 12 }, (_, i) => ({ ms: 20 * i, px: i * i }));
  for (const [reason, spoil] of [
    ['invalid-sample', (r: Sample[]) => (r[3] = null as never)],
    ['invalid-sample', (r: Sample[]) => (r[3].ms = NaN)],
    ['invalid-sample', (r: Sample[]) => (r[3].px = Infinity)],
    ['invalid-sample', (r: Sample[]) => (r[0].ms = -1)],
    ['unordered-time', (r: Sample[]) => (r[3].ms = r[2].ms)],
    ['observation-gap', (r: Sample[]) => (r[3].gapBefore = true)],
    ['observation-gap', (r: Sample[]) => (r[3].reason = 'hidden')],
  ] as [string, (r: Sample[]) => unknown][]) {
    const data = rows();
    spoil(data);
    assert.deepEqual(fitCubic(data), { status: 'insufficient', reason }, spoil.toString());
  }
});

test('a read plan rejects bad times and blocks recordings without a shared clock', () => {
  const rows = (change?: (i: number) => object): Sample[] =>
    Array.from({ length: 9 }, (_, i) => ({ ms: 10 * i, px: i, subjectKey: 'card', readbackMs: 10 * i, resolutionMs: 1, ...change?.(i) }));
  const plan = (data: Sample[], options?: ReadOptions) => planMotionReads(data, { seekable: true, ...options });
  for (const reservedTimesMs of [[NaN], [-1], [81], [5, 5], [7, 5], [10]])
    assert.throws(() => plan(rows(), { reservedTimesMs }), RangeError, String(reservedTimesMs));
  for (const maxExtraSamples of [-1, 1.5, 4097, NaN])
    assert.throws(() => plan(rows(), { maxExtraSamples }), RangeError, String(maxExtraSamples));
  for (const [reason, data, options] of [
    ['independent-seek-required', rows(), { seekable: 1 as never }],
    ['subject-unknown', rows(() => ({ subjectKey: undefined }))],
    ['clock-unknown', rows(() => ({ readbackMs: undefined, resolutionMs: undefined }))],
    ['sample-count', rows().slice(0, 7)],
    ['integer-clock-required', rows(() => ({ resolutionMs: 0.5 }))],
    ['source-already-observed', rows(), { sourceKeyframeTimesMs: [0, 40, 80] }],
    ['reserved-time', rows(), { sourceKeyframeTimesMs: [0, 45, 80], reservedTimesMs: [45] }],
    ['read-budget', rows(), { sourceKeyframeTimesMs: [0, 45, 80], maxExtraSamples: 0 }],
  ] as [string, Sample[], ReadOptions?][])
    assert.equal(plan(data, options).reason, reason);
  const asked = plan(rows(), { sourceKeyframeTimesMs: [0, 45, 80] });
  assert.equal(asked.status, 'requested');
  assert.deepEqual(asked.fitTimesMs, [0, 10, 20, 30, 40, 45, 50, 60, 70, 80]);
});
