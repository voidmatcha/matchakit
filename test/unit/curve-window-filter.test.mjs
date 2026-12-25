import assert from 'node:assert/strict';
import test from 'node:test';
import { flatWindowConflict } from '../../packages/motion-fit/dist/module/window.js';
import { analyzeTrack } from '@matchakit/motion-fit';

function fixture(times, reverse = false, level = 82) {
  const rows = [0, 1, 2, ...times, 100, 101, 102].map((ms, i) => ({
    ms, px: i < 3 ? 0 : i < 3 + times.length ? level : 100,
  }));
  return reverse ? rows.reverse().map(({ ms, px }) => ({ ms: 102 - ms, px: -px })) : rows;
}

test('four separated plateau readings rule out every common active window in either direction', () => {
  for (const reverse of [false, true]) {
    const rows = fixture([3, 6, 12, 24], reverse);
    assert.equal(flatWindowConflict(rows, [2, 1], [7, 8], 0.01), true);
    assert.equal(analyzeTrack(rows).windowed.status, 'insufficient');
    assert.equal(flatWindowConflict(rows, [2, 1], [7, 8], 0.2), false);
    rows[4].px += 0.01;
    assert.equal(flatWindowConflict(rows, [2, 1], [7, 8], 0.01), false);
  }
});

test('a movable endpoint, clustered readings and rounding slack cannot force rejection', () => {
  for (const times of [[3, 4.5, 8, 16], [40, 41, 42, 43], [3, 5, 9, 17]]) {
    assert.equal(flatWindowConflict(fixture(times), [2, 1], [7, 8], 0.01), false);
  }
  assert.equal(flatWindowConflict(fixture([3, 6, 12, 24], false, 5.001), [2, 1], [7, 8], 0.01), false);
  assert.equal(flatWindowConflict(fixture([3, 6, 12, 24]), [7, 6], [7, 8], 0.01), false);
});
