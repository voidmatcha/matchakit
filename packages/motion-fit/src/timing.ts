import { frameGap } from './frame-gap.js';

export type TimingSide = 'ref' | 'repeat' | 'impl';
export type TimingPair = 'ref-repeat' | 'ref-impl' | 'repeat-impl';
export type TimingPlan = {
  targetsMs: readonly number[];
  maxGapMs: number;
  /** A full turn in the subject's units. Omit for nonperiodic motion. */
  period?: number;
  /** Absolute units, units per second and total units traveled. */
  limits: { position: number; speed: number; path: number };
} & ({ clock: 'input'; inputEvent?: string } | { clock: 'wall'; wallDriftMs: number });

export interface TimedVisit {
  id: string;
  subjectKey: string;
  width: number;
  height: number;
  unit: string;
  incomplete?: boolean;
  /** Required on the input clock. */
  inputMs?: number;
  /** Trusted event label on the elapsed page clock. */
  inputEvent?: string;
  frames: readonly {
    ms: number;
    /** Required on the wall clock. */
    wallMs?: number;
    value: number | null;
    gapBefore?: boolean;
    incomplete?: boolean;
    reason?: string | null;
  }[];
}

type Diagnostic = { diagnosticOnly: true; acceptanceEligible: false };
type Observation = { value: number; bracketMs: [number, number] };
type Receipt = Partial<Omit<TimedVisit, 'frames' | 'incomplete'>> & {
  frameCount?: number;
  firstFrameOffsetMs?: number;
} & (
    | { issue: string; points?: never; intervals?: never }
    | {
        issue?: never;
        points: (
          | (Observation & { first: number; last: number; issue?: never })
          | { issue: string; bracketMs?: [number, number] }
        )[];
        intervals: (
          { path: number; speed: number; issue?: never } | { issue: string; gapMs?: [number, number] }
        )[];
      }
  );
export type ScheduledErrors = {
  planned: number;
  observed: number;
  errors: (number | null)[];
  maximum: number | null;
  exceeded: number;
};
export type TimingComparison = Record<'position' | 'speed' | 'path', ScheduledErrors> & {
  issue?: string;
  /** All compared positions, including scheduled targets. Direct means both clocks have an exact reading. */
  positionEvidence: Record<
    'direct' | 'interpolated',
    {
      compared: number;
      exceeded: number;
      maximum: number | null;
      worstMs: number | null;
    }
  >;
  /** Union of measured instants strictly between targets in valid intervals. */
  interior: {
    compared: number;
    bothObserved: number;
    leftInterpolated: number;
    rightInterpolated: number;
    skippedIntervals: number;
    maximum: number | null;
    exceeded: number;
    issue?: string;
    worst: { ms: number; interval: number; left: Observation; right: Observation } | null;
  };
};
export type TimedMotionReport = Diagnostic & {
  status: 'unresolved' | 'reference-variable' | 'different' | 'within-limits';
  plan: TimingPlan;
  samples: Record<TimingSide, Receipt>;
  pairs: Record<TimingPair, TimingComparison>;
  stationary: TimingSide[];
};
export interface TimingReadRequest {
  ms: number;
  /** Largest absolute position error above the declared limit, or zero for sparse coverage. */
  excess: number;
  evidence: { pair: TimingPair; missing: TimingSide; bracketMs: [number, number]; excess: number }[];
}
export type TimingReads = Diagnostic & {
  status: 'requested' | 'not-requested' | 'blocked';
  report: TimedMotionReport;
  requests: TimingReadRequest[];
  truncated: boolean;
  /** Pair intervals without any exact simultaneous observations, including boundaries. */
  sparseIntervals: number;
};
export type ExitReport = Diagnostic & {
  status: 'unresolved' | 'different' | 'one-way';
  planned: number;
  observed: number;
  missing: string[];
  remaining: string[];
  reentered: { ms: number; key: string }[];
  issues: (string | { ms: number; key?: string; reason: string })[];
  bracketMs?: [number, number];
};
// Internal shapes. The plan is loose so that invalid input can be checked.
type Measure = 'position' | 'speed' | 'path';
type AnyPlan = {
  clock: 'input' | 'wall';
  targetsMs: readonly number[];
  maxGapMs: number;
  period?: number;
  limits: Record<Measure, number>;
  inputEvent?: string;
  wallDriftMs?: number;
};
type Visits = Partial<Record<TimingSide, TimedVisit | null>>;
type Measured = Extract<Receipt, { issue?: never }>;
type Point = Measured['points'][number];
type Interval = Measured['intervals'][number];
type Sampled =
  | { issue: string; points?: never; intervals?: never }
  | { issue?: never; points: Point[]; intervals: Interval[] };
