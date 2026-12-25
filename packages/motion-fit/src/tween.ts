import { sampleCubic } from './cubic.js';
import { checkKeys } from './probe.js';
import type { Points, ScrollEase } from './types.js';

const stateFields = new Set(['startPx', 'scrollPx', 'lastTriggerPx']);
const ruleFields = new Set(['targetPx', 'durationMs', 'ease', 'thresholdPx', 'repeat', 'restartAtPx']);
const frameFields = new Set(['ms', 'scrollPx']);
const scrubFields = new Set(['startPx', 'endPx', 'durationMs', 'ease']);
const offset = (value: number) => Number.isFinite(value) && value >= 0;

function easing(spec: ScrollEase): (t: number) => number {
  if (Array.isArray(spec)) {
    const points = [...spec] as Points;
    sampleCubic(0.5, points);
    return (t) => sampleCubic(t, points);
  }
  if (spec === 'linear') return (t) => t;
  // Verify the exact Expo variant in the source. Versions differ at
  // intermediate times even when they agree at both endpoints.
  if (spec === 'expo.out') return (t) => 1 - 2 ** (-10 * t) * (1 - t) - (1 - t) ** 6 * t;
  const power = typeof spec === 'string' && /^power([1-4])\.(in|out|inOut)$/.exec(spec);
  if (!power) throw new TypeError('Unknown tween easing');
  const exponent = Number(power[1]) + 1;
  if (power[2] === 'in') return (t) => t ** exponent;
  if (power[2] === 'out') return (t) => 1 - (1 - t) ** exponent;
  return (t) => (t < 0.5 ? (2 * t) ** exponent / 2 : 1 - (2 - 2 * t) ** exponent / 2);
}

// Follow a numeric scrub from a settled scroll offset. A write retargets
// the timeline after the current tick. An unchanged clamped goal does not
// restart easing, including the tail after the scroll leaves the interval.
export function projectScrollScrub(
  frames: readonly { ms: number; scrollPx: number }[],
  initialScrollPx: number,
  rule: { startPx: number; endPx: number; durationMs: number; ease: ScrollEase },
): {
  readonly diagnosticOnly: true;
  readonly acceptanceEligible: false;
  readonly progress: readonly number[];
  readonly triggerIndices: readonly number[];
  readonly settled: boolean;
} {
  checkKeys(rule, scrubFields, 'scrub rule');
  const { startPx, endPx, durationMs } = rule;
  const span = endPx - startPx;
  if (
    !Array.isArray(frames) ||
    !frames.length ||
    frames.length > 4096 ||
    !offset(initialScrollPx) ||
    !Number.isFinite(startPx) ||
    !Number.isFinite(endPx) ||
    !Number.isFinite(span) ||
    span <= 0 ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0
  )
    throw new RangeError('Invalid scroll scrub');
  const ease = easing(rule.ease);
  const progress = (px: number) => Math.max(0, Math.min(1, (px - startPx) / span));
  let origin = progress(initialScrollPx),
    goal = origin,
    since: number | null = null,
    time = -1;
  const triggers: number[] = [];
  const values = Array.from(frames, (frame, i) => {
    checkKeys(frame, frameFields, 'scrub frame');
    const { ms, scrollPx } = frame;
    if (!offset(ms) || ms <= time || !offset(scrollPx)) throw new RangeError('Invalid scrub frame');
    const t = since === null ? 1 : (ms - since) / durationMs;
    const value = t >= 1 ? goal : origin + (goal - origin) * ease(t);
    if (!Number.isFinite(value)) throw new RangeError('Unsafe scrub projection');
    const next = progress(scrollPx);
    if (next !== goal) {
      triggers.push(i);
      origin = value;
      goal = next;
      since = ms;
    }
    time = ms;
    return value;
  });
  return Object.freeze({
    diagnosticOnly: true,
    acceptanceEligible: false,
    progress: Object.freeze(values),
    triggerIndices: Object.freeze(triggers),
    settled: since === null || time - since >= durationMs,
  });
}

// One monotone leg from a settled state. A scroll write is delivered before
// the next update. When a replacement tween first renders, the old tween has
// already advanced to that tick. The replacement uses that value as its
// origin and the triggering write's timestamp as its start.
export function projectScrollTween(
  frames: readonly { ms: number; scrollPx: number }[],
  state: { startPx: number; scrollPx: number; lastTriggerPx?: number },
  rule: {
    targetPx: number;
    durationMs: number;
    thresholdPx: number;
    ease: ScrollEase;
  } & ({ repeat: true; restartAtPx?: never } | { repeat: false; restartAtPx?: number }),
): {
  readonly diagnosticOnly: true;
  readonly acceptanceEligible: false;
  readonly positions: readonly number[];
  readonly triggerIndices: readonly number[];
  readonly lastTriggerPx: number;
  readonly settled: boolean;
} {
  checkKeys(state, stateFields, 'tween state');
  checkKeys(rule, ruleFields, 'tween rule');
  const { startPx, scrollPx, lastTriggerPx = scrollPx } = state;
  const { targetPx, durationMs, thresholdPx, repeat, restartAtPx } = rule;
  if (
    !Array.isArray(frames) ||
    !frames.length ||
    frames.length > 4096 ||
    !Number.isFinite(startPx) ||
    !offset(scrollPx) ||
    !offset(lastTriggerPx) ||
    !Number.isFinite(targetPx - startPx) ||
    !Number.isFinite(targetPx) ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    !offset(thresholdPx) ||
    typeof repeat !== 'boolean' ||
    Math.abs(scrollPx - lastTriggerPx) > thresholdPx ||
    (!repeat && lastTriggerPx !== scrollPx) ||
    (restartAtPx !== undefined && (!offset(restartAtPx!) || repeat))
  )
    throw new RangeError('Invalid scroll tween');
  const ease = easing(rule.ease);
  let last = lastTriggerPx,
    previous = scrollPx,
    time = -1,
    direction = 0;
  let origin = startPx,
    since: number | null = null,
    pending: number | null = null;
  const triggers: number[] = [];
  const sample = (ms: number) => {
    if (since === null) return origin;
    const t = (ms - since) / durationMs;
    if (t >= 1) return targetPx;
    const value = origin + (targetPx - origin) * ease(t);
    if (!Number.isFinite(value)) throw new RangeError('Unsafe tween projection');
    return value;
  };
  const positions = Array.from(frames, (frame, i) => {
    checkKeys(frame, frameFields, 'tween frame');
    const { ms, scrollPx: next } = frame;
    if (!offset(ms) || ms <= time || !offset(next)) throw new RangeError('Invalid tween frame');
    const sign = Math.sign(next - previous);
    if (sign && direction && sign !== direction) throw new RangeError('Expected one scroll direction');
    direction ||= sign;
    if (pending !== null) {
      origin = sample(ms);
      since = pending;
      pending = null;
    }
    const value = sample(ms);
    const crossed = restartAtPx !== undefined && previous > restartAtPx && next <= restartAtPx;
    if (
      ((repeat || !triggers.length) && Math.abs(next - last) > thresholdPx) ||
      (crossed && triggers.length)
    ) {
      pending = ms;
      last = next;
      triggers.push(i);
    }
    previous = next;
    time = ms;
    return value;
  });
  return Object.freeze({
    diagnosticOnly: true,
    acceptanceEligible: false,
    positions: Object.freeze(positions),
    triggerIndices: Object.freeze(triggers),
    lastTriggerPx: last,
    settled: pending === null && (since === null || time - since >= durationMs),
  });
}
