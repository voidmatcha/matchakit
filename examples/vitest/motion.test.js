// Use after recording the reference and candidate on the same schedule.
import { it, expect } from 'vitest';
import { assertMotion } from '@matchakit/motion-fit/assert';
import { inspectCaptureTiming } from '@matchakit/capture-ready';

const expectedTimesMs = [0, 50, 100, 150, 200];
const baseline = expectedTimesMs.map((ms) => ({ ms, px: ms / 10, subjectKey: 'cart' }));
const options = { expectedTimesMs, maxErrorPx: 0.5, maxGapMs: 50 };
it('compares every scheduled sample', () => {
  expect(() => assertMotion(baseline, baseline, options)).not.toThrow();
  const wrong = baseline.map((r) => (r.ms === 100 ? { ...r, px: r.px + 2 } : r));
  expect(() => assertMotion(baseline, wrong, options)).toThrow(/maxErrorPx/);
});
it('rejects a missing frame, even when the remaining positions agree', () => {
  const partial = baseline.filter((r) => r.ms !== 100);
  expect(() => assertMotion(partial, partial, options)).toThrow();
});
it('detects a screenshot that started on time and finished late', () => {
  const shot = inspectCaptureTiming({
    requestedMs: 100,
    beforeMs: 101,
    afterMs: 125,
    earlyMs: 0,
    lateMs: 10,
  });
  expect(shot.status).toBe('outside-window');
  expect(shot.reasons).toEqual(['late-finish']);
});
