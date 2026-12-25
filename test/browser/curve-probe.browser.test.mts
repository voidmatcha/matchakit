import test from 'node:test';
import assert from 'node:assert/strict';
import { probeMotion, keyframeTimes } from '#motion-fit/probe.js';
import type { observeInputFrames as ObserveInputFrames } from '@matchakit/motion-fit';
import type { InterruptedInput, KeyframeTiming } from '#motion-fit/types.js';

type Trace = Awaited<ReturnType<typeof ObserveInputFrames>>;
type Wheel = Extract<Trace['action'], { type: 'wheel' }>;
type Outcome = Trace & { action: Wheel; error: string; partial: InterruptedInput & { action: Wheel } };
type Live = Window & { observe: typeof ObserveInputFrames; run: Promise<unknown> };

test(
  'timing signals expose a brief ancestor excursion missed by an equally sized regular clock',
  async () => {
    const { chromium } = await import('playwright-core');
    const { collectMotionSignals } = await import('../fixtures/motion-signals.mts');
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.UI_CLONE_CHROMIUM_PATH,
    });
    try {
      const page = await browser.newPage({ offline: true });
      await page.setContent('<div id="source">A</div><section><div id="copy">B</div></section>');
      await page.evaluate(() =>
        (() => {
          const animation = document.querySelector('section')!.animate(
            [0, 0.28, 0.3125, 0.34, 1].map((offset) => ({
              offset,
              transform: offset === 0.3125 ? 'translateX(6px)' : 'translateX(0px)',
            })),
            { duration: 160, fill: 'both' },
          );
          animation.pause();
          animation.currentTime = 0;
        })(),
      );
      const signals = await page.evaluate(collectMotionSignals);
      const hints = keyframeTimes(signals.waapi.items as KeyframeTiming[]);
      assert(hints.includes(50));
      const measure = (ms: number) =>
        page.evaluate(
          (ms: number) =>
            (() => {
              const [animation] = document.getAnimations();
              animation.currentTime = ms;
              return {
                ms,
                referencePx: document.querySelector('#source')!.getBoundingClientRect().left,
                candidatePx: document.querySelector('#copy')!.getBoundingClientRect().left,
              };
            })(),
          ms,
        );
      const options = { maxSamples: 9, maxErrorPx: 0.5, measure };
      const uniform = await probeMotion({
        ...options,
        expectedTimesMs: Array.from({ length: 9 }, (_, i) => i * 20),
      });
      const guided = await probeMotion({
        ...options,
        expectedTimesMs: [0, 40, 80, 120, 160],
        keyframeTimesMs: hints,
      });
      assert.equal(uniform.status, 'no-miss-observed');
      assert.equal(guided.comparison.sampleCount, uniform.comparison.sampleCount);
      assert.equal(guided.comparison.maxErrorPx, 6);
      assert.equal(guided.comparison.worstMs, 50);
      assert.equal(guided.status, 'over-budget');
    } finally {
      await browser.close();
    }
  },
);

test('live input uses distinct clocks, retains the action and rejects replacement', async () => {
  const { chromium } = await import('playwright-core');
  const { observeInputFrames } = await import('@matchakit/motion-fit');
  const browser = await chromium.launch({ executablePath: process.env.UI_CLONE_CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent('<style>body{margin:0}div{height:120px}</style><div></div>');
    await page.evaluate('(() => { window.observe = (' + observeInputFrames.toString() + '); })()');
    const arm = async (replace = false) => page.evaluate(replace => (async () => {
      const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
      const read = () => {
        const node = document.querySelector('div')!;
        if (replace) node.replaceWith(node.cloneNode());
        return [{ node: replace ? document.querySelector('div')! : node, key: 'box', value: 43 }];
      };
      (window as Window as Live).run = (window as Window as Live).observe('wheel', read, 3, 4000).catch((error: Error & { partial?: unknown }) => ({ error: String(error), partial: error.partial }));
      window.dispatchEvent(new WheelEvent('wheel', {deltaY:1}));
      await tick();
      await tick();
    })(), replace);
    await page.mouse.move(20,20);
    await arm();
    await page.mouse.wheel(0, 140);
    const result = await page.evaluate(() => (() => (window as Window as Live).run as Promise<Outcome>)());
    assert.equal(result.acceptanceEligible, false);
    assert.equal(result.action.deltaY, 140);
    assert.equal(result.action.deltaMode, 0);
    assert.deepEqual(result.action.targetKeys, ['box']);
    assert.equal(result.frames.length, 3);
    assert.equal(result.input.rafMs,null);
    assert(Number.isFinite(result.previousRafMs));
    assert(result.eventMs <= result.inputMs && result.inputMs <= result.input.ms);
    assert(result.frames.every((r,i) => r.frame===i+1 && r.px.box===43 &&
      r.rafMs > (result.frames[i-1]?.rafMs ?? result.previousRafMs!) && r.endMs>=r.ms));
    await arm(true);
    await page.mouse.wheel(0, 50);
    const broken = await page.evaluate(() => (() => (window as Window as Live).run as Promise<Outcome>)());
    assert.match(broken.error, /changed subject/);
    assert.equal(broken.partial.status, 'incomplete');
    assert.equal(broken.partial.acceptanceEligible, false);
    assert.equal(broken.partial.action.deltaY, 50);
    assert.deepEqual(broken.partial.frames, []);
    const timedOut = await page.evaluate(() => (async () => {
      try { await (window as Window as Live).observe('wheel', () => [], 3, 50); }
      catch (e) { return { error: String(e), partial: (e as { partial: InterruptedInput }).partial }; }
    })());
    assert.match(timedOut!.error, /timeout/);
    assert.equal(timedOut!.partial.input, null);
    assert.deepEqual(timedOut!.partial.frames, []);
    await page.evaluate(() => (() => {
      const bound = document.querySelector('div')!;
      const read = () => [{ node: bound, key: 'box', value: bound.offsetHeight }];
      (window as Window as Live).run = (window as Window as Live).observe('wheel', read, 3, 4000);
      bound.before(document.createElement('div'));
    })());
    await page.mouse.wheel(0, 80);
    const moved = await page.evaluate(() => (() => (window as Window as Live).run as Promise<Outcome>)());
    assert(moved.frames.every(f => f.px.box === 120));
  } finally {
    await browser.close();
  }
});
