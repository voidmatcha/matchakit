import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';

test('held oscillations can exceed the chord budget between a sample and its midpoint', () => {
  for (const [height, intervals] of [[30, 169], [-70, 119]]) {
    const value = (ms: number) => {
      const x = Math.min(1, Math.max(0, (ms - 100) / 500));
      return height * (x + 0.1 * Math.sin(6 * Math.PI * x));
    };
    const rows = Array.from({ length: intervals + 1 }, (_, i) => {
      const ms = (700 * i) / intervals;
      return { ms, px: value(ms) };
    });
    const fit = fitMotion(rows);
    assert.equal(fit.selected, 'linear');
    const plan = playback(fit);
    for (let i = 0; i <= 7000; i++) {
      const ms = i / 10;
      assert.ok(Math.abs(samplePlayback(plan, ms) - value(ms)) <= 0.5, String(ms));
    }
  }
});
