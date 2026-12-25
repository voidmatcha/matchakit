import test from 'node:test';
import assert from 'node:assert/strict';
import { compareScrollLayers, compareScrollRepeats } from '@matchakit/motion-fit';
import type { ScrollCapture, ScrollTrialPlan } from '#motion-fit/types.js';

type Role = 'nav' | 'copy' | 'hero';
type Box = [number, number, number, number];
type Subject = ScrollCapture['subjects'][number] & { identity: { tag: string; attr: { id: string } } };
type Capture = ScrollCapture & {
  subjects: Subject[];
  trace: { action: { deltaY: number }; status?: string };
};
type Candidate = Capture & {
  kind: 'projection';
  timesMs: number[];
  offsetsPx: (number | null)[];
  boxes: Record<Role, (Box | null)[]>;
  error?: string;
};
type Plan = ScrollTrialPlan & { roles: string[]; timesMs: number[] };

function trial(): { plan: Plan; reference: Capture; candidate: Candidate } {
  const timesMs = Array.from({ length: 60 }, (_, i) => 16 * (i + 1));
  const offsetsPx = [0, ...timesMs.map((_, i) => i + 1)];
  const roles: Role[] = ['nav', 'copy', 'hero'];
  const boxes: Record<Role, (Box | null)[]> = {
    nav: offsetsPx.map(() => [1, 1, 100, 20]),
    copy: offsetsPx.map((s) => [2, 120 - s, 10, 20]),
    hero: offsetsPx.map((s) => [3, 200 - s * 0.5, 30, 40]),
  };
  const [input, ...frames] = offsetsPx.map((s, frame) => {
    const px: Record<string, number> = { documentPx: s };
    for (const role of roles)
      for (const [j, key] of ['x', 'y', 'width', 'height'].entries())
        px[role + '.' + key] = boxes[role][frame]![j];
    return { frame, ms: 10 + 16 * frame, rafMs: frame ? 10 + 16 * frame : null, px };
  });
  const plan = { roles, timesMs, deltaY: 60, clientX: 50, clientY: 100 };
  const subjects = roles.map((role) => ({
    role,
    visible: true,
    count: 1,
    selector: '#' + role,
    identity: { tag: 'div', attr: { id: role } },
  }));
  const trace = {
    input,
    frames,
    previousRafMs: 10,
    inputMs: 10,
    eventMs: 10,
    action: { type: 'wheel', deltaX: 0, deltaMode: 0, deltaY: 60, clientX: 50, clientY: 100 },
  };
  return {
    plan,
    reference: { trace, subjects } as Capture,
    candidate: { kind: 'projection', boxes, offsetsPx, timesMs: [...timesMs] } as Candidate,
  };
}

test('separate scroll, viewport layout and motion, include the unshifted pre-input box', () => {
  const f = trial();
  for (const box of f.candidate.boxes.copy) box![1] += 20;
  f.candidate.boxes.hero[0]![3] += 2;
  const r = compareScrollLayers(f);
  assert.equal(r.acceptanceEligible, false);
  assert.deepEqual(r.coverage, { planned: 3, measured: 3, unmeasured: 0 });
  const [nav, copy, hero] = r.rows;
  assert.deepEqual(
    r.rows.map((x) => x.group),
    ['static', 'scroll-only', 'additional'],
  );
  assert.equal(nav.status, 'pass');
  assert.equal(copy.status, 'fail');
  assert.equal(copy.relative.maxErrorPx, 0);
  assert.equal(copy.residual.maxErrorPx, 0);
  assert.equal(copy.layoutErrorPx, 20);
  assert.equal(hero.postInput.status, 'pass');
  assert.equal(hero.status, 'fail');
  assert.deepEqual(hero.absolute.failedFrames, [0]);
  assert.equal(hero.relative.maxErrorPx, 2);
  assert.equal(r.groups.additional.failed, 1);
  assert.equal(r.visual, 'unmeasured');
});

