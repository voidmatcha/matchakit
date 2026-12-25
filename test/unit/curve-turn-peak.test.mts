import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';

test('a smooth reversing leg can peak between samples despite stable folds', () => {
  for (const sign of [-1, 1]) {
    const duration = 1200;
    const value = (ms: number) => {
      const t = ms / duration;
      return sign * 55 * (t + 0.23 * Math.sin(2 * Math.PI * 1.1 * t));
    };
    const samples = Array.from({ length: 61 }, (_, i) => ({ ms: 20 * i, px: value(20 * i) }));
    const fit = fitMotion(samples);
    assert.equal(fit.validation.status, 'stable');
    const plan = playback(fit);
    let peak = 0;
    for (let ms = 0; ms <= duration; ms++)
      peak = Math.max(peak, Math.abs(samplePlayback(plan, ms) - value(ms)));
    assert.ok(peak <= 0.5, 'Peak error was ' + peak);
  }
});

test('a monotone curve can cross its chord and hide a peak between readings', () => {
  const duration = 2400;
  const value = (ms: number) => 175 / (1 + Math.exp(-12 * (ms / duration - 0.47)));
  const rows = Array.from({ length: 121 }, (_, i) => ({ ms: 20 * i, px: value(20 * i) }));
  const plan = playback(fitMotion(rows));
  let peak = 0;
  for (let ms = 0; ms <= duration; ms++)
    peak = Math.max(peak, Math.abs(samplePlayback(plan, ms) - value(ms)));
  assert.ok(peak <= 0.5, 'Peak error was ' + peak);
});

test('two interior readings can straddle the maximum error of a chord', () => {
  const value = (ms: number) => {
    const t = ms / 800;
    return 80 * (t + 0.23 * Math.sin(2 * Math.PI * 1.14 * t));
  };
  const samples = Array.from({ length: 41 }, (_, i) => ({ ms: 20 * i, px: value(20 * i) }));
  const plan = playback(fitMotion(samples));
  let peak = 0;
  for (let ms = 0; ms <= 800; ms++)
    peak = Math.max(peak, Math.abs(samplePlayback(plan, ms) - value(ms)));
  assert.ok(peak <= 0.5, 'Peak error was ' + peak);
});
