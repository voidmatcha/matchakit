import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';

test('an asymmetric chord can exceed the error limit away from its midpoint', () => {
  for (const scale of [-36.35, 36.35]) {
    const value = (ms: number) => {
      const t = ms / 340;
      const shoulder = t > 0.5 ? 0.06 * Math.sin(2 * Math.PI * t) ** 2 : 0;
      return scale * (t * t * (3 - 2 * t) + shoulder);
    };
    const rows = Array.from({ length: 18 }, (_, i) => ({ ms: 20 * i, px: value(20 * i) }));
    const fit = fitMotion(rows);
    assert.equal(fit.validation.status, 'stable');
    const plan = playback(fit);
    let peak = 0;
    for (let ms = 0; ms <= 340; ms += 0.25)
      peak = Math.max(peak, Math.abs(samplePlayback(plan, ms) - value(ms)));
    assert.ok(peak <= 0.5, 'Peak error was ' + peak);
  }
});
