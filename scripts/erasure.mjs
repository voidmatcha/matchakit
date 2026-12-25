// The TypeScript migration may add types only. With the types removed, every
// file must equal its JavaScript in the given commit after formatting.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import prettier from 'prettier';
import ts from 'typescript';

const [base, ...files] = process.argv.slice(2);
if (!base || !files.length) throw new Error('Usage: erasure.mjs <commit> <file.ts>...');
const format = (code) => prettier.format(code, { parser: 'babel', printWidth: 110, singleQuote: true, semi: true });
const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: true, removeComments: true };
// Emit both sides through the same printer, so only code can differ.
const emit = (code) => format(ts.transpileModule(code, { compilerOptions }).outputText);
let failed = 0;
for (const file of files) {
  if (basename(file) === 'types.ts') continue;
  const before = execFileSync('git', ['show', `${base}:${file.replace(/\.ts$/, '.js')}`], { encoding: 'utf8' });
  const [old, now] = await Promise.all([emit(before), emit(readFileSync(file, 'utf8'))]);
  if (old === now) continue;
  failed++;
  const a = old.split('\n'), b = now.split('\n');
  const at = a.findIndex((line, i) => line !== b[i]);
  console.log(`${file}: code changed\n  was: ${a[at]}\n  now: ${b[at]}`);
}
console.log(`${files.length - failed} of ${files.length} files keep their code`);
process.exitCode = failed ? 1 : 0;
