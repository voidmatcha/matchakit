import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCubic, fitSpring, readTrack } from '@matchakit/motion-fit';

const ms = 500.001;
const next = (ms / 1000) * 1000;

for (const [name, fit, count, px] of [
  ['cubic', fitCubic, 50, (t) => 70 * (t / 1000) ** 2],
  ['spring', fitSpring, 200, (t) => 120 * (1 - Math.exp(-t / 500) *
    (Math.cos(t * 0.014) + Math.sin(t * 0.014) / 7))],
] as [string, typeof fitCubic | typeof fitSpring, number, (t: number) => number][]) {
  test(name + ' fitting distinguishes a collapsed projection from a repeated position', () => {
    const rows = Array.from({ length: count + 1 }, (_, i) => ({ ms: 20 * i, px: px(20 * i) }));
    assert.ok(next > ms && next / 1000 === ms / 1000);
    const pair = [{ ms, px: px(ms) }, { ms: next, px: px(ms) }];
    rows.splice(26, 0, ...pair);
    assert.deepEqual(readTrack(rows).samples, rows);
    const result = fit(rows);
    assert.equal(result.status, 'insufficient');
    if (fit === fitSpring) assert.equal(result.reason, 'clock-resolution');
    pair[1].ms += 0.00001;
    assert.notEqual(fit(rows).status, 'insufficient');
  });
}
