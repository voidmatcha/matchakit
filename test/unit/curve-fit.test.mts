import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeTrack, fitCubic, fitLinear, sampleCubic } from '@matchakit/motion-fit';
import type { Analysis, CubicFit, LinearFit } from '@matchakit/motion-fit';
import type { Insufficient, Points } from '#motion-fit/types.js';

type Cubic = Exclude<CubicFit, Insufficient>;
type Fitted = Analysis & { cubic: Cubic; linear: Exclude<LinearFit, Insufficient> };

const rows = (values: number[]) => values.map((px: number, i: number) => ({ ms: 100 + (i * 50) / 3, px }));
const straight = rows([0, 1, 2, 3, 4, 5, 6, 7, 8]);

test('inverse CSS time handles a stationary derivative and extreme endpoints', () => {
  for (const u of [0, 0.0001, 0.01, 0.1, 0.3, 0.49, 0.5, 0.51, 0.7, 0.99, 0.9999, 1]) {
    const expected = u * u * (3 - 2 * u);
    for (const [x, x1, x2] of [
      [u ** 3, 0, 0],
      [1 - (1 - u) ** 3, 1, 1],
      [0.5 + 4 * (u - 0.5) ** 3, 1, 0],
    ]) {
      assert.ok(Math.abs(sampleCubic(x, [x1, 0, x2, 1]) - expected) < 1e-9);
    }
  }
  for (const bad of [
    [1, 0, -0.01, 0],
    [1, , 0, 1],
    [0, 1, 1, NaN],
    [0, 1],
  ])
    assert.throws(() => sampleCubic(0.5, bad as never), RangeError);
  assert.throws(() => sampleCubic(-0.01, [0, 1, 1, 1]), RangeError);
});

test('recovers reverse overshoot at irregular times and reports the emitted CSS residual', () => {
  // Generate positions parametrically, independently of the inverse solver.
  const bez = (t: number, a: number, b: number) => 3 * t * (1 - t) * ((1 - t) * a + t * b) + t ** 3;
  const samples = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    return { ms: 71 + 380 * bez(t, 0.21876543, 0.61543219), px: 200 - 120 * bez(t, -0.25, 1.65) };
  });
  const fit = analyzeTrack(samples) as Fitted;
  assert.equal(fit.selected, 'cubic');
  assert.equal(fit.startMs, 71);
  assert.equal(fit.durationMs, 380);
  assert.equal(fit.toPx, 80);
  assert.ok(fit.cubic.points[1] < 0 && fit.cubic.points[3] > 1);
  const points = fit.cubic.css.slice('cubic-bezier('.length, -1).split(',').map(Number) as Points;
  assert.deepEqual(points, fit.cubic.points);
  const err = samples.map((r) => Math.abs(200 - 120 * sampleCubic((r.ms - 71) / 380, points) - r.px));
  assert.ok(Math.max(...err) < 0.00001);
  assert.equal(fit.cubic.maxErrorPx, Math.max(...err));
  assert.ok(Math.abs(fit.cubic.rmsePx - Math.hypot(...err) / Math.sqrt(samples.length)) < 1e-12);
  assert.equal(fit.diagnosticOnly, true);
  assert.equal(fit.acceptanceEligible, false);
  assert.deepEqual(analyzeTrack(samples), fit);
});

test('linear-equivalent controls stay ambiguous and yield just two stops', () => {
  const out = analyzeTrack(straight) as Fitted;
  assert.equal(out.cubic.status, 'ambiguous');
  assert.ok(out.cubic.reasons.includes('linear-equivalent'));
  assert.equal(out.selected, 'linear');
  assert.equal(out.selectionReason, 'straight-line-within-resolution');
  assert.equal(out.linear.stops.length, 2);
});

test('rounded tails warn about possible holds without cutting time or forcing a fallback', () => {
  const samples = rows([0, 7, 13, 16, 19, 21, 22, 22, 23, 23, 24, 24, 24, 24, 24, 24, 24, 24, 24]);
  const result = analyzeTrack({ samples, pixelStep: 1 }) as Fitted;
  assert.ok(result.cubic.reasons.includes('possible-edge-hold'));
  assert.ok(result.cubic.reasons.includes('competing-controls'));
  assert.equal(result.selected, 'cubic');
  assert.equal(result.durationMs, 300);
  assert.equal(result.cubic.status, 'ambiguous');
  assert.ok(result.cubic.maxErrorPx < 0.5);
});

