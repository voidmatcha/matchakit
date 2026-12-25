import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { recordMotion } from '#motion-fit/playwright.js';
import { assertMotion } from '#motion-fit/assert.js';
import type { Browser, Page } from 'playwright-core';
import type { MotionLocator } from '#motion-fit/playwright.js';

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.UI_CLONE_CHROMIUM_PATH });
});
after(() => browser?.close());

const times = Array.from({ length: 11 }, (_, i) => i * 50);
const plan = { expectedTimesMs: times, subjectKey: 'card' };
const body = (easing: string, extra = '') => `<style>
  .card { width: 20px; height: 20px; transition: transform 500ms ${easing}, opacity 500ms; }
  .open .card { transform: translate(80px, 40px); opacity: .5 }
  ${extra}</style><button onclick="document.querySelector('main').classList.add('open')">Open</button>
  <main><div class="card"></div></main>`;
async function open(html: string, run: (page: Page) => unknown = (page) => page.click('button')) {
  const page = await browser.newPage({ offline: true });
  await page.setContent(html);
  await run(page);
  return page.locator('.card');
}

test('one call per page finds an easing change that both end states hide', async () => {
  const reference = await recordMotion(await open(body('ease-in')), plan);
  const same = await recordMotion(await open(body('ease-in')), plan);
  const changed = await recordMotion(await open(body('linear')), plan);
  assert.deepEqual(reference.map((row) => row.ms), times);
  assert.equal(reference.at(-1)!.px - reference[0].px, 80);
  const limits = { expectedTimesMs: times, maxGapMs: 50, maxErrorPx: 0.5 };
  assert.equal(assertMotion(reference, same, limits).maxErrorPx, 0);
  assert.throws(() => assertMotion(reference, changed, limits), { name: 'MotionAssertionError' });
  const y = await recordMotion(await open(body('ease-in')), { ...plan, axis: 'y' });
  assert.equal(y.at(-1)!.px - y[0].px, 40);
});

test("an ancestor's motion counts, also across a slot, and the page continues afterwards", async () => {
  const moved = await open('<section><div class="card">a</div></section>', (page) =>
    page.evaluate(() => {
      const section = document.querySelector('section');
      const root = section!.attachShadow({ mode: 'open' });
      root.innerHTML = '<div><slot></slot></div>';
      (root.firstChild as Element).animate([{ transform: 'none' }, { transform: 'translateX(100px)' }], 500);
    }),
  );
  const rows = await recordMotion(moved, plan);
  assert.equal(Math.round(rows[5].px - rows[0].px), 50);
  const card = await open(body('linear'));
  await recordMotion(card, plan);
  assert.equal(await card.evaluate((node) => node.getAnimations().every((a) => a.playState === 'running')), true);
  await card.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished)));
});

test('motion that cannot be held on one clock is refused with a reason', async () => {
  const animate = (code: string) => (page: Page) => page.evaluate(code);
  const still = '<div class="card" style="width:20px">a</div>';
  const move = "[{ transform: 'none' }, { transform: 'translateX(9px)' }]";
  const card = "document.querySelector('.card')";
  for (const [reason, html, run] of [
    [/no CSS transition/, still, () => {}],
    [/same at every requested time/, still, animate(`${card}.animate([{ opacity: 0 }, { opacity: 1 }], 500); 0`)],
    [/playback rate/, still, animate(`${card}.animate(${move}, 500).playbackRate = 2; 0`)],
    [/another timeline/, still, animate(`${card}.animate(${move}, { timeline: new ScrollTimeline() }); 0`)],
    [/did not start together/, still, animate(`(async () => { ${card}.animate(${move}, 5000);
      await new Promise((r) => setTimeout(r, 80)); ${card}.animate([{ opacity: 0 }, { opacity: 1 }], 5000); })()`)],
  ] as [RegExp, string, ((page: Page) => unknown)?][])
    await assert.rejects(recordMotion(await open(html, run), plan), reason);
});

test('invalid options are refused before the page is touched', async () => {
  const locator = { evaluate: () => assert.fail('The page was read') };
  for (const change of [
    { axis: 'z' }, { subjectKey: ' ' }, { extra: 1 }, { expectedTimesMs: undefined }, { expectedTimesMs: [0, 50] },
    { expectedTimesMs: [0, 50, 50] }, { expectedTimesMs: [-1, 0, 50] }, { expectedTimesMs: [0, NaN, 50] },
  ])
    await assert.rejects(recordMotion(locator, { ...plan, ...change } as never), /TypeError|RangeError/, JSON.stringify(change));
  await assert.rejects((recordMotion as (locator: MotionLocator) => Promise<unknown>)(locator), TypeError);
});