test('one frame, including the first, matters; no nearest frame or rounding', () => {
  const f = trial();
  f.candidate.boxes.hero[1]![0] += 0.5;
  assert.equal(compareScrollLayers(f).rows[2].status, 'pass');
  f.candidate.boxes.hero[1]![0] += 0.000001;
  const row = compareScrollLayers(f).rows[2];
  assert.deepEqual(row.absolute.failedFrames, [1]);
  assert.equal(row.status, 'fail');
  const moved = trial();
  for (const sample of moved.reference.trace.frames) sample.px['nav.x'] += 70;
  const jump = compareScrollLayers(moved).rows[0];
  assert.equal(jump.group, 'additional');
  assert.equal(jump.referenceOnsetMs, 16);
  assert.equal(jump.candidateOnsetMs, null);
});

test('identity and geometry gaps stay planned, even for a passing suffix', () => {
  const f = trial();
  f.reference.subjects[0].reason = 'hidden';
  f.candidate.boxes.copy[0] = null;
  f.reference.trace.frames[17].px['hero.y'] = null as never;
  const r = compareScrollLayers(f);
  assert.equal(r.coverage.unmeasured, 3);
  assert.equal(r.rows[0].reason, 'reference: hidden');
  assert.equal(r.rows[1].postInput.status, 'pass');
  assert.deepEqual(r.rows[2].absolute.missingFrames, [18]);
  assert.equal(r.rows[2].group, 'unknown');
  assert.equal(r.absolute.passed, 0);
  assert.equal(r.scroll.status, 'pass');
});

test('scroll divergence cannot be hidden by offsetting the box', () => {
  const f = trial();
  f.candidate.offsetsPx[5]! += 3;
  f.candidate.boxes.copy[5]![1] -= 3;
  const r = compareScrollLayers(f);
  assert.equal(r.rows[1].residual.status, 'pass');
  assert.equal(r.rows[1].status, 'fail');
  assert.equal(r.scroll.status, 'fail');
  assert.equal(r.rows[0].status, 'pass');
  assert.equal(r.status, 'fail');
});

test('reject missing or shifted clocks, input differences, duplicate subjects and dishonest prefixes', () => {
  for (const mutate of [
    (f) => f.reference.trace.frames.pop(),
    (f) => f.reference.trace.frames[2].rafMs++,
    (f) => f.reference.trace.frames[0].ms++,
    (f) => f.reference.trace.eventMs--,
    (f) => f.reference.trace.previousRafMs!--,
    (f) => (f.reference.trace.action.deltaY *= -1),
    (f) => f.candidate.timesMs.shift(),
    (f) => f.candidate.timesMs[1]++,
    (f) => f.reference.trace.frames[6].frame--,
    (f) => (f.reference.trace.input = null as never),
    (f) => (f.reference = null as never),
  ] as ((f: ReturnType<typeof trial>) => unknown)[]) {
    const f = trial();
    mutate(f);
    const r = compareScrollLayers(f);
    assert.equal(r.coverage.unmeasured, 3);
    assert.equal(r.timing.status, 'unmeasured');
    assert.equal(r.status, 'unmeasured');
  }
  const f = trial();
  f.plan.roles.push('nav');
  assert.throws(() => compareScrollLayers(f), /plan/);
});

test('two observed captures require a fresh matching binding per role', () => {
  const f = trial();
  f.candidate = structuredClone(f.reference) as Candidate;
  assert.equal(compareScrollLayers(f).status, 'pass');
  f.candidate.subjects[0].identity.attr.id = 'other';
  f.candidate.subjects.push(f.candidate.subjects[1]);
  f.candidate.subjects.splice(2, 1);
  assert.equal(compareScrollLayers(f).coverage.unmeasured, 3);
});



test('retain reference groups, onset and denominators when the candidate loses a binding or clock', () => {
  const f = trial();
  f.candidate = structuredClone(f.reference) as Candidate;
  f.candidate.subjects[2].identity = { attr: { id: 'hero' }, tag: 'div' };
  assert.equal(compareScrollLayers(f).status, 'pass');
  delete f.candidate.subjects[2].visible;
  delete f.candidate.subjects[1].count;
  const result = compareScrollLayers(f);
  assert.equal(result.groups.additional.unmeasured, 1);
  assert.equal(result.groups['scroll-only'].unmeasured, 1);
  assert.equal(result.rows[2].referenceResidualOnsetMs, 32);
  assert.equal(result.rows[1].referenceResidualOnsetMs, null);
  f.candidate.trace.eventMs++;
  assert.equal(compareScrollLayers(f).groups.additional.unmeasured, 1);
});