// A point or an interval, read through the fields of the measure at hand.
type Entry = Record<Measure | 'value' | 'first' | 'last', number> & { issue?: string };
type Timeline = { times: number[]; frames: TimedVisit['frames'] };
type PositionSummary = TimingComparison['positionEvidence']['direct'];
type Observe = (
  pair: TimingPair,
  interval: number,
  ms: number,
  error: number,
  left: [number, number],
  right: [number, number],
) => void;
type Choice = TimingReadRequest['evidence'][number] & { ms: number };
type Group = { direct: boolean; confirmed: boolean; choices: Choice[]; sparse?: Choice; truncated?: boolean };

// Offline scalar tracks, paired on a declared clock. No shift search or
// frame replacement. A diagnostic can never promote a screenshot result.
const flags: Diagnostic = { diagnosticOnly: true, acceptanceEligible: false };
const sides: TimingSide[] = ['ref', 'repeat', 'impl'];
const measures: Measure[] = ['position', 'speed', 'path'];
const finite: (x: unknown) => x is number = Number.isFinite as (x: unknown) => x is number;
const named = (x: unknown): x is string => typeof x === 'string' && !!x.trim();

function difference(a: number, b: number, period: number | undefined) {
  if (!period) return b - a;
  const delta = (b - a) % period;
  if (Math.abs(delta) === period / 2) return NaN; // Ambiguous direction.
  return Math.abs(delta) < period / 2 ? delta : delta - Math.sign(delta) * period;
}

function sample(visit: TimedVisit, plan: AnyPlan, times: number[]): Sampled {
  const { clock, targetsMs, maxGapMs, period, wallDriftMs } = plan;
  const { frames, inputMs } = visit;
  if (
    !Array.isArray(frames) ||
    frames.length < 2 ||
    frames.length > 100000 ||
    (clock === 'input' && !(finite(inputMs) && inputMs! >= 0))
  )
    return { issue: 'incomplete-visit' };
  for (const [i, row] of frames.entries()) {
    if (row?.incomplete || row?.reason) return { issue: 'incomplete-visit' };
    if (!finite(row?.ms) || row.ms < 0 || (i && row.ms <= frames[i - 1].ms))
      return { issue: 'invalid-frame-clock' };
    const t = clock === 'input' ? row.ms - inputMs! : row.wallMs;
    if (!finite(t) || (i && t <= times[i - 1])) return { issue: 'invalid-clock' };
    if (clock === 'wall' && Math.abs(t - frames[0].wallMs! - (row.ms - frames[0].ms)) > wallDriftMs!)
      return { issue: 'wall-clock-jump' };
    times.push(t);
  }
  const elapsedGap = frameGap(frames, maxGapMs);
  const wallGap = clock === 'wall' && frameGap(frames, maxGapMs, 'wallMs');
  const edge = (i: number) => {
    if (frames[i].gapBefore || elapsedGap(i) || (wallGap && wallGap(i))) return 'frame-gap';
    const a = frames[i - 1].value,
      b = frames[i].value;
    if (!finite(a) || !finite(b)) return 'missing-value';
    if (!finite(difference(a, b, period))) return 'ambiguous-step';
  };
  let i = 0;
  const points = targetsMs.map((t): Point => {
    while (i < times.length && times[i] < t) i++;
    if (i === times.length || (!i && times[i] !== t)) return { issue: 'uncovered' };
    const first = times[i] === t ? i : i - 1;
    const issue = first === i ? null : edge(i);
    const a = frames[first].value;
    const bracketMs: [number, number] = [times[first], times[i]];
    if (issue || !finite(a)) return { bracketMs, issue: issue || 'missing-value' };
    const value =
      first === i
        ? a
        : a + difference(a, frames[i].value!, period) * ((t - times[first]) / (times[i] - times[first]));
    return finite(value) ? { bracketMs, value, first, last: i } : { bracketMs, issue: 'overflow' };
  });
  // Integrate every intervening step. Equal scheduled endpoints alone
  // cannot distinguish an idle layer from a reversal or a complete turn.
  const intervals = points.slice(1).map((b, index): Interval => {
    const a = points[index] as Entry;
    if (a.issue || b.issue) return { issue: a.issue || b.issue! };
    let prior = a.value,
      path = 0,
      displacement = 0;
    for (let j = a.first + 1; j <= (b as Entry).last; j++) {
      const issue = edge(j);
      if (issue) return { issue, gapMs: [times[j - 1], times[j]] };
      const value = j === (b as Entry).last ? (b as Entry).value : frames[j].value!;
      const delta = difference(prior, value, period);
      displacement += delta;
      path += Math.abs(delta);
      prior = value;
    }
    const speed = (displacement * 1000) / (targetsMs[index + 1] - targetsMs[index]);
    return finite(path) && finite(speed) ? { path, speed } : { issue: 'overflow' };
  });
  return { points, intervals };
}

