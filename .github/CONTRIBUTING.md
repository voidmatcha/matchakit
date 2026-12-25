# Working on Matchakit

## Check a change

```bash
npm ci --ignore-scripts
npm test             # build, types, unit tests and examples
npm run pack:verify  # install the packed archives in an empty project
```

The browser and runtime checks also need Chromium, Deno and Bun. CI runs them on every push.

Sources are TypeScript in `packages/*/src`. The build writes `dist`, including the type declarations, so never edit `dist`.

## Record a change

Work on `dev` and commit freely. Run `npm run changeset` when users will notice the change. Pick the packages and describe the effect in one sentence. Choose `patch` while the packages are at 0.0.x.

## Release

`main` gets one commit per release, without a pull request. Pushing a tag publishes to npm. Pushing `main` does not.

1. On `dev`, `npm run version-packages` turns the notes into versions and changelogs. Read the result, then commit it.
2. Squash the work into one commit:

   ```bash
   git switch main
   git merge --squash dev
   git commit -m "Release motion-fit 0.0.3"
   ```

3. Push `main` and wait for CI to pass.
4. `npm run tag-packages` creates the tags, such as `@matchakit/motion-fit@0.0.3`.
5. `git push origin "refs/tags/@matchakit/motion-fit@0.0.3"` for each new tag.
6. Start the next round with `git switch -C dev main`, once `git diff dev main` is empty.

Never rewrite commits that are already on `origin/main`: release tags and npm provenance point to them.

The Publish workflow checks the tag, builds from scratch, runs the tests and publishes the archive that passed. It then creates the GitHub release. Release tags cannot be moved or deleted, so a mistake needs a new version.

npm accepts these releases through its trusted publisher for `publish.yml`. Renaming that file means running `npm trust github` again for each package.

Do not publish with `npm publish` from a package folder: a leftover `dist` can end up in the archive.
