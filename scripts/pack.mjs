// A fresh copy cannot accidentally reuse build products from another branch.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { root, names, bin, artifacts, run, npm, install, scratch } from './tooling.mjs';

const records = [];
const out = join(artifacts, 'packs');
mkdirSync(out, { recursive: true });
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const maxBytes = { 'motion-fit': 235000, 'capture-ready': 18000 };
scratch((dir) => {
  const project = join(dir, 'workspace');
  mkdirSync(join(project, 'node_modules'), { recursive: true });
  // Only the build step sees the pinned development tools.
  for (const tool of ['typescript', 'prettier']) {
    symlinkSync(join(root, 'node_modules', tool), join(project, 'node_modules', tool), 'junction');
  }
  for (const name of ['package.json', 'build.cjs', 'tsconfig.json', 'packages']) {
    cpSync(join(root, name), join(project, name), {
      recursive: true,
      filter: (path) => !['node_modules', 'dist'].includes(basename(path)),
    });
  }
  const pack = () =>
    Object.values(
      JSON.parse(
        npm(['pack', '--offline', '--workspaces', '--json', '--pack-destination', dir], project, true),
      ),
    );
  const first = pack();
  assert.deepEqual(
    first.map((p) => p.name).sort(),
    names.map((n) => '@matchakit/' + n),
  );
  for (const p of first) {
    const name = p.name.split('/')[1];
    const file = join(dir, p.filename);
    const files = new Set(p.files.map((f) => f.path));
    const guides = name === 'motion-fit' ? ['docs/advanced-recipes.md'] : [];
    for (const guide of guides) assert(files.has(guide), 'Missing packed guide ' + guide);
    assert(p.size <= maxBytes[name], name + ' packed bytes ' + p.size + ' exceed ' + maxBytes[name]);
    for (const entry of [
      'LICENSE.txt',
      'README.md',
      'CHANGELOG.md',
      'dist/esm/index.js',
      'dist/cjs/index.cjs',
      'dist/cjs/index.d.cts',
      'dist/types/index.d.ts',
      'dist/module/index.js',
    ])
      assert(files.has(entry), entry);
    assert(
      ![...files].some(
        (f) =>
          !guides.includes(f) && !/^(?:dist\/(?:cjs|esm|module|types)\/[\w.-]+|(?:CHANGELOG|README)\.md|package\.json|LICENSE\.txt)$/.test(
            f,
          ),
      ),
    );
    run(bin('publint'), [file, '--strict'], root);
    run(bin('attw'), [file, '--no-color'], root);
    const single = join(dir, 'alone-' + name);
    install(single, [file]);
    const pkg = read(join(single, 'node_modules', p.name, 'package.json'));
    assert.equal(pkg.name, p.name);
    assert.equal(pkg.version, p.version);
    assert.equal(pkg.sideEffects, false);
    assert.equal(pkg.private, undefined, 'A private package cannot be published');
    for (const target of Object.values(pkg.exports)) {
      assert.deepEqual(target.module, target.browser);
      assert(files.has(target.module.default.slice(2)));
      assert(files.has(target.module.types.slice(2)));
    }
    assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
    for (const key of Object.keys(pkg.exports)) {
      const subpath = p.name + (key === '.' ? '' : key.slice(1));
      run(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import {createRequire} from 'node:module';const name=process.argv[1]; const esm=await import(name); const cjs=createRequire(import.meta.url)(name); if (!Object.keys(esm).length || Object.keys(esm).some(k=>cjs[k]!==esm[k])) throw Error(name)",
          subpath,
        ],
        single,
      );
    }
    records.push({
      name: p.name,
      version: p.version,
      filename: p.filename,
      sha256: sha(file),
      bytes: p.size,
      unpackedBytes: p.unpackedSize,
      files: p.files.length,
      private: pkg.private,
    });
  }
  // Confirm a removed file is not retained, and packing twice is reproducible.
  for (const name of names)
    writeFileSync(join(project, 'packages', name, 'dist/esm/stale.js'), 'throw Error()');
  const second = pack();
  assert.equal(second.length, first.length);
  for (const p of records) {
    const file = join(dir, p.filename);
    assert.equal(sha(file), p.sha256, 'Package contents changed after re-packing ' + p.name);
    cpSync(file, join(out, p.filename));
  }
});
writeFileSync(join(out, 'manifest.json'), JSON.stringify(records, null, 2) + '\n');
console.table(records.map(({ name, bytes, files }) => ({ name, bytes, files })));
