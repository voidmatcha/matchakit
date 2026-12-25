import assert from 'node:assert/strict';
import test from 'node:test';
import { fitLinear } from '#motion-fit/linear.js';
import type { Sample } from '@matchakit/motion-fit';
import type { Insufficient } from '#motion-fit/types.js';

// Evaluate the actual CSS text with a separate interpolation implementation.
function evaluateCss(css: string, ms: number, rows: Sample[]) {
  const stops = css
    .slice(7, -1)
    .split(',')
    .map((stop: string) => {
      const [value, percent] = stop.trim().split(/\s+/);
      return [parseFloat(percent) / 100, Number(value)];
    });
  const first = rows[0],
    last = rows.at(-1)!;
  const x = (ms - first.ms) / (last.ms - first.ms);
  let right = stops.findIndex(([t]: number[]) => t >= x);
  if (right <= 0) right = 1;
  const [t0, v0] = stops[right - 1],
    [t1, v1] = stops[right];
  return first.px + (v0 + ((v1 - v0) * (x - t0)) / (t1 - t0)) * (last.px - first.px);
}

test('reduces linear travel to exact endpoint stops', () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ ms: i * 10, px: i * 5 }));
  const fit = fitLinear(rows, { maxErrorPx: 1e-10 });
  assert.equal(fit.status, 'approximation');
  assert.equal(fit.css, 'linear(0 0%, 1 100%)');
  assert.deepEqual(fit.stops, [
    [0, 0],
    [1, 1],
  ]);
});

test('preserves overshoot, reversal and irregular observation times', () => {
  const rows = [
    { ms: 93, px: 20 },
    { ms: 110, px: 75 },
    { ms: 172, px: -80 },
    { ms: 201, px: -32 },
    { ms: 247, px: -50 },
  ];
  const fit = fitLinear(rows, { maxErrorPx: 0.001 });
  assert.equal(fit.status, 'approximation');
  assert.ok(fit.stops.some(([, v]) => v > 1));
  assert.ok(fit.stops.some(([, v]) => v < 0));
  for (const row of rows) assert.ok(Math.abs(evaluateCss(fit.css, row.ms, rows) - row.px) <= 0.001);
});

test('obeys the pixel limit after serialization on oscillating samples', () => {
  const rows = Array.from({ length: 257 }, (_, i) => ({
    ms: 300 + i * 13 + (i % 3),
    px: 17 + 120 * (i / 256 + (Math.sin(i / 14) * Math.sin((Math.PI * i) / 256)) / 3),
  }));
  const fit = fitLinear(rows, { maxErrorPx: 0.35 });
  assert.equal(fit.status, 'approximation');
  assert.ok(fit.stops.length < rows.length);
  const errors = rows.map((row) => Math.abs(evaluateCss(fit.css, row.ms, rows) - row.px));
  assert.ok(Math.max(...errors) <= 0.35);
  assert.ok(fit.maxErrorPx <= 0.35);
  assert.ok(fit.rmsePx <= fit.maxErrorPx);
});

test('permits exact zero tolerance when representable', () => {
  const fit = fitLinear(
    [
      { ms: 0, px: 0 },
      { ms: 1, px: 1 },
      { ms: 2, px: 2 },
    ],
    { maxErrorPx: 0 },
  );
  assert.equal(fit.status, 'approximation');
  assert.equal(fit.maxErrorPx, 0);
});

test('rejects incomplete observations and invalid timelines without bridging', () => {
  const rows = [
    { ms: 0, px: 0 },
    { ms: 1, px: 3 },
    { ms: 2, px: 8 },
  ];
  for (const field of [{ reason: 'hidden' }, { reason: '' }, { gapBefore: true }]) {
    const bad = rows.map((row, i) => (i === 1 ? { ...row, ...field } : row));
    assert.equal((fitLinear(bad) as Insufficient).reason, 'observation-gap');
  }
  for (const bad of [
    [],
    [rows[0]],
    [...rows].reverse(),
    [rows[0], rows[0], rows[2]],
    [rows[0], { ms: 1, px: NaN }, rows[2]],
    [rows[0], { ms: Infinity, px: 2 }],
    [
      { ms: 0, px: 1 },
      { ms: 1, px: 1 + 1e-12 },
    ],
    [
      { ms: 0, px: 0 },
      { ms: 1e-300, px: 2 },
      { ms: 1e300, px: 8 },
    ],
    Array.from({ length: 4097 }, (_, ms) => ({ ms, px: ms })),
  ]) {
    assert.equal(fitLinear(bad).status, 'insufficient');
  }
  for (const limit of [-1, NaN, Infinity, true, '0.5']) {
    assert.equal((fitLinear(rows, { maxErrorPx: limit as never }) as Insufficient).reason, 'invalid-error-limit');
  }
});

test('handles the maximum input size without recursion', () => {
  const rows = Array.from({ length: 4096 }, (_, i) => ({ ms: i, px: i % 2 ? i + 1 : i - 1 }));
  const fit = fitLinear(rows, { maxErrorPx: 0.01 });
  assert.equal(fit.status, 'approximation');
  assert.equal(fit.stops.length, 4096);
  assert.ok(fit.maxErrorPx <= 0.01);
});
