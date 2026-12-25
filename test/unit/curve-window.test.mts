import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeTrack } from '@matchakit/motion-fit';
import type { Analysis, Sample, StepsFit, WindowFit } from '@matchakit/motion-fit';

type Windowed = Analysis & { windowed: Extract<WindowFit, { status: 'ambiguous' }> };
type Stepped = Analysis & { steps: Extract<StepsFit, { status: 'approximation' }> };

// A polynomial in elapsed time provides ground truth without the cubic solver.
function recording(a: number, b: number, distance = -180): Sample[] {
  return Array.from({ length: 21 }, (_, i) => {
    const t = Math.max(0, Math.min(1, (i - a) / (b - a)));
    return { ms: 60 + i * 20, px: 200 + distance * (0.6 * t + 1.5 * t * t - 1.1 * t * t * t) };
  });
}

function errors(rows: Sample[], css: string) {
  const stops = css
    .slice('linear('.length, -1)
    .split(',')
    .map((part: string) => {
      const [y, x] = part.trim().split(/\s+/);
      return [Number.parseFloat(x!) / 100, Number(y)] as [number, number];
    });
  return rows.map(({ ms, px }) => {
    const t = (ms - rows[0]!.ms) / (rows.at(-1)!.ms - rows[0]!.ms);
    const right = Math.max(
      1,
      stops.findIndex(([x]) => x >= t),
    );
    const [x0, y0] = stops[right - 1]!,
      [x1, y1] = stops[right]!;
    return Math.abs(
      rows[0]!.px + (rows.at(-1)!.px - rows[0]!.px) * (y0 + ((y1 - y0) * (t - x0)) / (x1 - x0)) - px,
    );
  });
}

test('both holds, single holds and reverse travel keep the original timeline', () => {
  for (const [a, b] of [
    [3, 17],
    [0, 17],
    [3, 20],
  ])
    for (const distance of [-180, 180]) {
      const input = recording(a, b, distance);
      const rows = structuredClone(input);
      const out = analyzeTrack(input) as Windowed;
      assert.deepEqual(input, rows);
      assert.equal(out.startMs, 60);
      assert.equal(out.durationMs, 400);
      assert.equal(out.selected, 'windowed');
      assert.equal(out.selectionReason, 'estimated-active-window');
      const w = out.windowed;
      assert.equal(w.startMs, 60 + a * 20);
      assert.equal(w.endMs, 60 + b * 20);
      assert.equal(w.delayMs + w.active.durationMs + w.endDelayMs, 400);
      assert.equal(w.status, 'ambiguous');
      assert.equal(w.subframe, false);
      assert.ok(w.reasons.includes('estimated-window'));
      assert.equal(out.acceptanceEligible, false);
      const err = errors(rows, w.css);
      assert.ok(Math.max(...err) < 0.04);
      assert.ok(Math.abs(w.maxErrorPx - Math.max(...err)) < 1e-9);
      assert.ok(Math.abs(w.rmsePx - Math.hypot(...err) / Math.sqrt(rows.length)) < 1e-9);
    }
});

test('estimates subframe endpoints only inside observed intervals', () => {
  const rows = recording(3.5, 17.25);
  const out = analyzeTrack(rows) as Windowed;
  assert.equal(out.selected, 'windowed');
  const w = out.windowed;
  assert.equal(w.subframe, true);
  assert.equal(w.startMs, 130);
  assert.equal(w.endMs, 405);
  assert.equal(w.active.durationMs, 275);
  assert.ok(Math.max(...errors(rows, w.css)) < 0.04);
});

// Independent bisection supplies observations, never fitting parameters.
function steepRecording(trailing: boolean, distance: number, count = 41) {
  return Array.from({ length: count }, (_, i) => {
    const ms = (733 * i) / (count - 1);
    let t = Math.max(0, Math.min(1, (ms - (trailing ? 0 : 113)) / 620));
    if (trailing) t = 1 - t;
    let lo = 0,
      hi = 1;
    for (let k = 0; k < 60; k++) {
      const u = (lo + hi) / 2;
      const x = 0.48 * (1 - u) ** 2 * u + 0.9 * (1 - u) * u * u + u ** 3;
      if (x < t) lo = u;
      else hi = u;
    }
    const u = (lo + hi) / 2;
    const y = 1 - (1 - u) ** 3;
    return { ms: 31 + ms, px: 47 + distance * (trailing ? 1 - y : y) };
  });
}

test('refines off-grid single holds from training observations alone', () => {
  for (const trailing of [false, true])
    for (const distance of [-137, 65]) {
      const rows = steepRecording(trailing, distance);
      const original = structuredClone(rows);
      const out = analyzeTrack(rows) as Windowed;
      assert.equal(out.selected, 'windowed');
      assert.equal(out.windowed.subframe, true);
      assert.equal(out.windowed.status, 'ambiguous');
      assert.equal(out.acceptanceEligible, false);
      assert.ok(Math.abs((trailing ? out.windowed.endDelayMs : out.windowed.delayMs) - 113) < 0.01);
      assert.ok(Math.max(...errors(steepRecording(trailing, distance, 1001), out.windowed.css)) < 0.05);
      assert.deepEqual(rows, original);
    }
});

test('off-grid refinement preserves strict caps and refuses corrupted observations', () => {
  const rows = steepRecording(false, 65);
  assert.notEqual(analyzeTrack(rows, { maxErrorPx: 1e-8 }).selected, 'windowed');
  rows[18]!.px += 2;
  assert.equal(analyzeTrack(rows).windowed.status, 'insufficient');
  assert.equal(analyzeTrack(steepRecording(false, 65, 11)).windowed.status, 'insufficient');
});

test('never forces a window through missing samples, brief activity, or a strict cap', () => {
  const rows = recording(3, 17);
  const strict = analyzeTrack(rows, { maxErrorPx: 1e-8 });
  assert.ok(!strict.selected || (strict[strict.selected] as { maxErrorPx: number }).maxErrorPx <= 1e-8);
  assert.notEqual(strict.selected, 'windowed');
  assert.equal(analyzeTrack(recording(9, 11)).windowed.status, 'insufficient');
  assert.equal(analyzeTrack(recording(0, 20)).selected, 'cubic');
  rows[12]!.gapBefore = true;
  assert.throws(() => analyzeTrack(rows), /gap/);
});

test('step suggestion plays the entire clip with the endpoint jump intact', () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ ms: i * 10, px: 100 - 25 * Math.floor(i / 5) }));
  for (const maxErrorPx of [0, 0.5, 100]) {
    const out = analyzeTrack(rows, { maxErrorPx }) as Stepped;
    assert.equal(out.selected, 'steps');
    assert.equal(out.steps.css, 'steps(4, end)');
    assert.equal(out.windowed.status, 'insufficient');
    assert.equal(out.steps.maxErrorPx, 0);
    assert.equal(out.acceptanceEligible, false);
  }
});
