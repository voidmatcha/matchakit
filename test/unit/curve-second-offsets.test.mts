import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, samplePlayback } from '@matchakit/motion-fit';
type Report = Parameters<typeof playback>[0];

function clip(start: number, end: number, terminal: boolean) {
  const line = (startMs: number, finish: number, fromPx: number, toPx: number) => ({
    startMs, durationMs: finish - startMs, fromPx, toPx, selected: 'linear', linear: { css: 'linear' },
  });
  const parts = [line(0, start, 0, 5), line(start, end, 5, 95)];
  if (!terminal) parts.push(line(end, 800, 95, 50));
  return {
    startMs: 0, durationMs: terminal ? end : 800, fromPx: 0, toPx: parts.at(-1)!.toPx,
    selected: 'segments', segments: { status: 'segmented', parts },
  };
}

for (const terminal of [true, false]) {
  test('distinct playback boundaries must stay ordered in seconds, terminal=' + terminal, () => {
    const a = 500.00000000000006, b = 500.0000000000001;
    assert.ok(a < b);
    assert.equal(a / 1000, b / 1000);
    assert.throws(() => playback(clip(a, b, terminal) as Report), /seconds/);
    assert.ok(500 / 1000 < a / 1000);
    const plan = playback(clip(500, a, terminal) as Report);
    assert.equal(samplePlayback(plan, 500), 5);
    assert.equal(samplePlayback(plan, a), 95);
    assert.equal(plan.parts[1].motion.duration, (a - 500) / 1000);
  });
}
