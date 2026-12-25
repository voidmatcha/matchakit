import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';
import { tightenJumps } from '#motion-fit/refinement.js';

test('distinct markers cannot collapse into one runtime endpoint', async () => {
  for (const start of [0, 500.001]) {
    const end = 1001;
    const edge = start || end;
    const nearby = (edge / 1000) * 1000;
    assert.ok(start < nearby && nearby < end);
    let calls = 0;
    const inputs = {
      expectedTimesMs: [start, 740, end],
      maxSamples: 23,
      measure(ms: number) {
        calls++;
        return { ms, px: ms / 4 };
      },
    };
    for (const keyframeTimesMs of [[start, nearby, end], [nearby, edge], [edge, nearby]])
      await assert.rejects(fitSeekableMotion({ ...inputs, keyframeTimesMs }), /resolution|distinct/);
    assert.equal(calls, 0);
    const aliased = await fitSeekableMotion({ ...inputs, keyframeTimesMs: [nearby, nearby] });
    assert.deepEqual(aliased.keyframeTimesMs, [edge]);
    assert.deepEqual(aliased.sourceKeyframeTimesMs, [nearby, nearby]);
    assert.deepEqual(aliased.requestsMs.slice(0, 3), inputs.expectedTimesMs);
  }
});

test('a displaced quarter point must leave room for the other two insertions', async () => {
  const a = 500, b = a + 10.88e-6;
  const before = { ms: a, px: 0 }, after = { ms: b, px: 10 };
  const rows = [before, after], held = [a + 8e-6];
  const segments = { reasons: ['refined-step-brackets'], jumpBrackets: [{ before, after }] };
  const result = await tightenJumps(segments as Parameters<typeof tightenJumps>[0], rows, held, 6, (ms) => ({ ms, px: ms < a + 7e-6 ? 0 : 10 }), true);
  assert.equal(result?.trainingTimesMs.length, 3);
  assert.ok(held.includes(a + 8e-6));
  for (let i = 1; i < rows.length; i++)
    assert.ok(held.some((t) => t - rows[i - 1].ms > 1e-6 && rows[i].ms - t > 1e-6));
});
