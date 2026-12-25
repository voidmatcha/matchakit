import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { inspectCapture } from '../../packages/capture-ready/dist/module/index.js';

const browserPath = process.env.UI_CLONE_CHROMIUM_PATH;
const pixel =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const fixtures = [
  ['failed background', '#card{background-image:url(https://invalid.example/hero.jpg)}', '', 'inconclusive'],
  [
    'nested failed background',
    '#card span{display:block;width:20px;height:20px;background-image:url(https://invalid.example/hero.jpg)}',
    '<span>child</span>',
    'inconclusive',
  ],
  [
    'generated before',
    '#card::before{content:"";display:block;width:20px;height:20px;background-image:url(https://invalid.example/hero.jpg)}',
    '',
    'inconclusive',
  ],
  [
    'generated after',
    '#card::after{content:"image";background-image:url(https://invalid.example/hero.jpg)}',
    '',
    'inconclusive',
  ],
  [
    'generated content image',
    '#card::before{content:url(https://invalid.example/content.png)}',
    '',
    'inconclusive',
  ],
  ['URL-shaped text stays text', '#card::before{content:"url(fictional.png)"}', '', 'clear'],
  [
    'image set',
    '#card{background-image:image-set(url(https://invalid.example/a.png) 1x,url(https://invalid.example/b.png) 2x)}',
    '',
    'inconclusive',
  ],
  ['embedded background remains unverified', `#card{background-image:url("${pixel}")}`, '', 'inconclusive'],
  ['mask asset', '#card{mask-image:url(https://invalid.example/mask.svg)}', '', 'inconclusive'],
  [
    'border image asset',
    '#card{border:10px solid;border-image-source:url(https://invalid.example/frame.png)}',
    '',
    'inconclusive',
  ],
  [
    'pure layered gradients',
    '#card{background-image:linear-gradient(90deg,rgba(1,2,3,.5),blue),repeating-conic-gradient(red 0deg 20deg,blue 20deg 40deg)}',
    '',
    'clear',
  ],
  [
    'gradient and failed background',
    '#card{background-image:linear-gradient(red,blue),url(https://invalid.example/hero.jpg)}',
    '',
    'inconclusive',
  ],
  [
    'hidden child ignored',
    '#card span{display:none;background-image:url(https://invalid.example/hero.jpg)}',
    '<span>child</span>',
    'clear',
  ],
  [
    'clipped child ignored',
    '#card{overflow:hidden}#card span{position:relative;left:300px;display:block;width:20px;height:20px;background-image:url(https://invalid.example/hero.jpg)}',
    '<span>child</span>',
    'clear',
  ],
  [
    'ungenerated pseudo ignored',
    '#card::before{background-image:url(https://invalid.example/hero.jpg)}',
    '',
    'clear',
  ],
  [
    'hidden pseudo ignored',
    '#card::after{content:"";display:none;background-image:url(https://invalid.example/hero.jpg)}',
    '',
    'clear',
  ],
];

test('CSS assets preserve unknown readiness and do not trigger requests or mutations', async (t) => {
  const browser = await chromium.launch({ executablePath: browserPath });
  try {
    const page = await browser.newPage();
    let requests = 0;
    await page.route('**/*', (route) => {
      requests++;
      return route.abort('failed');
    });
    for (const [name, css, contents, expected] of fixtures)
      await t.test(name, async () => {
        await page.setContent(
          `<style>#card{width:120px;height:100px}${css}</style><div id="card">${contents}</div>`,
          { waitUntil: 'load' },
        );
        const before = await page.evaluate(() => ({
          html: document.documentElement.outerHTML,
          resources: performance.getEntriesByType('resource').length,
        }));
        const requestsBefore = requests;
        const observation = await inspectCapture(page, { selector: '#card' });
        const after = await page.evaluate(() => ({
          html: document.documentElement.outerHTML,
          resources: performance.getEntriesByType('resource').length,
        }));
        assert.equal(observation.status, expected, JSON.stringify(observation));
        assert.equal(observation.acceptanceEligible, false);
        assert.equal(observation.diagnosticOnly, true);
        assert.deepEqual(observation.reasons, expected === 'clear' ? [] : ['css-image-unverified']);
        assert.deepEqual(after, before);
        assert.equal(requests, requestsBefore);
      });
    await t.test('failed HTML image remains blocked alongside a CSS image', async () => {
      await page.setContent(
        '<div id="card" style="width:100px;height:100px;background-image:url(https://invalid.example/bg.png)"><img src="https://invalid.example/img.png"></div>',
        { waitUntil: 'load' },
      );
      const observation = await inspectCapture(page, { selector: '#card' });
      assert.equal(observation.status, 'blocked');
      assert(observation.reasons.includes('failed-image'));
      assert(observation.reasons.includes('css-image-unverified'));
      assert.equal(observation.metrics.failedImages, 1);
    });
  } finally {
    await browser.close();
  }
});
