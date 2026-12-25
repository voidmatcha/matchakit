// Verify static imports independently of mixed-loader resolution behavior.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as motion from '@matchakit/motion-fit';
import * as compare from '@matchakit/motion-fit/compare';
import * as timing from '@matchakit/motion-fit/timing';
import * as playwright from '@matchakit/motion-fit/playwright';
import * as probe from '@matchakit/motion-fit/probe';
import * as assertion from '@matchakit/motion-fit/assert';
import * as capture from '@matchakit/capture-ready';
const load = createRequire(import.meta.url);
for (const [id, esm] of Object.entries({
  '@matchakit/motion-fit': motion,
  '@matchakit/motion-fit/timing': timing,
  '@matchakit/motion-fit/compare': compare,
  '@matchakit/motion-fit/probe': probe,
  '@matchakit/motion-fit/playwright': playwright,
  '@matchakit/motion-fit/assert': assertion,
  '@matchakit/capture-ready': capture,
})) {
  const cjs = load(id);
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort(), id);
  for (const name of Object.keys(esm)) assert.equal(esm[name], cjs[name], name);
}
assert.deepEqual(Object.keys(timing).sort(), ['compareTimedMotion', 'inspectExit', 'planTimingReads']);
for (const name of Object.keys(timing)) assert(!(name in motion));
assert.deepEqual(Object.keys(playwright), ['recordMotion']);
assert(!('recordMotion' in motion));
assert.deepEqual(Object.keys(probe).sort(), ['keyframeTimes', 'probeMotion']);
console.log('Static import and require agree for all entry points.');
