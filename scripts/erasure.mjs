// The TypeScript migration may add types only. With the types removed, every
// file must have the same tokens as its JavaScript in the given commit.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import prettier from 'prettier';
import ts from 'typescript';

const [base, ...files] = process.argv.slice(2);
if (!base || !files.length) throw new Error('Usage: erasure.mjs <commit> <file.ts>...');
const compilerOptions = {
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022,
  verbatimModuleSyntax: true,
  removeComments: true,
};
// Prettier settles quotes, semicolons and parentheses. Line breaks and trailing commas are not code.
const emit = async (code) => {
  const plain = ts.transpileModule(code, { compilerOptions }).outputText;
  const text = await prettier.format(plain, {
    parser: 'babel',
    printWidth: 110,
    singleQuote: true,
    trailingComma: 'none',
  });
  const leaves = [];
  const source = ts.createSourceFile('a.js', text, ts.ScriptTarget.ES2022, true);
  const walk = (node) => {
    const children = node.getChildren(source);
    if (children.length) children.forEach(walk);
    else if (node.getText(source)) leaves.push(node.getText(source));
  };
  walk(source);
  return leaves;
};
let failed = 0;
for (const file of files) {
  if (basename(file) === 'types.ts') continue;
  const before = execFileSync('git', ['show', `${base}:${file.replace(/\.ts$/, '.js')}`], {
    encoding: 'utf8',
  });
  const [old, now] = await Promise.all([emit(before), emit(readFileSync(file, 'utf8'))]);
  const at = old.findIndex((token, i) => token !== now[i]);
  if (at < 0 && old.length === now.length) continue;
  failed++;
  const from = at < 0 ? old.length : at;
  console.log(
    `${file}: code changed\n  was: ${old.slice(from - 5, from + 8).join(' ')}\n  now: ${now.slice(from - 5, from + 8).join(' ')}`,
  );
}
console.log(`${files.length - failed} of ${files.length} files keep their code`);
process.exitCode = failed ? 1 : 0;
