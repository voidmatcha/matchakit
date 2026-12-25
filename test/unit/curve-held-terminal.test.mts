import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';

function fixture(sign: number, delayMs: number, offset: number, durationMs = 960) {
  const start = delayMs + offset * durationMs;
  const end = delayMs + durationMs;
  const offsets = offset ? [0, offset, 1] : [0, 1];
  const sourceClock = { delayMs, durationMs, offsets, progress: offsets };
  const points = new Set([0, delayMs, start, end]);
  for (let i = 1; i < 16; i++) points.add(delayMs + (start - delayMs) * (i / 16));
  for (let i = 0; i < 24; i++) points.add(start + ((i + 0.3) / 24) * (end - start));
  const value = (t: number) => {
    if (offset && t < start) return -sign * 90 * (1 - Math.max(0, t - delayMs) / (start - delayMs));
    const step = Math.floor((4 * (t - start)) / (end - start));
    return sign * 20 * Math.max(0, Math.min(3, step));
  };
  const rows = [...points].sort((a, b) => a - b).map((ms) => ({ ms, px: value(ms) }));
  return { rows, start, end, sourceClock, value };
}

test('a final held plateau after a delay or smooth leg keeps all its interior jumps', () => {
  for (const [delay, offset] of [[100, 0], [0, 0.25], [100, 0.75]] as const) {
    for (const sign of [-1, 1]) {
      const { rows, start, end, sourceClock, value } = fixture(sign, delay, offset);
      const fit = fitMotion(rows, { sourceClock });
      const plan = playback(fit);
      for (let i = 1; i < 4; i++)
        for (const dt of [-0.01, 0, 0.01]) {
          const ms = start + (end - start) * (i / 4) + dt;
          assert.ok(samplePlayback(plan, ms) === value(ms));
        }
      for (const { ms, px } of rows) assert.ok(Math.abs(samplePlayback(plan, ms) - px) < 1e-8);
    }
  }
});

test('a nominally aligned grid can disagree at the adjacent representable time', () => {
  const { rows, sourceClock } = fixture(1, 0, 0.25, 5.5);
  const fit = fitMotion(rows, { sourceClock });
  const plan = playback(fit);
  assert.equal(plan.parts.at(-1)!.css.startsWith('steps('), false);
});