test('an identical stationary scroller cannot demonstrate wheel fidelity', () => {
  const f = trial();
  for (const row of f.reference.trace.frames) row.px.documentPx = 0;
  f.candidate = structuredClone(f.reference) as Candidate;
  const result = compareScrollLayers(f);
  assert.equal(result.scroll.exercised, false);
  assert.equal(result.status, 'unmeasured');
});

test('partial predictions, anonymous roles and missing scroll reads cannot pass', () => {
  const f = trial();
  f.candidate.error = 'partial';
  assert.equal(compareScrollLayers(f).status, 'unmeasured');
  delete f.candidate.error;
  f.candidate.offsetsPx[7] = null;
  f.reference.trace.input.px['copy.width'] = 0;
  f.candidate.boxes.copy[0]![2] = 0;
  delete (f.reference.subjects[0] as Partial<Subject>).identity;
  const r = compareScrollLayers(f);
  assert.equal(r.status, 'unmeasured');
  assert.equal(r.coverage.measured, 1);
  assert.deepEqual(r.scroll.missingFrames, [7]);
  assert.equal(r.rows[2].residual.status, 'unmeasured');
});

test('each role needs both geometry and an exercised matching scroll for a joint pass', () => {
  const f = trial();
  const equal = compareScrollLayers(f);
  assert.deepEqual(equal.joint, { passed: 3, failed: 0, unmeasured: 0 });
  f.candidate.offsetsPx[5]! += 1;
  const changed = compareScrollLayers(f);
  assert.equal(changed.absolute.passed, 3);
  assert.deepEqual(changed.joint, { passed: 0, failed: 3, unmeasured: 0 });
  assert.equal(changed.jointGroups.static.failed, 1);
  assert.equal(changed.jointGroups.additional.failed, 1);
  assert.equal(changed.rows[1].jointStatus, 'fail');
  f.candidate.boxes.hero[1] = null;
  assert.equal(compareScrollLayers(f).joint.unmeasured, 1);
  f.candidate.offsetsPx[1] = null;
  assert.equal(compareScrollLayers(f).joint.unmeasured, 3);
  for (const row of f.reference.trace.frames) row.px.documentPx = 0;
  f.candidate = structuredClone(f.reference) as Candidate;
  assert.equal(compareScrollLayers(f).joint.unmeasured, 3);
});

test('do not coerce clocks, ignore incomplete flags or disregard the planned input epoch', () => {
  for (const change of [
    (f) => { f.plan.inputMs = 26; },
    (f) => { f.reference.trace.status = 'incomplete'; },
    (f) => { f.reference.trace.frames[0].ms = f.reference.trace.frames[0].rafMs = '26' as never; },
    (f) => { f.reference.trace.frames[0].endMs = 42; },
    (f) => { f.reference.trace.input.endMs = 9; },
  ] as ((f: ReturnType<typeof trial>) => unknown)[]) {
    const f = trial();
    change(f);
    const r = compareScrollLayers(f);
    assert.equal(r.status, 'unmeasured');
    assert.equal(r.joint.passed, 0);
    assert.equal(r.timing.status, 'unmeasured');
  }
  const f = trial();
  f.plan.inputMs = 10;
  assert.equal(compareScrollLayers(f).status, 'pass');
  f.plan.inputMs = null as never;
  assert.throws(() => compareScrollLayers(f), /plan/);
});

test('an observed binding cannot overrule contradictory expected identity metadata', () => {
  for (const identity of [{ tag: 'other' }, { tag: 'div', attr: { id: 'changed' } }, null]) {
    const f = trial();
    f.reference.subjects[1].expectedIdentity = identity as never;
    assert.equal(compareScrollLayers(f).rows[1].status, 'unmeasured');
  }
});