function distance(a: number, b: number, period: number | undefined) {
  const d = Math.abs(b - a);
  // Opposite points have a known distance even if direction is ambiguous.
  return period ? Math.min(d % period, period - (d % period)) : d;
}

// Split direct evidence from estimates across both scheduled and intermediate
// instants. An empty group has no measured maximum, even on matching tracks.
function positionSummary(): PositionSummary {
  return { compared: 0, exceeded: 0, maximum: null, worstMs: null };
}

function recordPosition(group: PositionSummary, ms: number, error: number, limit: number) {
  group.compared++;
  if (error > limit) group.exceeded++;
  if (group.maximum === null || error > group.maximum || (error === group.maximum && ms < group.worstMs!)) {
    group.maximum = error;
    group.worstMs = ms;
  }
}

function emptyInterior(skippedIntervals: number): TimingComparison['interior'] {
  return {
    compared: 0,
    bothObserved: 0,
    leftInterpolated: 0,
    rightInterpolated: 0,
    exceeded: 0,
    maximum: null,
    worst: null,
    skippedIntervals,
  };
}

// Compare the union of recorded instants strictly inside each planned
// interval. Each cursor follows consecutive frames on its own clock.
// Interval validation has already rejected gaps, missing values and turns
// of ambiguous direction. Preserve the exact brackets of the worst error.
function compareInterior(
  left: Timeline,
  right: Timeline,
  a: Receipt,
  b: Receipt,
  plan: AnyPlan,
  evidence: TimingComparison['positionEvidence'],
  pair: TimingPair,
  observe: Observe | undefined,
) {
  const { targetsMs, period, limits } = plan;
  const summary = emptyInterior(0);
  function cursor({ times, frames }: Timeline) {
    let i: number;
    return {
      start(point: Point, ms: number) {
        i = (point as Entry).last + Number(times[(point as Entry).last] === ms);
      },
      next() {
        return times[i];
      },
      bracket(ms: number): [number, number] {
        return [times[i] === ms ? ms : times[i - 1], times[i]];
      },
      value(ms: number) {
        if (times[i] === ms) return frames[i].value!;
        const base = frames[i - 1].value!;
        return (
          base +
          difference(base, frames[i].value!, period) * ((ms - times[i - 1]) / (times[i] - times[i - 1]))
        );
      },
      advance(ms: number) {
        if (times[i] === ms) i++;
      },
    };
  }
  const x = cursor(left),
    y = cursor(right);
  for (let k = 0; k < targetsMs.length - 1; k++) {
    if (a.intervals![k].issue || b.intervals![k].issue) {
      summary.skippedIntervals++;
      continue;
    }
    x.start(a.points![k], targetsMs[k]);
    y.start(b.points![k], targetsMs[k]);
    for (;;) {
      const ms = Math.min(x.next(), y.next());
      if (ms >= targetsMs[k + 1]) break;
      const v = x.value(ms),
        w = y.value(ms);
      const error = distance(v, w, period);
      if (!finite(error)) return { ...summary, issue: 'overflow' };
      if (observe) observe(pair, k, ms, error, x.bracket(ms), y.bracket(ms));
      const direct = x.next() === ms && y.next() === ms;
      recordPosition(direct ? evidence.direct : evidence.interpolated, ms, error, limits.position);
      summary.compared++;
      if (x.next() !== ms) summary.leftInterpolated++;
      else if (y.next() !== ms) summary.rightInterpolated++;
      else summary.bothObserved++;
      if (error > limits.position) summary.exceeded++;
      if (summary.maximum === null || error > summary.maximum) {
        summary.maximum = error;
        summary.worst = {
          ms,
          interval: k,
          left: { value: v, bracketMs: x.bracket(ms) },
          right: { value: w, bracketMs: y.bracket(ms) },
        };
      }
      x.advance(ms);
      y.advance(ms);
    }
  }
  return summary;
}

