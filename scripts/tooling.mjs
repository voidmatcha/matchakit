import { execFileSync } from 'node:child_process';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, mkdirSync, cpSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

export const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const names = ['capture-ready', 'motion-fit'];
export const bin = (name) => join(root, 'node_modules', '.bin', name);
export const artifacts = join(root, 'artifacts');

export function run(program, args, cwd, env = {}, quiet = false) {
  const clean = {
    ...process.env,
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_offline: 'true',
    DENO_NO_UPDATE_CHECK: '1',
    ...env,
  };
  delete clean.NODE_PATH;
  delete clean.NODE_OPTIONS;
  return execFileSync(program, args, {
    cwd,
    env: clean,
    timeout: 120000,
    encoding: 'utf8',
    stdio: quiet ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
}
export function scratch(fn) {
  const work = mkdtempSync(join(tmpdir(), 'matchakit-'));
  try {
    return fn(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
export function npm(args, cwd, quiet = false) {
  const cli = process.env.npm_execpath;
  return cli?.endsWith('npm-cli.js')
    ? run(process.execPath, [cli, ...args], cwd, {}, quiet)
    : run('npm', args, cwd, {}, quiet);
}
export function install(consumer, files) {
  mkdirSync(consumer, { recursive: true });
  writeFileSync(
    join(consumer, 'package.json'),
    JSON.stringify({ name: 'independent-client', private: true, type: 'module' }),
  );
  npm(
    [
      'install',
      '--offline',
      '--engine-strict',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--cache',
      join(consumer, '.npm-cache'),
      ...files.map((f) => resolve(f)),
    ],
    consumer,
  );
  for (const file of [
    'check.mjs',
    'imports.mjs',
    'check.cts',
    'check.mts',
    'browser.js',
    'small.js',
    'page.mjs',
  ]) {
    cpSync(join(root, 'test', file), join(consumer, file));
  }
}
