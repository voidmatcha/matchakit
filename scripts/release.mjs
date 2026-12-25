// Check a release tag such as @matchakit/motion-fit@0.0.2 and stage exactly the verified archive for publishing.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { artifacts, names, root } from './tooling.mjs';

const tag = process.argv[2] ?? '';
const [, name, version] = tag.match(/^@matchakit\/([a-z-]+)@(\d+\.\d+\.\d+)$/) ?? [];
assert(names.includes(name), 'Unknown release tag: ' + tag);
const folder = join(root, 'packages', name);
const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
assert.equal(pkg.version, version, 'The tag and package.json name different versions');

const changelog = readFileSync(join(folder, 'CHANGELOG.md'), 'utf8');
const section = changelog.split(/^## /m).find((part) => part.split('\n', 1)[0].trim() === version);
const notes = section?.slice(section.indexOf('\n')).trim();
assert(notes, 'CHANGELOG.md has no entry for ' + version);

const packs = join(artifacts, 'packs');
const manifest = JSON.parse(readFileSync(join(packs, 'manifest.json'), 'utf8'));
const record = manifest.find((r) => r.name === pkg.name && r.version === version);
assert(record, 'Run npm run pack:verify first');
const archive = join(packs, record.filename);
assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'), record.sha256);

const out = join(artifacts, 'release');
mkdirSync(out, { recursive: true });
copyFileSync(archive, join(out, 'package.tgz'));
writeFileSync(join(out, 'notes.md'), notes + '\n');
console.log(pkg.name + '@' + version, record.sha256);
