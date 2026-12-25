import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, explainFit } from '#motion-fit/index.js';
import type { MotionFit } from '#motion-fit/index.js';
test('saved fit with removed or malformed selected model cannot report supported observations', () => {
  const data = Array.from({ length: 21 }, (_, i) => ({
    ms: i * 20,
    px: i * 2,
    readbackMs: i * 20,
    resolutionMs: 1,
  }));
  const held = Array.from({ length: 20 }, (_, i) => ({
    ms: i * 20 + 10,
    px: i * 2 + 1,
    readbackMs: i * 20 + 10,
    resolutionMs: 1,
  }));
  const good = fitMotion(data, {
    holdout: held,
    schedule: { fit: data.map((r) => r.ms), holdout: held.map((r) => r.ms) },
  });
  assert.equal(explainFit(good).status, 'supported-observations');
  for (const corrupt of [
    (fit: MotionFit) => delete (fit as Partial<MotionFit>)[fit.selected as 'cubic'],
    (fit: MotionFit) => {
      (fit[fit.selected as 'cubic'] as { css: string }).css = 'broken';
    },
  ]) {
    const fit = structuredClone(good);
    corrupt(fit);
    const e = explainFit(fit);
    assert.equal(e.status, 'unverified');
    assert.ok(e.reasons.includes('selected-model-invalid-or-missing'));
  }
  assert.equal(explainFit(good).status, 'supported-observations');
});