function compare(
  a: Receipt,
  b: Receipt,
  plan: AnyPlan,
  leftTimeline: Timeline,
  rightTimeline: Timeline,
  pair: TimingPair,
  observe: Observe | undefined,
): TimingComparison {
  const { limits, period, targetsMs } = plan;
  const issue =
    a.issue ||
    b.issue ||
    (a.id === b.id || leftTimeline.frames === rightTimeline.frames
      ? 'reused-visit'
      : a.inputEvent !== b.inputEvent
        ? 'input-event-mismatch'
        : (['subjectKey', 'unit', 'width', 'height'] as const).some((k) => a[k] !== b[k])
          ? 'unpaired-visits'
          : null);
  const evidence = { direct: positionSummary(), interpolated: positionSummary() };
  const stats = { positionEvidence: evidence } as TimingComparison;
  if (issue) stats.issue = issue;
  for (const key of measures) {
    const point = key === 'position';
    const kind = point ? 'points' : 'intervals';
    const errors = targetsMs.slice(point ? 0 : 1).map((_, i) => {
      const left = a[kind]?.[i] as Entry | undefined,
        right = b[kind]?.[i] as Entry | undefined;
      if (issue || !left || !right || left.issue || right.issue) return null;
      const error = point ? distance(left.value, right.value, period) : Math.abs(right[key] - left[key]);
      if (!finite(error)) return null;
      if (point) {
        const direct = left.first === left.last && right.first === right.last;
        recordPosition(
          direct ? evidence.direct : evidence.interpolated,
          targetsMs[i],
          error,
          limits.position,
        );
      }
      return error;
    });
    const observed = errors.filter(finite);
    stats[key] = {
      errors,
      planned: errors.length,
      observed: observed.length,
      maximum: observed.length ? Math.max(...observed) : null,
      exceeded: observed.filter((x) => x > limits[key]).length,
    };
  }
  stats.interior = issue
    ? emptyInterior(targetsMs.length - 1)
    : compareInterior(leftTimeline, rightTimeline, a, b, plan, evidence, pair, observe);
  return stats;
}

// Use absolute epoch targets for a controlled wall clock, or offsets
// from each visit's independently observed input. Period is optional.
/** Compare three independent recordings on a declared clock. Invalid plans throw. */
export function compareTimedMotion(
  visits: Partial<Record<TimingSide, TimedVisit | null>>,
  plan: TimingPlan,
): TimedMotionReport {
  return analyzeTiming(visits, plan);
}

