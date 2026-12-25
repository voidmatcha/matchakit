// Diagnostic experiment. Use only for seekable sources with an independently fixed clock.
// Holding an immutable base is required. Never reuse withheld evaluation data as training points.
import { planMotionReads } from '@matchakit/motion-fit';
export function midpointRequests(samples, { seekable = false } = {}) {
  const plan = (reason, times = []) =>
    Object.freeze({
      diagnosticOnly: true,
      acceptanceEligible: false,
      reason,
      times: Object.freeze(times),
    });
  if (seekable !== true) return plan('independent-seek-required');
  if (!Array.isArray(samples) || samples.length < 8 || samples.length > 128) return plan('sample-count');
  const rows = Array.from(samples, (row) => (row && typeof row === 'object' ? { ...row } : {}));
  const subject = rows[0].subjectKey;
  if (
    typeof subject !== 'string' ||
    !subject.trim() ||
    rows.some(
      (row, i) =>
        !Number.isSafeInteger(row.ms) ||
        row.ms < 0 ||
        row.readbackMs !== row.ms ||
        row.resolutionMs !== 1 ||
        !Number.isFinite(row.px) ||
        row.subjectKey !== subject ||
        (i > 0 && row.ms - rows[i - 1].ms < 2) ||
        row.gapBefore ||
        row.reason ||
        Object.keys(row).some((k) => !['ms', 'px', 'subjectKey', 'resolutionMs', 'readbackMs'].includes(k)),
    )
  )
    return plan('incomplete-input');
  const next = planMotionReads(rows, { seekable: true });
  return plan(next.reason, next.additionalTimesMs);
}
