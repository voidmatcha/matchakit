# Changelog

## 0.0.3

### Patch Changes

- Describe the package on npm by the problem it solves.

## 0.0.2

- Write the library in TypeScript and generate its type declarations from the source. The API and the results stay the same.
- Ship the browser and bundler files from `dist/module` instead of `src`.

## 0.0.1

- Route bundlers supporting the `module` condition to native ESM and check size budgets for each export in a clean install.
- Inspect a browser target once and report blockers, unknowns and timing separately.
- Preserve CSS image uncertainty and failed HTML images without fetching assets.
- Provide typed ES module and CommonJS entry points without runtime dependencies.