function analyzeTiming(visits: Visits, plan: AnyPlan, observe?: Observe): TimedMotionReport {
  const { clock, targetsMs, maxGapMs, wallDriftMs, limits, period } = (plan ?? {}) as AnyPlan;
  if (
    !['input', 'wall'].includes(clock) ||
    (plan.inputEvent !== undefined && (clock !== 'input' || !named(plan.inputEvent))) ||
    !finite(maxGapMs) ||
    maxGapMs <= 0 ||
    (clock === 'wall' && (!finite(wallDriftMs) || wallDriftMs! < 0)) ||
    (period !== undefined && !(finite(period) && period > 0)) ||
    !Array.isArray(targetsMs) ||
    targetsMs.length < 2 ||
    targetsMs.length > 4096 ||
    Array.from(targetsMs).some((t, i) => !finite(t) || (i && t <= targetsMs[i - 1])) ||
    measures.some((k) => !finite(limits?.[k]) || limits[k] < 0)
  )
    throw TypeError('Declare a clock, increasing targets, gap budget and all three limits');
  const timelines = {} as Record<TimingSide, Timeline>;
  const samples = Object.fromEntries(
    sides.map((side): [TimingSide, Receipt] => {
      const row = visits?.[side];
      const times: number[] = [];
      timelines[side] = { times, frames: row?.frames! };
      const invalid =
        !named(row?.id) ||
        !named(row.subjectKey) ||
        !named(row.unit) ||
        row.incomplete ||
        ![row.width, row.height].every((x) => Number.isInteger(x) && x > 0);
      const receipt: {
        id?: string;
        subjectKey?: string;
        width?: number;
        height?: number;
        unit?: string;
        frameCount?: number;
        inputMs?: number;
        inputEvent?: string;
        firstFrameOffsetMs?: number;
      } = {
        id: row?.id,
        subjectKey: row?.subjectKey,
        width: row?.width,
        height: row?.height,
        unit: row?.unit,
        frameCount: row?.frames?.length,
      };
      if (clock === 'input') {
        receipt.inputMs = row?.inputMs;
        if (row?.inputEvent !== undefined) receipt.inputEvent = row.inputEvent;
        if (finite(row?.frames?.[0]?.ms) && finite(row.inputMs))
          receipt.firstFrameOffsetMs = row.frames[0].ms - row.inputMs;
        if (
          !invalid &&
          ((row!.inputEvent !== undefined && !named(row!.inputEvent)) ||
            (plan.inputEvent !== undefined && plan.inputEvent !== row!.inputEvent))
        )
          return [side, { ...receipt, issue: 'input-event-mismatch' }];
      }
      return [side, { ...receipt, ...(invalid ? { issue: 'invalid-visit' } : sample(row!, plan, times)) }];
    }),
  ) as Record<TimingSide, Receipt>;
  const pairs = {} as Record<TimingPair, TimingComparison>;
  for (const [a, b] of [
    ['ref', 'repeat'],
    ['ref', 'impl'],
    ['repeat', 'impl'],
  ] as const) {
    const pair = (a + '-' + b) as TimingPair;
    pairs[pair] = compare(samples[a], samples[b], plan, timelines[a], timelines[b], pair, observe);
  }
  const missing = Object.values(pairs).some(
    (pair) => pair.interior.issue || measures.some((k) => pair[k].observed < pair[k].planned),
  );
  const outside = (pair: TimingComparison) =>
    pair.interior.exceeded || measures.some((k) => pair[k].exceeded);
  const stationary = sides.filter((side) => samples[side].intervals?.every((i) => (i as Entry).path === 0));
  let status: TimedMotionReport['status'] = 'within-limits';
  if (missing || (stationary.includes('ref') && stationary.includes('repeat'))) status = 'unresolved';
  else if (outside(pairs['ref-repeat']) || stationary.includes('ref') || stationary.includes('repeat'))
    status = 'reference-variable';
  else if (stationary.includes('impl') || outside(pairs['ref-impl']) || outside(pairs['repeat-impl']))
    status = 'different';
  const recordedPlan = { ...plan, targetsMs: [...targetsMs], limits: { ...limits } };
  return { ...flags, status, plan: recordedPlan as TimingPlan, samples, pairs, stationary };
}

// Keep the worst excesses first. Spend spare slots on measured instants
// farthest from the window edges and all previously selected times.
// The candidates are in time order within each excess, so earlier ties win.
function distribute(ranked: TimingReadRequest[], budget: number, targets: readonly number[]) {
  if (ranked.length <= budget || ranked[budget - 1].excess > 0) return ranked.slice(0, budget);
  const chosen = ranked.filter((r) => r.excess > 0);
  const pool = ranked.slice(chosen.length);
  const distance = pool.map((r) => Math.min(r.ms - targets[0], targets.at(-1)! - r.ms));
  for (let i = 0; i < budget; i++) {
    if (chosen.length === i) {
      const next = distance.indexOf(Math.max(...distance));
      chosen.push(pool[next]);
      distance[next] = -1;
    }
    for (let j = 0; j < pool.length; j++)
      distance[j] = Math.min(distance[j], Math.abs(pool[j].ms - chosen[i].ms));
  }
  return chosen;
}

