import test from 'node:test';
import assert from 'node:assert/strict';
import { assertMotion } from '#motion-fit/assert.js';
import type { MotionLimits } from '#motion-fit/types.js';

const rows = (times: number[], px = 0) => times.map((ms) => ({ ms, px }));
const accepted = (a: unknown, b: unknown, options: MotionLimits) => {
  try {
    const result = assertMotion(a, b, options);
    assert.equal(result.acceptanceEligible, false);
    return true;
  } catch (error) {
    if ((error as Error).name === 'AssertionError') throw error;
    return false;
  }
};
const buffer = new DataView(new ArrayBuffer(8));
const nextUp = (value: number) => {
  buffer.setFloat64(0, value);
  buffer.setBigUint64(0, buffer.getBigUint64(0) + 1n);
  return buffer.getFloat64(0);
};

// Decode represented binary64 values into exact integer multiples of a power
// of two. The gap oracle uses integer arithmetic without float subtraction.
function binary(value: number): [significand: bigint, exponent: number] {
  buffer.setFloat64(0, value);
  const bits = buffer.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 2047n);
  const significand = (bits & ((1n << 52n) - 1n)) + (exponent ? 1n << 52n : 0n);
  return [significand, exponent ? exponent - 1075 : -1074];
}
function withinGap(left: number, right: number, budget: number) {
  const numbers = [left, right, budget].map(binary);
  const power = Math.min(...numbers.map(([, exponent]) => exponent));
  const [a, b, limit] = numbers.map(([significand, exponent]) => significand << BigInt(exponent - power)) as [bigint, bigint, bigint];
  return b - a <= limit;
}

test('every common prefix, suffix and interior omission violates the supplied complete clock', () => {
  let checked = 0;
  for (const origin of [0, 2 ** 40]) {
    for (let count = 3; count <= 6; count++) {
      const plan = Array.from({ length: count }, (_, i) => origin + i * (i + 1));
      for (let mask = 0; mask < 2 ** count; mask++) {
        const observed = plan.filter((_, i) => mask & (1 << i));
        const matches = observed.length === plan.length;
        const options = { maxErrorPx: 0, expectedTimesMs: plan };
        assert.equal(
          accepted(rows(observed), rows(observed), options),
          matches,
          JSON.stringify({ plan, observed }),
        );
        assert.equal(
          accepted(rows(plan), rows(observed), options),
          matches,
          JSON.stringify({ plan, observed }),
        );
        checked += 2;
      }
    }
  }
  assert.equal(checked, 480);
});

test('all short planned-index sequences reject duplicate, shuffled and incomplete clocks', () => {
  const plan = [3, 13, 23, 43];
  let checked = 0;
  for (const count of [3, 4]) {
    for (let code = 0; code < 4 ** count; code++) {
      const observed = Array.from({ length: count }, (_, i) => plan[(code >> (2 * i)) & 3]);
      const matches = count === 4 && observed.every((time, i) => time === plan[i]);
      assert.equal(
        accepted(rows(observed), rows(observed), { maxErrorPx: 0, expectedTimesMs: plan }),
        matches,
        JSON.stringify(observed),
      );
      checked++;
    }
  }
  assert.equal(checked, 320);
});

test('a maxGapMs limit includes equality and rejects a genuine one-ULP excess at any clock origin', () => {
  let checked = 0;
  const mismatches = [];
  for (const origin of [0, 100, 2 ** 40, 2 ** 48]) {
    for (const limit of [0.25, 1, 20, 1000]) {
      for (const last of [origin + 2 * limit, nextUp(origin + 2 * limit)]) {
        const times = [origin, origin + limit, last];
        const expected = times.slice(1).every((time, i) => withinGap(times[i]!, time, limit));
        const actual = accepted(rows(times), rows(times), { maxErrorPx: 0, maxGapMs: limit });
        if (actual !== expected) mismatches.push({ origin, limit, times, expected, actual });
        checked++;
      }
    }
  }
  assert.equal(checked, 32);
  assert.deepEqual(mismatches, []);
});

test('an exact position threshold passes and a one-ULP larger residual fails', () => {
  for (const limit of [0.25, 1, 20, 1000]) {
    const times = [0, 10, 20];
    for (const error of [limit, nextUp(limit)]) {
      const options = { maxErrorPx: limit, maxRmsePx: limit, expectedTimesMs: times, maxGapMs: 10 };
      assert.equal(
        accepted(rows(times), rows(times, error), options),
        error === limit,
        JSON.stringify({ limit, error }),
      );
    }
  }
});
