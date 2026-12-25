// Compile only the requested member in prepack. Sources are TypeScript.
// dist/module holds plain ESM for browsers and bundlers. Node import and require
// share the CommonJS graph and so the same function objects.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const prettier = require('prettier');

const names = ['motion-fit', 'capture-ready'];
const requested = process.argv.slice(2);
if (requested.some((name) => !names.includes(name))) throw new Error('Unknown workspace');
const format = (code, parser) => prettier.format(code, { parser, printWidth: 110, singleQuote: true });
const fail = (diagnostics) => {
  if (diagnostics.length)
    throw new Error(
      ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: (f) => f,
        getCurrentDirectory: () => __dirname,
        getNewLine: () => '\n',
      }),
    );
};
const config = ts.parseJsonConfigFileContent(
  ts.readConfigFile(path.join(__dirname, 'tsconfig.json'), ts.sys.readFile).config,
  ts.sys,
  __dirname,
);

async function build(name) {
  const root = path.join(__dirname, 'packages', name);
  const pkg = require(path.join(root, 'package.json'));
  const src = path.join(root, 'src');
  const dest = path.join(root, 'dist');
  const files = fs
    .readdirSync(src)
    .filter((f) => f.endsWith('.ts'))
    .sort();
  // Type errors stop the build, and declarations come from the checked sources.
  const declarations = new Map();
  const program = ts.createProgram(
    files.map((f) => path.join(src, f)),
    {
      ...config.options,
      noEmit: false,
      declaration: true,
      emitDeclarationOnly: true,
      outDir: undefined,
    },
  );
  fail(ts.getPreEmitDiagnostics(program));
  fail(program.emit(undefined, (file, code) => declarations.set(path.basename(file), code)).diagnostics);
  const temp = fs.mkdtempSync(path.join(root, '.build-'));
  const write = (file, code) => fs.writeFileSync(path.join(temp, file), code);
  try {
    for (const folder of ['module', 'esm', 'cjs', 'types']) fs.mkdirSync(path.join(temp, folder));
    write('cjs/package.json', '{"type":"commonjs"}\n');
    for (const file of files) {
      const code = fs.readFileSync(path.join(src, file), 'utf8');
      const base = file.slice(0, -3);
      const emit = (module, removeComments) =>
        ts.transpileModule(code, {
          fileName: file,
          compilerOptions: {
            module,
            target: ts.ScriptTarget.ES2022,
            verbatimModuleSyntax: module !== ts.ModuleKind.CommonJS,
            removeComments,
          },
        }).outputText;
      const declaration = declarations.get(base + '.d.ts');
      write('types/' + base + '.d.ts', declaration);
      write('cjs/' + base + '.d.cts', declaration.replace(/\.js(?=['"])/g, '.cjs'));
      if (base === 'types') continue; // types only, nothing to run
      write('module/' + base + '.js', await format(emit(ts.ModuleKind.ESNext, false), 'babel'));
      // Similar formatting lets gzip share repeated text between neighboring members.
      write('cjs/' + base + '.js', await format(emit(ts.ModuleKind.CommonJS, true), 'babel'));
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
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