// Review-only resampling advice. Keep the original report even if new
// observations could later resolve the disagreement. Never schedule a
// synthetic midpoint, a held-out time, or a shift of the input origin.
/** Advise fresh measurements. Preserve the input plan and original comparison. */
export function planTimingReads(
  visits: Partial<Record<TimingSide, TimedVisit | null>>,
  plan: TimingPlan,
  {
    maxExtraTimes = 8,
    reservedTimesMs = [],
    reservedMarginMs = 0,
  }: { maxExtraTimes?: number; reservedTimesMs?: readonly number[]; reservedMarginMs?: number } = {},
): TimingReads {
  if (
    !Number.isInteger(maxExtraTimes) ||
    maxExtraTimes < 1 ||
    maxExtraTimes > 256 ||
    !finite(reservedMarginMs) ||
    reservedMarginMs < 0 ||
    !Array.isArray(reservedTimesMs) ||
    reservedTimesMs.length > 4096 ||
    !Array.from(reservedTimesMs).every(finite)
  )
    throw TypeError('Declare a 1–256 time budget, finite reservations and a nonnegative margin');
  // Suppressing output alone would let withheld values influence the ordering,
  // or suppress advice entirely. Reject overlaps before looking at any values.
  const reserved = new Set(reservedTimesMs);
  if (reserved.size) {
    for (const side of sides) {
      const visit = visits?.[side];
      if (!Array.isArray(visit?.frames) || visit!.frames.length > 100000) continue;
      for (const frame of visit!.frames) {
        const ms = plan?.clock === 'input' ? frame?.ms - visit!.inputMs! : frame?.wallMs;
        if (reserved.has(ms!))
          throw RangeError('A reserved validation timestamp is already in the recording');
      }
    }
  }
  const ordered = [...reserved].sort((a, b) => a - b);
  function nearReservation(ms: number) {
    let lo = 0,
      hi = ordered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ordered[mid] < ms) lo = mid + 1;
      else hi = mid;
    }
    return (
      (lo > 0 && ms - ordered[lo - 1] <= reservedMarginMs) ||
      (lo < ordered.length && ordered[lo] - ms <= reservedMarginMs)
    );
  }
  const groups = new Map<string, Group>();
  const rank = (a: { ms: number; excess: number }, b: { ms: number; excess: number }) =>
    b.excess - a.excess || a.ms - b.ms;
  // Keep at most three candidates for each pair and interval, independent
  // of frame rate. A later direct miss suppresses the entire group's advice.
  function observe(
    pair: TimingPair,
    interval: number,
    ms: number,
    error: number,
    left: [number, number],
    right: [number, number],
  ) {
    const key = pair + ':' + interval;
    if (!groups.has(key)) groups.set(key, { direct: false, confirmed: false, choices: [] });
    const group = groups.get(key)!;
    const x = left[0] !== left[1],
      y = right[0] !== right[1];
    const excess = Math.max(0, error - plan.limits.position);
    if (!x && !y) {
      group.direct = true;
      if (excess > 0) group.confirmed = true;
      return;
    }
    if ((x && y) || group.confirmed || (ordered.length && nearReservation(ms))) return;
    const choices = group.choices;
    const missing = pair.split('-')[x ? 0 : 1] as TimingSide;
    const entry = { ms, excess, pair, missing, bracketMs: x ? left : right };
    if (!excess) {
      if (!group.direct && !choices.length && (!group.sparse || ms < group.sparse.ms)) group.sparse = entry;
      return;
    }
    if (choices.length === 3) {
      group.truncated = true;
      if (rank(choices[2], entry) <= 0) return;
    }
    choices.push(entry);
    choices.sort(rank);
    if (choices.length > 3) choices.pop();
  }
  const report = analyzeTiming(visits, plan, observe);
  const result: Omit<TimingReads, 'status'> = {
    ...flags,
    report,
    requests: [],
    truncated: false,
    sparseIntervals: 0,
  };
  if (report.status === 'unresolved') return { ...result, status: 'blocked' };
  // Scheduled points belong to both adjacent intervals. A direct breach at
  // a shared boundary rules out an interpolation-only diagnosis on either.
  for (const [pair, stats] of Object.entries(report.pairs)) {
    const [a, b] = pair.split('-').map((side) => report.samples[side as TimingSide].points!);
    plan.targetsMs.forEach((ms, i) => {
      const record = (k: number) =>
        observe(pair as TimingPair, k, ms, stats.position.errors[i]!, a[i].bracketMs!, b[i].bracketMs!);
      if (i > 0) record(i - 1);
      if (i < a.length - 1) record(i);
    });
  }
  const times = new Map<number, TimingReadRequest>();
  for (const group of groups.values()) {
    if (!group.direct) result.sparseIntervals++;
    if (group.confirmed) continue;
    if (group.truncated) result.truncated = true;
    if (!group.direct && !group.choices.length && group.sparse) group.choices.push(group.sparse);
    for (const choice of group.choices) {
      const { ms, excess, ...evidence } = choice;
      if (!times.has(ms)) times.set(ms, { ms, excess, evidence: [] });
      const request = times.get(ms)!;
      request.excess = Math.max(request.excess, excess);
      if (!request.evidence.some((row) => row.pair === choice.pair))
        request.evidence.push({ ...evidence, excess });
    }
  }
  result.requests = distribute([...times.values()].sort(rank), maxExtraTimes, plan.targetsMs);
  result.truncated ||= times.size > maxExtraTimes;
  return { ...result, status: times.size ? 'requested' : 'not-requested' };
}

