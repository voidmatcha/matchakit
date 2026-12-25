// Measure imports from the installed tarballs, never from workspace links.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { buildSync, version } from 'esbuild';
import { artifacts } from './tooling.mjs';

// Minified ES2022 bytes for one named export, including its dependencies.
const budgets = {
  'capture-ready': { inspectCapture: 7600, inspectCaptureTiming: 750 },
  // The timing entry includes exact frame gaps. Advice stays tree-shakable.
  'motion-fit/playwright': { recordMotion: 2600 },
  'motion-fit/timing': { compareTimedMotion: 6900, inspectExit: 2450, planTimingReads: 9400 },
  'motion-fit': {
    analyzeTrack: 22500, assertMotion: 10800, compareMotion: 8200,
    compareScrollLayers: 6000, compareScrollRepeats: 7500, explainFit: 17600,
    fitCubic: 8000, fitFrameDecay: 9100, fitLinear: 5700, fitMotion: 110000,
    fitScrollInertia: 9300, fitScrollLayer: 7400, fitScrollLeg: 6200,
    fitSeekableMotion: 154000, fitSpring: 9700,
    fitSteps: 4400, inspectPlaybackClocks: 9200, inspectScrollPhases: 5400,
    keyframeTimes: 1050, observeInputFrames: 2800, planMotionReads: 118000,
    playback: 12000, probeKeyframeClock: 4600, probeMotion: 13800,
    projectFrameDecay: 1700, projectScrollInertia: 4700, projectScrollLayer: 3200,
    projectScrollScrub: 2500, projectScrollTween: 3000, projectWheelScroll: 2900,
    readEffectClock: 1100, readTrack: 7200,
    replayScrollDelivery: 1800, sampleCubic: 750, samplePlayback: 750,
    splitMotion: 4600,
  },
};

const budgetFor = (entry, key) => key ? (budgets[entry] ?? budgets[entry.split('/')[0]])[key] : 0;

function measure(dir, platform, entry, key) {
  const specifier = JSON.stringify('@matchakit/' + entry);
  const contents = key ? 'export { ' + key + ' } from ' + specifier : 'import ' + specifier;
  const result = buildSync({
    stdin: { contents, resolveDir: dir }, bundle: true, format: 'esm', platform,
    target: 'es2022', treeShaking: true, minify: true, write: false, metafile: true, logLevel: 'silent',
  });
  const [output] = Object.values(result.metafile.outputs);
  const bytes = result.outputFiles[0].contents.length;
  const description = [platform, entry, key ?? 'unused'].join(' ');
  assert.deepEqual(output.exports, key ? [key] : [], description);
  if (!key) {
    assert.equal(bytes, 0, description);
    return bytes;
  }
  const inputs = Object.keys(output.inputs).map(s => s.replaceAll('\\', '/'));
  const prefix = '/node_modules/@matchakit/' + entry.split('/')[0] + '/dist/module/';
  assert(inputs.some(s => ('/' + s).includes(prefix)), description + ' did not include ESM source');
  assert(!inputs.some(s => /\/dist\/(?:cjs|esm)\//.test(s)), description + ' pulled in a Node wrapper');
  const limit = budgetFor(entry, key);
  assert(bytes > 0 && bytes <= limit, description + ': ' + bytes + ' bytes, limit ' + limit);
  return bytes;
}

// Opt out of the implicit bundler "module" condition. A CommonJS require
// loads an entire entry, so keep the small subpaths independently bounded.
const requireBudgets = {
  'capture-ready': 8600, 'motion-fit': 245000, 'motion-fit/compare': 13100,
  'motion-fit/assert': 15100, 'motion-fit/probe': 20200, 'motion-fit/timing': 11500,
  'motion-fit/playwright': 4000,
};

function checkRequire(dir, load, entry, keys) {
  const contents = 'module.exports = require(' + JSON.stringify('@matchakit/' + entry) + ')';
  const result = buildSync({
    stdin: { contents, resolveDir: dir }, bundle: true, platform: 'node', conditions: ['node'],
    format: 'cjs', target: 'es2022', minify: true, write: false, metafile: true,
  });
  const inputs = Object.keys(result.metafile.inputs).map(s => s.replaceAll('\\', '/'));
  assert(inputs.some(s => s.includes('/dist/cjs/')), entry + ' did not resolve CommonJS');
  const output = result.outputFiles[0].contents;
  const limit = requireBudgets[entry];
  assert(output.length <= limit, entry + ': ' + output.length + ' CJS bytes, limit ' + limit);
  const file = join(dir, entry.replace('/', '-') + '.bundle.cjs');
  writeFileSync(file, output);
  const api = load(file);
  assert.deepEqual(Object.keys(api).sort(), keys);
  for (const key of keys) assert.equal(typeof api[key], 'function', key);
  return { entry, bytes: output.length, limit };
}

export function checkBundles(dir, records) {
  const load = createRequire(join(dir, 'package.json'));
  const sizes = [];
  const commonjs = [];
  assert.deepEqual(records.map(r => r.name).sort(), Object.keys(budgets).filter(n => !n.includes('/')).map(n => '@matchakit/' + n).sort());
  const entries = records.flatMap(({ name }) => {
    const pkg = load('./node_modules/' + name + '/package.json');
    return Object.keys(pkg.exports).map(s => name.split('/')[1] + s.slice(1));
  });
  assert.deepEqual(entries.sort(), Object.keys(requireBudgets).sort());
  for (const entry of entries) {
    const keys = Object.keys(load('@matchakit/' + entry)).sort();
    if (budgets[entry]) assert.deepEqual(keys, Object.keys(budgets[entry]).sort(), entry);
    commonjs.push(checkRequire(dir, load, entry, keys));
    for (const key of [...keys, null]) {
      const browser = measure(dir, 'browser', entry, key);
      const node = measure(dir, 'node', entry, key);
      sizes.push({ entry, key, browser, node, limit: budgetFor(entry, key) });
    }
  }
  const report = { esbuild: version, packages: records, sizes, commonjs };
  writeFileSync(join(artifacts, 'bundles.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('Verified browser and Node ESM bundle sizes for', sizes.length, 'imports per platform and', commonjs.length, 'CommonJS entries.');
}
