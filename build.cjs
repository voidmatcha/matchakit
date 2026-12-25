// Compile only the requested member in prepack. The source and browser entries are ESM.
// Node import and require share a single runtime graph and the same function objects.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const names = ['motion-fit', 'capture-ready'];
const requested = process.argv.slice(2);
if (requested.some(name => !names.includes(name))) throw new Error('Unknown workspace');
async function build(name) {
  const root = path.join(__dirname, 'packages', name);
  const pkg = require(path.join(root, 'package.json'));
  const src = path.join(root, 'src');
  const dest = path.join(root, 'dist');
  const temp = fs.mkdtempSync(path.join(root, '.build-'));
  const write = (file, code) => fs.writeFileSync(path.join(temp, file), code);
  try {
    for (const folder of ['esm', 'cjs', 'types']) fs.mkdirSync(path.join(temp, folder));
    write('cjs/package.json', '{"type":"commonjs"}\n');
    for (const file of fs.readdirSync(src).sort()) {
      const code = fs.readFileSync(path.join(src, file), 'utf8');
      if (file.endsWith('.js')) {
        const output = ts.transpileModule(code, {
          fileName: file, reportDiagnostics: true,
          // The tarball already includes the fully documented ESM source.
          compilerOptions: {
            module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, removeComments: true,
          },
        });
        const errors = output.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error);
        if (errors.length) throw new Error(file + ' ' + errors.map(d => d.messageText).join('\n'));
        // Similar formatting lets gzip share repeated text between neighboring
        // source and CommonJS members while preserving readable function names.
        const emitted = name === 'motion-fit'
          ? await require('prettier').format(output.outputText, { parser: 'babel', printWidth: 110, singleQuote: true })
          : output.outputText;
        write('cjs/' + file, emitted);
      } else if (file.endsWith('.d.ts')) {
        write('types/' + file, code);
        write('cjs/' + file.replace(/\.d\.ts$/, '.d.cts'), code.replace(/\.js(?=['"])/g, '.cjs'));
      }
    }
    for (const [entry, conditions] of Object.entries(pkg.exports)) {
      const file = path.basename(conditions.browser.default);
      const base = entry === '.' ? 'index' : entry.slice(2);
      const api = require(path.join(temp, 'cjs', file));
      write('cjs/' + base + '.cjs', "module.exports = require('./" + file + "');\n");
      const lines = ["import api from '../cjs/" + base + ".cjs';"];
      for (const key of Object.keys(api)) lines.push('export const ' + key + ' = api.' + key + ';');
      write('esm/' + base + '.js', lines.join('\n') + '\n');
      for (const filePath of [conditions.import.types, conditions.require.types]) {
        if (!fs.existsSync(path.join(temp, path.relative('./dist', filePath)))) {
          throw new Error('Missing declaration ' + filePath);
        }
      }
    }
    // Always discard stale output, including files from removed entries.
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function main() {
  for (const name of requested.length ? requested : names) await build(name);
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