test('an explicit limit overrides quantization allowance', () => {
  const input = {
    pixelStep: 1,
    samples: rows([0, 0, 1, 1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 23, 23, 24, 24]),
  };
  const defaultFit = analyzeTrack(input) as Fitted;
  assert.ok(defaultFit.cubic.maxErrorPx > 0.5 && defaultFit.cubic.maxErrorPx <= 1);
  assert.equal(defaultFit.selected, 'cubic');
  assert.equal(defaultFit.maxErrorPx, 1);
  const strict = analyzeTrack(input, { maxErrorPx: 0.1 }) as Fitted;
  assert.equal(strict.selected, 'linear');
  assert.equal(strict.selectionReason, 'cubic-residual');
  assert.ok(strict.linear.maxErrorPx <= 0.1);
  assert.throws(() => analyzeTrack(input, { maxErrorPx: -1 }));
});

test('non-cubic changes retain observations and zero net travel cannot be normalized', () => {
  const out = analyzeTrack(rows([0, 0, 0, 20, 20, 20, 20, 40, 40, 40, 40, 40])) as Fitted;
  assert.ok(out.cubic.reasons.includes('large-residual'));
  assert.equal(out.selected, 'linear');
  assert.equal(analyzeTrack(rows([0, 1, 2, 3, 4, 3, 2, 1, 0])).selected, null);
  const short = analyzeTrack(rows([4, 5, 12]));
  assert.equal((short.cubic as Insufficient).reason, 'sample-count');
  assert.equal(short.selectionReason, 'insufficient-cubic-evidence');
  assert.equal((fitCubic(straight, { pixelStep: 2 }) as Insufficient).reason, 'low-displacement');
});

test('direct fit APIs and adapters preserve input failures', () => {
  for (const patch of [
    { gapBefore: true },
    { gapBefore: 0 },
    { ms: -1 },
    { ms: 100 },
    { px: NaN },
    { reason: '' },
  ]) {
    const bad = straight.map((r, i) => (i === 2 ? { ...r, ...patch } : r));
    for (const fit of [fitLinear, fitCubic]) assert.equal(fit(bad as never).status, 'insufficient');
    assert.throws(() => analyzeTrack(bad));
  }
  for (const meta of [{ status: 'unresolved' }, { issues: ['hidden'] }, { pixelStep: null }]) {
    assert.throws(() => analyzeTrack({ samples: straight, ...meta }));
  }
});

test('CLI distinguishes playback, valid but insufficient, and malformed input', () => {
  const cli = fileURLToPath(new URL('../fixtures/cli.mts', import.meta.url));
  const run = (input: unknown, args: string[] = []) =>
    spawnSync(process.execPath, [cli, ...args], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      timeout: 10000,
    });
  const ok = run(straight, ['--max-error-px', '0.1', '-']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), analyzeTrack(straight, { maxErrorPx: 0.1 }));
  const empty = run(rows([1, 1]));
  assert.equal(empty.status, 2);
  assert.equal(JSON.parse(empty.stdout).selected, null);
  for (const bad of [run({}), run(straight, ['--axis', 'z']), run(straight, ['--max-error-px', 'NaN'])]) {
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, '');
    assert.ok(bad.stderr);
  }
});

test('bounded cubic searches keep all four edges and successive tracks independent', () => {
  for (const [x1, x2] of [[0, 0.3], [1, 0.1], [0.7, 0], [0.8, 1], [0, 1], [1, 0]]) {
    for (const [y1, y2] of [[1.25, 0.17], [-0.25, 1.44]]) {
      const samples = Array.from({ length: 25 }, (_, i) => {
        const t = i / 24;
        const bez = (a: number, b: number) => 3 * t * (1 - t) * ((1 - t) * a + t * b) + t ** 3;
        return { ms: 250 * bez(x1, x2), px: 112 * bez(y1, y2) };
      });
      const fit = fitCubic(samples) as Cubic;
      assert.deepEqual(fit.points, [x1, y1, x2, y2]);
      assert.ok(fit.maxErrorPx < 1e-7);
    }
  }
});
