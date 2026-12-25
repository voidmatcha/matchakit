import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSteps } from '#motion-fit/steps.js';
import type { Insufficient } from '#motion-fit/types.js';

// Build plateaus analytically, with irregular samples on both sides of jumps.
function staircase(count: number, { reverse = false, rounded = false } = {}) {
  const rows = [];
  const fractions = [0, 0.17, 0.49, 0.83];
  for (let level = 0; level < count; level++) {
    for (const f of fractions) {
      const px = 17 + ((reverse ? -1 : 1) * 120 * level) / count;
      rows.push({ ms: 30 + (level + f) * 100, px: rounded ? Math.round(px) : px });
    }
  }
  rows.push({ ms: 30 + count * 100, px: 17 + (reverse ? -120 : 120) });
  return rows;
}

test('identifies two steps with only the endpoint at the final level', () => {
  const fit = fitSteps(staircase(2), { maxErrorPx: 0 });
  assert.equal(fit.status, 'approximation');
  assert.equal(fit.css, 'steps(2, end)');
  assert.equal(fit.count, 2);
  assert.equal(fit.maxErrorPx, 0);
});

test('retains reverse travel and irregular samples for four steps', () => {
  const rows = staircase(4, { reverse: true });
  const fit = fitSteps(rows, { maxErrorPx: 1e-10 });
  assert.equal(fit.status, 'approximation');
  assert.equal(fit.count, 4);
  const count = Number(fit.css.match(/^steps\((\d+), end\)$/)![1]);
  for (const row of rows) {
    const phase = (row.ms - rows[0].ms) / (rows.at(-1)!.ms - rows[0].ms);
    const y = rows[0].px + (Math.floor(phase * count) / count) * (rows.at(-1)!.px - rows[0].px);
    assert.ok(Math.abs(row.px - y) <= 1e-10);
  }
});

test('fits integer quantization while keeping the requested emitted error cap', () => {
  const rows = staircase(7, { rounded: true });
  const fit = fitSteps(rows, { pixelStep: 1, maxErrorPx: 0.5 });
  assert.equal(fit.status, 'approximation');
  assert.equal(fit.count, 7);
  assert.ok(fit.maxErrorPx > 0 && fit.maxErrorPx <= 0.5);
  assert.ok(fit.rmsePx <= fit.maxErrorPx);
  assert.equal(fitSteps(rows, { pixelStep: 1, maxErrorPx: 0 }).status, 'insufficient');
});

test('refuses continuous rounded motion and sparse staircase evidence', () => {
  const continuous = Array.from({ length: 81 }, (_, i) => ({ ms: i * 10, px: Math.round(i / 8) }));
  assert.equal(fitSteps(continuous, { pixelStep: 1 }).status, 'insufficient');
  assert.equal(fitSteps(continuous, { pixelStep: 0 }).status, 'insufficient');
  assert.equal(
    fitSteps([
      { ms: 0, px: 0 },
      { ms: 50, px: 60 },
      { ms: 100, px: 120 },
    ]).status,
    'insufficient',
  );
  const clustered = staircase(4).map((row, i) =>
    i === 16
      ? row
      : {
          ...row,
          ms: 30 + Math.floor(i / 4) * 100 + (i % 4) * 0.01,
        },
  );
  assert.equal(fitSteps(clustered).status, 'insufficient');
});

test('rejects displaced, inconsistent or unequal jumps without searching offsets', () => {
  const early = staircase(4).map((row, i) => (i % 4 === 3 && i < 12 ? { ...row, px: row.px + 30 } : row));
  const late = staircase(4).map((row, i) =>
    i > 0 && i % 4 === 0 && i < 16 ? { ...row, px: row.px - 30 } : row,
  );
  const unequal = staircase(4).map((row, i) => (i >= 4 && i < 8 ? { ...row, px: row.px + 7 } : row));
  const end = staircase(4).map((row, i) => (i === 16 ? { ...row, px: row.px - 30 } : row));
  for (const rows of [early, late, unequal, end]) assert.equal(fitSteps(rows).status, 'insufficient');
});

test('validates samples, gaps, range and options', () => {
  const rows = staircase(2);
  for (const bad of [
    null,
    [],
    rows.slice(0, 2),
    rows.toReversed(),
    rows.map((row, i) => (i === 3 ? { ...row, ms: rows[2].ms } : row)),
    rows.map((row, i) => (i === 3 ? { ...row, px: NaN } : row)),
    rows.map((row, i) => (i === 3 ? { ...row, reason: '' } : row)),
    rows.map((row, i) => (i === 3 ? { ...row, gapBefore: true } : row)),
    rows.map((row) => ({ ...row, px: 1 })),
    Array.from({ length: 4097 }, (_, i) => ({ ms: i, px: i })),
  ]) {
    assert.equal(fitSteps(bad as never).status, 'insufficient');
  }
  for (const invalid of [-1, NaN, Infinity, true, '0.5']) {
    assert.equal((fitSteps(rows, { pixelStep: invalid as never }) as Insufficient).reason, 'invalid-pixel-step');
    assert.equal((fitSteps(rows, { maxErrorPx: invalid as never }) as Insufficient).reason, 'invalid-error-limit');
  }
});
