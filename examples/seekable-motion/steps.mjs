// Run only when independent source evidence identifies a discrete state.
// A pair of equal readings can still conceal a complete excursion.
import { planMotionReads } from '@matchakit/motion-fit';

const fields = new Set(['ms', 'px', 'subjectKey', 'resolutionMs', 'readbackMs']);
const options = new Set([
  'seekable',
  'knownDiscrete',
  'bracketSubticks',
  'measure',
  'sourceKeyframeTimesMs',
  'reservedTimesMs',
  'maxExtraSamples',
]);

export async function readStepBoundaries(seeds, settings = {}) {
  if (
    !settings ||
    typeof settings !== 'object' ||
    Array.isArray(settings) ||
    Object.keys(settings).some((k) => !options.has(k))
  )
    throw new TypeError('Invalid step options');
  const {
    seekable,
    knownDiscrete,
    measure,
    sourceKeyframeTimesMs = [],
    reservedTimesMs = [],
    maxExtraSamples = 128,
  } = settings;
  const audit = {
    diagnosticOnly: true,
    acceptanceEligible: false,
    requested: [],
    observed: [],
    limitations: ['equal-endpoints-can-hide-excursions', 'unobserved-subtick-motion'],
  };
  const stop = (reason) => ({ ...audit, status: 'inconclusive', reason });
  if (seekable !== true || knownDiscrete !== true) return stop('seekable-discrete-source-required');
  if (
    typeof measure !== 'function' ||
    !Number.isSafeInteger(maxExtraSamples) ||
    maxExtraSamples < 0 ||
    maxExtraSamples > 1024
  )
    throw new TypeError('Expected a measurement callback and bounded read budget');
  if (
    !Array.isArray(seeds) ||
    seeds.length < 3 ||
    seeds.length > 128 ||
    !Array.isArray(sourceKeyframeTimesMs) ||
    sourceKeyframeTimesMs.length > 129 ||
    !Array.isArray(reservedTimesMs) ||
    reservedTimesMs.length > 4096
  )
    throw new TypeError('Invalid sample or clock size');
  const data = Array.from(seeds, (row) => ({ ...row }));
  const subject = data[0].subjectKey;
  const valid = (row, t) =>
    Number.isSafeInteger(t) &&
    t >= 0 &&
    row.ms === t &&
    Number.isFinite(row.px) &&
    row.resolutionMs === 1 &&
    row.readbackMs === t &&
    typeof subject === 'string' &&
    subject.trim() &&
    row.subjectKey === subject &&
    Object.keys(row).every((k) => fields.has(k));
  if (!data.every((r, i) => valid(r, r.ms) && (!i || data[i - 1].ms < r.ms)))
    return stop('invalid-seed-or-clock');
  const reserved = [...reservedTimesMs];
  const hints = [...sourceKeyframeTimesMs];
  if (!reserved.every(Number.isSafeInteger)) return stop('integer-clock-required');
  if (!hints.every(Number.isSafeInteger) && settings.bracketSubticks !== true)
    return stop('integer-clock-required');
  if (
    hints.some(
      (t, i) => !Number.isFinite(t) || t < data[0].ms || t > data.at(-1).ms || (i && hints[i - 1] >= t),
    )
  )
    throw new RangeError('Expected ordered distinct source times inside the track');

  // Probe each side on the integer clock. Neither neighbor represents the
  // source position at a fractional marker, even for a one-ulp difference.
  audit.sourceBrackets = hints
    .filter((t) => !Number.isInteger(t))
    .map((sourceMs) => ({
      sourceMs,
      leftMs: Math.floor(sourceMs),
      rightMs: Math.ceil(sourceMs),
    }));
  const probes = new Set(hints.filter(Number.isInteger));
  for (const { leftMs, rightMs } of audit.sourceBrackets) {
    probes.add(leftMs);
    probes.add(rightMs);
  }
  // Check reservations even on a constant track with no markers.
  let markers = probes.size ? [...probes].sort((a, b) => a - b) : [data[0].ms];
  while (markers.length) {
    if (markers.length > 129) return stop('too-many-changing-intervals');
    const plan = planMotionReads(data, {
      seekable: true,
      sourceKeyframeTimesMs: markers,
      reservedTimesMs: reserved,
      maxExtraSamples: maxExtraSamples - audit.requested.length,
    });
    if (plan.status === 'blocked') return stop(plan.reason);
    for (const ms of plan.additionalTimesMs) {
      audit.requested.push(ms);
      const row = { ...(await measure(ms)) };
      if (!valid(row, ms)) return stop('subject-or-clock-mismatch');
      data.push(row);
      audit.observed.push({ ...row });
    }
    data.sort((a, b) => a.ms - b.ms);
    markers = [];
    for (let i = 1; i < data.length; i++) {
      const a = data[i - 1],
        b = data[i];
      if (a.px !== b.px && b.ms - a.ms > 1) markers.push(a.ms + Math.floor((b.ms - a.ms) / 2));
    }
  }
  return { ...audit, status: 'observed', rows: data };
}
