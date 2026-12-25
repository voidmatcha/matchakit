import assert from 'node:assert/strict';
import test from 'node:test';
import { splitMotion } from '#motion-fit/segments.js';
import type { Insufficient, Split } from '#motion-fit/types.js';

type Segmented = Exclude<Split, Insufficient>;

const observed = (values: number[], step = 20) => values.map((px, i) => ({ ms: 125 + i * step, px }));
function covers(result: Segmented, size: number) {
  assert.equal(result.status, 'segmented');
  assert.equal(result.ranges[0]!.startIndex, 0);
  assert.equal(result.ranges.at(-1)!.endIndex, size - 1);
  for (let i = 0; i < result.ranges.length; i++) {
    const range = result.ranges[i]!;
    assert.ok(range.endIndex > range.startIndex);
    if (i) assert.equal(range.startIndex, result.ranges[i - 1]!.endIndex);
  }
}

test('splits a complete roundtrip with zero net displacement at its reversal', () => {
  const rows = observed(Array.from({ length: 21 }, (_, i) => 100 - Math.abs(i - 10) * 10));
  const original = JSON.stringify(rows);
  const result = splitMotion(rows) as Segmented;
  covers(result, rows.length);
  assert.deepEqual(result.ranges, [
    { startIndex: 0, endIndex: 10 },
    { startIndex: 10, endIndex: 20 },
  ]);
  assert.deepEqual(result.reasons, ['directional-reversal']);
  assert.equal(JSON.stringify(rows), original);
});

test('retains each full observed internal hold in its own range', () => {
  const values = [
    ...Array.from({ length: 9 }, (_, i) => i * 10),
    ...Array(7).fill(80),
    ...Array.from({ length: 8 }, (_, i) => 90 + i * 10),
  ];
  const rows = observed(values);
  const result = splitMotion(rows) as Segmented;
  covers(result, rows.length);
  assert.deepEqual(result.ranges, [
    { startIndex: 0, endIndex: 8 },
    { startIndex: 8, endIndex: 15 },
    { startIndex: 15, endIndex: 23 },
  ]);
  assert.deepEqual(result.reasons, ['internal-hold']);
});

test('keeps leading and trailing idle observations and handles reversed coordinates', () => {
  const values = [0, 0, 0, 0, -10, -20, -30, -40, -50, -40, -30, -20, -10, 0, 0, 0, 0];
  const rows = observed(values).map((row, i) => ({ ...row, ms: row.ms + (i % 3) }));
  const result = splitMotion(rows) as Segmented;
  covers(result, rows.length);
  assert.deepEqual(result.ranges, [
    { startIndex: 0, endIndex: 8 },
    { startIndex: 8, endIndex: 16 },
  ]);
});

test('ignores rounded wobbles and ordinary monotone easing', () => {
  const wobble = observed(Array.from({ length: 101 }, (_, i) => Math.round(i + (i % 2 ? 1 : -1))));
  assert.equal((splitMotion(wobble, { pixelStep: 1 }) as Insufficient).reason, 'no-separate-motion');
  const ease = observed(Array.from({ length: 101 }, (_, i) => 100 * (1 - (1 - i / 100) ** 3)));
  assert.equal((splitMotion(ease) as Insufficient).reason, 'no-separate-motion');
  const stationary = observed(Array(21).fill(7));
  assert.equal((splitMotion(stationary) as Insufficient).reason, 'low-displacement');
});

test('preserves an obvious decaying oscillation for spring inference', () => {
  const rows = Array.from({ length: 241 }, (_, i) => {
    const t = i / 60;
    return {
      ms: t * 1000,
      px: 100 * (1 - Math.exp(-1.1 * t) * (Math.cos(12 * t) + (1.1 / 12) * Math.sin(12 * t))),
    };
  });
  assert.equal((splitMotion(rows) as Insufficient).reason, 'decaying-oscillation');
  const rounded = rows.map((row) => ({ ...row, px: Math.round(row.px) }));
  assert.equal((splitMotion(rounded, { pixelStep: 1 }) as Insufficient).reason, 'decaying-oscillation');
});

test('retains several equal nondecaying directed excursions', () => {
  const rows = observed(
    Array.from({ length: 41 }, (_, i) => {
      const period = i % 20;
      return period <= 10 ? period * 10 : (20 - period) * 10;
    }),
  );
  const result = splitMotion(rows) as Segmented;
  covers(result, rows.length);
  assert.deepEqual(
    result.ranges.map((range) => range.endIndex),
    [10, 20, 30, 40],
  );
});

test('public validation rejects unsupported ranges and observation gaps', () => {
  const rows = observed([0, 20, 40, 60, 40, 20, 0]);
  for (const value of [
    null,
    [],
    rows.slice(0, 4),
    rows.toReversed(),
    rows.map((row, i) => (i === 3 ? { ...row, px: Infinity } : row)),
    rows.map((row, i) => (i === 3 ? { ...row, reason: '' } : row)),
    rows.map((row, i) => (i === 3 ? { ...row, gapBefore: 0 } : row)),
    rows.map((row, i) => (i === 3 ? { ...row, ms: rows[2]!.ms } : row)),
    Array.from({ length: 4097 }, (_, i) => ({ ms: i, px: i })),
  ]) {
    assert.equal(splitMotion(value as never).status, 'insufficient');
  }
  for (const value of [-1, Infinity, NaN, true, '1']) {
    assert.equal((splitMotion(rows, { pixelStep: value } as never) as Insufficient).reason, 'invalid-pixel-step');
  }
});
