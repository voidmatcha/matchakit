# Developing Matchakit

Use Node 24 and npm in the workspace root. Run `npm ci --ignore-scripts` first.

## Develop and check the candidate

Run these commands in order or use `npm run check` after preparing the browser and runtimes. Set `UI_CLONE_CHROMIUM_PATH` to an installed Chrome or Chromium executable, or install the Chromium build for the locked Playwright version. The runtime check also needs Bun and Deno on PATH.

| Command | Checks |
| --- | --- |
| `npm test` | Build, shared exports, strict TypeScript, unit cases, E2E helper and Vitest examples |
| `npm run pack:verify` | Cold and stale builds, archive contents, size ceilings, reproducibility, publint, Are the Types Wrong, independent installs, types and per-export size checks in browser and Node ESM bundles |
| `npm run benchmark` | Default fits, invalid recordings, and real observation replays |
| `npm run benchmark:packed` | Fixed 48-case exact and noisy evaluation using the installed tarball |
| `npm run test:browser` | CSS assets, keyframe-guided sampling, rendered positions, esbuild size ceilings, offline demo and reduced motion |
| `npm run test:runtimes` | Packed Deno and Bun consumers, Bun browser builds and rendered checks |

The pack check writes `artifacts/packs/manifest.json` and `artifacts/bundles.json`. The latter binds each size to the installed tarballs and esbuild version. It measures one minified ES2022 export at a time, checks every public name and subpath, and requires unused imports to emit zero bytes. The separate CommonJS check disables the bundler-specific condition, executes each bundled entry, and checks both export names and total size. Bundle bytes exclude the app and differ from npm download size. The limits in `scripts/bundles.mjs` apply to that build configuration.

The timing entry has separate limits for `compareTimedMotion`, `inspectExit` and `planTimingReads`. The first two include raw clock validation. The planner adds bounded resampling and independent validation exclusions. The archive budget remains 235,000 bytes for motion-fit. Measure CommonJS separately because requiring a subpath loads all its functions.

The [CI workflow](../.github/workflows/ci.yml) also runs `npm audit` and the packed Node consumer under Node 22 and 20. No workflow publishes packages. Ordinary `npm pack --workspaces` builds each member through its prepack script. If lifecycle scripts are disabled, build explicitly before packing. Keep the root private. A public release would require a reviewed change to the individual package flags and new verification of the exact archives.

## Loader details

The motion-fit build formats generated CommonJS with the pinned Prettier version. This improves compression of similar source and compiled files while keeping the documented source and all function names intact. The build uses no consumer-side tooling.

Both packages have zero runtime dependencies. Node 20+ consumers can use ES modules or CommonJS. Bundlers selecting the `browser` or `module` condition get native ES modules for tree shaking. Native Node loaders and custom conditions can resolve a wider graph. Prefer the compare, assert, probe and timing subpaths for small CommonJS consumers. The Node ES module facade and CommonJS entry share function identities. Separate TypeScript declarations support import and require. Deno 2.9.6 can expose extra CommonJS namespace metadata when a single file combines literal `require` calls with dynamic `import()`. Prefer static named imports for portable namespace keys.

