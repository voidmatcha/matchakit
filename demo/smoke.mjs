import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
const executablePath =
  process.env.UI_CLONE_CHROMIUM_PATH ??
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync);
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 900 } });
  const errors = [],
    requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) requests.push(r.url());
  });
  await page.goto(new URL('dist/index.html', import.meta.url).href);
  if (process.env.MATCHAKIT_PREVIEW)
    await page.screenshot({ path: process.env.MATCHAKIT_PREVIEW, fullPage: true });
  assert(Number(await page.locator('#max-error').innerText()) > 40);
  assert.equal(await page.locator('#end-error').innerText(), '0.00');
  await page.selectOption('#scenario', 'same');
  assert.equal(await page.locator('#max-error').innerText(), '0.00');
  await page.selectOption('#scenario', 'duration');
  assert(Number(await page.locator('#max-error').innerText()) > 5);
  assert.equal(await page.locator('#capture-status').getAttribute('data-state'), 'within-window');
  await page.click('#late');
  assert.equal(await page.locator('#capture-status').getAttribute('data-state'), 'outside-window');
  await page.click('#invalid');
  assert.equal(await page.locator('#capture-status').getAttribute('data-state'), 'inconclusive');
  await page.click('#on-time');
  assert.equal(await page.locator('#capture-status').getAttribute('data-state'), 'within-window');
  await page.locator('#scrubber').fill('123');
  await page.locator('#scrubber').dispatchEvent('input');
  assert.equal(await page.locator('#clock').innerText(), '123 ms');
  await page.click('#play');
  assert.equal(await page.locator('#play').getAttribute('aria-pressed'), 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('#play').getAttribute('aria-pressed') === 'false');
  assert.equal(await page.locator('#play').getAttribute('aria-pressed'), 'false');
  await page.click('#play');
  assert.equal(await page.locator('#play').getAttribute('aria-pressed'), 'false');
  assert((await page.locator('#motion-message').innerText()).includes('Reduced motion'));
  assert((await page.locator('#fit-css').innerText()).startsWith('linear('));
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const actual = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.equal(actual, width);
    console.log('viewport', width, 'fits');
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log('Same, easing, duration, timing, scrub, playback, reduced motion, offline checks passed');
} finally {
  await browser.close();
}