// For a confirmed one-way exit. Members can leave in any order, but a
// member that left must stay gone. Supply stable IDs, never slot indices.
/** Inspect stable outgoing identities for unexpected reentry, independent of order. */
export function inspectExit(
  frames: readonly {
    ms: number;
    present: readonly string[] | null;
    gapBefore?: boolean;
    incomplete?: boolean;
  }[],
  { ids, fromMs, toMs, maxGapMs }: { ids: readonly string[]; fromMs: number; toMs: number; maxGapMs: number },
): ExitReport {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 4096 ||
    !Array.from(ids).every(named) ||
    new Set(ids).size !== ids.length ||
    ![fromMs, toMs, maxGapMs].every(finite) ||
    fromMs >= toMs ||
    maxGapMs <= 0
  )
    throw TypeError('Declare unique exit IDs, window and gap budget');
  const result: ExitReport = {
    ...flags,
    status: 'unresolved',
    planned: ids.length,
    observed: 0,
    missing: [],
    remaining: [],
    reentered: [],
    issues: [],
  };
  if (
    !Array.isArray(frames) ||
    frames.length < 2 ||
    frames.length > 100000 ||
    Array.from(frames).some((f, i) => !finite(f?.ms) || (i && f.ms <= frames[i - 1].ms))
  )
    return { ...result, issues: ['invalid-frame-clock'] };
  const first = frames.findLastIndex((f) => f.ms <= fromMs);
  const last = frames.findIndex((f) => f.ms >= toMs);
  if (first < 0 || last < 0) return { ...result, issues: ['uncovered'] };
  const planned = new Set(ids),
    seen: Set<string> = new Set(),
    gone: Set<string> = new Set();
  let active: Set<string> = new Set(),
    total = 0;
  const gapAt = frameGap(frames, maxGapMs);
  result.bracketMs = [frames[first].ms, frames[last].ms];
  for (let i = first; i <= last; i++) {
    const { ms, present } = frames[i];
    if (i > first && (frames[i].gapBefore || gapAt(i))) result.issues.push({ ms, reason: 'frame-gap' });
    if (Array.isArray(present) && (total += present.length) > 2000000) {
      result.issues.push({ ms, reason: 'observation-budget' });
      break;
    }
    if (frames[i].incomplete || !Array.isArray(present) || !Array.from(present).every(named)) {
      result.issues.push({ ms, reason: 'missing-observation' });
      continue;
    }
    const current = new Set<string>();
    for (const key of present) {
      if (!planned.has(key)) continue;
      if (current.has(key)) result.issues.push({ ms, key, reason: 'ambiguous-id' });
      if (gone.delete(key)) result.reentered.push({ ms, key });
      current.add(key);
      seen.add(key);
    }
    if (i === first && current.size !== ids.length) result.issues.push({ ms, reason: 'incomplete-start' });
    // A departure spanning a boundary might fall outside the requested
    // window. Never certify it by borrowing the neighboring observation.
    if (i === first + 1 && frames[first].ms < fromMs && current.size < ids.length)
      result.issues.push({ ms, reason: 'ambiguous-start' });
    if (ms > toMs && (active.size || current.size)) result.issues.push({ ms, reason: 'ambiguous-end' });
    for (const key of active) if (!current.has(key)) gone.add(key);
    active = current;
  }
  result.observed = seen.size;
  result.missing = ids.filter((id) => !seen.has(id));
  result.remaining = [...active];
  if (!result.issues.length) result.status = result.reentered.length || active.size ? 'different' : 'one-way';
  return result;
}
