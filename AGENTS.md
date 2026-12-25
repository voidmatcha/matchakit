# Matchakit

Small JavaScript libraries. Each does one job, has no runtime dependencies and lets users check its claims.

Commands and the release steps are in [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md). Read it before a release.

## Rules

- Edit `packages/*/src` only. `dist` and the declarations are generated.
- No `any`, `@ts-ignore` or non-erasable TypeScript syntax. Functions passed to a browser page are serialized, so they cannot use imports or outer variables.
- Entry points expose public functions and types only. `test/check.mts` and `test/check.cts` guard this.
- Reports are diagnostic: keep `diagnosticOnly: true` and `acceptanceEligible: false`. Missing or doubtful observations stay unresolved and never count as a pass.
- Add a test with every change to a verdict or a refusal, and make sure it fails without the change.
- Add a changeset when users will notice the change. Do not edit versions by hand.
- Work on `dev`. Squash it into one commit on `main` for each release, without pull requests. Write documents, comments and commits in English.

## Ask first

Pushing a release tag publishes to npm and cannot be undone. Never push one, or publish by hand, without the owner's approval.
