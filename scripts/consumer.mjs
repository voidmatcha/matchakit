// No imports from the checkout are allowed in the external consumer.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { artifacts, bin, run, install, root } from './tooling.mjs';


// Execute the exact marked README programs against installed archives, not source imports.
function checkReadmeExamples() {
  const readmes = [join(root, 'README.md'), ...records.map(r => join(dir, 'node_modules', r.name, 'README.md')),
    join(dir, 'node_modules', '@matchakit/motion-fit', 'docs/advanced-recipes.md')];
  let count = 0;
  for (const path of readmes) {
    const text = readFileSync(path, 'utf8');
    const blocks = [...text.matchAll(/```js matchakit-smoke:(mjs|cjs)\n([\s\S]*?)```/g)];
    assert(blocks.length > 0, 'Missing executable quick start: ' + path);
    for (const [, extension, source] of blocks) {
      const expected = source.match(/^\/\/ Expected stdout: (.+)$/m)?.[1];
      assert(expected, 'Missing expected stdout: ' + path);
      const file = 'readme-' + (++count) + '.' + extension;
      writeFileSync(join(dir, file), source);
      const actual = run(process.execPath, [file], dir, {}, true).trim().split(/\r?\n/).join(' | ');
      assert.equal(actual, expected, 'README program output: ' + path);
    }
  }
  console.log('Verified README programs:', count);
}

const folder = join(artifacts, 'packs');
const records = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
assert.deepEqual(records.map((r) => r.name).sort(), ['@matchakit/capture-ready', '@matchakit/motion-fit']);
const packages = records.map((r) => {
  const p = join(folder, r.filename);
  assert.equal(createHash('sha256').update(readFileSync(p)).digest('hex'), r.sha256);
  return p;
});
const dir = mkdtempSync(join(tmpdir(), 'matchakit-client-'));
const mode = process.argv[2] || 'node';
try {
  install(dir, packages);
  if (mode === 'node') {
    run(process.execPath, ['imports.mjs'], dir);
    run(process.execPath, ['check.mjs'], dir);
    checkReadmeExamples();
  } else if (mode === 'bundles') {
    const { checkBundles } = await import('./bundles.mjs');
    checkBundles(dir, records);
  } else if (mode === 'bun') {
    run('bun', ['imports.mjs'], dir);
    run('bun', ['check.mjs'], dir);
  } else if (mode === 'deno') {
    for (const test of ['imports.mjs', 'check.mjs'])
      run(
        'deno',
        ['run', '--no-config', '--node-modules-dir=manual', '--cached-only', '--allow-read=.', test],
        dir,
      );
  } else if (mode === 'types') {
    const flags = ['--strict', '--noEmit', '--target', 'es2022'];
    for (const mod of ['Node16', 'NodeNext'])
      run(bin('tsc'), [...flags, '--module', mod, 'check.mts', 'check.cts'], dir);
    for (const condition of ['browser', 'module'])
      run(bin('tsc'), [
        ...flags, '--module', 'preserve', '--moduleResolution', 'bundler',
        '--customConditions', condition, 'check.mts',
      ], dir);
  } else if (mode === 'browser' || mode === 'bun-browser') {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: process.env.UI_CLONE_CHROMIUM_PATH });
    try {
      const page = await browser.newPage({ offline: true });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => errors.push(r.url()));
      const sizes = {};
      for (const [file, limit] of [
        ['browser', 26000],
        ['small', 1200],
      ]) {
        const path = join(dir, file + '.bundle.js');
        const flags = ['--format=esm', '--minify', '--outfile=' + path];
        if (mode === 'browser')
          run(bin('esbuild'), [file + '.js', '--platform=browser', '--bundle', ...flags], dir);
        else run('bun', ['build', file + '.js', '--target=browser', ...flags], dir);
        sizes[file] = readFileSync(path).length;
        assert(sizes[file] <= limit, file + ' bundle size exceeded ' + limit);
        await page.addScriptTag({ path, type: 'module' });
        const result = await page.evaluate(() => (() => globalThis.measurement)());
        if (file === 'browser')
          assert.deepEqual(result, {
            sameImports: true,
            gap: 6,
            unchanged: 0,
            linear: 0,
            mismatch: 'MotionAssertionError',
            early: 'inconclusive',
            ok: 'within-window',
            late: 'outside-window',
          });
        else assert.equal(result, 'within-window');
      }
      const { checkPage } = await import(pathToFileURL(join(dir, 'page.mjs')));
      const rendered = await checkPage(page);
      console.log('Rendered positions', rendered);
      assert.deepEqual(errors, []);
      console.log('Browser', browser.version(), sizes);
      writeFileSync(
        join(artifacts, mode + '.json'),
        JSON.stringify({ browser: browser.version(), sizes, rendered }, null, 2) + '\n',
      );
    } finally {
      await browser.close();
    }
  } else throw Error('Unknown mode ' + mode);
  const runtime = ['bun', 'bun-browser'].includes(mode) ? 'bun' : mode === 'deno' ? 'deno' : null;
  const version = runtime ? run(runtime, ['--version'], dir, {}, true).split('\n')[0] : process.version;
  console.log('Verified', mode, version);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