test('all repeat pairs matter and the half-spread bound uses the same frame and axis', () => {
  const { plan, reference } = trial();
  const captures = [reference, structuredClone(reference), structuredClone(reference)];
  const read = () => compareScrollRepeats({ plan, captures });
  const clean = read();
  assert.equal(clean.status, 'pass');
  assert.equal(clean.pairCount, 3);
  assert.equal(clean.joint.passed, 3);
  assert.equal(clean.acceptanceEligible, false);
  captures[1].trace.frames[5].px['copy.y'] -= 0.5;
  captures[2].trace.frames[5].px['copy.y'] += 0.5;
  captures[1].trace.input.px['copy.width'] -= 0.25;
  captures[2].trace.input.px['copy.height'] += 0.25;
  const edge = read().rows[1];
  assert.equal(edge.status, 'fail');
  assert.equal(edge.minimumWorstErrorPx, 0.5);
  assert.deepEqual(edge.incompatibleFrames, []);
  captures[2].trace.frames[5].px['copy.y'] += 1;
  captures[2].trace.input.px['copy.width'] += 2;
  const broken = read();
  assert.equal(broken.status, 'fail');
  assert.equal(broken.rows[1].minimumWorstErrorPx, 1.125);
  assert.deepEqual(broken.rows[1].incompatibleFrames, [0, 6]);
  assert.equal(broken.rows[0].status, 'pass');
  assert.equal(broken.rows[1].measuredPairs, 3);
  assert.deepEqual(compareScrollRepeats({plan, captures: [...captures].reverse()}).rows, broken.rows);
});

test('repeats never claim a common-input bound for missing roles, unequal scroll or incomplete visits', () => {
  const { plan, reference, candidate } = trial();
  const other = structuredClone(reference);
  const run = (captures: (Capture | null)[]) => compareScrollRepeats({ plan, captures });
  other.trace.frames[2].px.documentPx += 0.1;
  other.trace.frames[2].px['copy.x'] += 4;
  const shifted = run([reference, other]);
  assert.equal(shifted.sameScroll, false);
  assert.equal(shifted.rows[1].minimumWorstErrorPx, null);
  assert.equal(shifted.rows[1].incompatibleFrames, null);
  other.trace.frames[2].px.documentPx = reference.trace.frames[2].px.documentPx;
  other.subjects[2].visible = false;
  const mixed = run([reference, other]);
  assert.equal(mixed.status, 'unmeasured');
  assert.equal(mixed.rows[1].minimumWorstErrorPx, 2);
  assert.equal(mixed.rows[2].minimumWorstErrorPx, null);
  const missing = run([reference, other, null]);
  assert.equal(missing.rows[1].measuredPairs, 1);
  assert.equal(missing.joint.unmeasured, 3);
  assert.equal(missing.rows[1].minimumWorstErrorPx, null);
  assert.throws(() => run([reference, candidate]), /capture/i);
  assert.throws(() => run([reference]), /capture/i);
  assert.throws(() => run(Array(9).fill(reference)), /capture/i);
  const offset = structuredClone(reference);
  const t = offset.trace;
  t.inputMs = ++t.previousRafMs!;
  t.eventMs++;
  t.input.ms++;
  for (const f of t.frames) { f.ms++; f.rafMs++; }
  assert.equal(run([reference, offset]).sameClock, false);
  assert.equal(run([reference, offset]).status, 'unmeasured');
});



test('a truncated role stays lost even when all numeric boxes were filled in later', () => {
  const f = trial();
  f.reference.trace.lostKeys = [{ key: 'hero.y', frame: 2 }];
  f.reference.subjects[1].lostFrame = 3;
  assert.deepEqual(compareScrollLayers(f).joint, { passed: 1, failed: 0, unmeasured: 2 });
  f.reference.trace.lostKeys.push({ key: 'documentPx', frame: 3 });
  assert.equal(compareScrollLayers(f).joint.unmeasured, 3);
  f.reference.trace.lostKeys = [{ key: 'hero.x', frame: -1 }];
  assert.equal(compareScrollLayers(f).timing.status, 'unmeasured');
});

test('repeat eligibility is symmetric when only one document exceeds the movement threshold', () => {
  const { plan, reference } = trial();
  const moved = structuredClone(reference);
  for (const frame of reference.trace.frames) frame.px.documentPx = 0.49;
  for (const frame of moved.trace.frames) frame.px.documentPx = 0.51;
  for (const captures of [[reference, moved], [moved, reference]]) {
    const result = compareScrollRepeats({ plan, captures });
    assert.equal(result.status, 'unmeasured');
    assert.equal(result.joint.unmeasured, 3);
    assert.equal(result.rows[0].minimumWorstErrorPx, null);
  }
});
