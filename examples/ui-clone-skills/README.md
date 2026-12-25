# Verify Matchakit inside a ui-clone-skills host

This verifier accepts a reviewed local ui-clone-skills checkout and packed
Matchakit archives. It creates a disposable host copy and vendors the
packages' original JavaScript and public TypeScript declarations from those
archives. It preserves the host's private CLI, batch adapter and package
manifests, then checks the original host locks against both archives. The npm-only
probe export shim is excluded. A stale archive fails even if its version matches.

From the Matchakit root run

```sh
python3 examples/ui-clone-skills/verify.py \
  --host /path/to/ui-clone-skills \
  --archives artifacts/packs \
  --out artifacts/host
```

The archive folder must contain exactly one `matchakit-motion-fit-*.tgz` and
one `matchakit-capture-ready-*.tgz`. Install this repository's development
dependencies first so the public declarations can be checked with TypeScript.
The verifier needs Node 20 or later and Python 3.11 or later. It uses no
network requests and does not install or execute packages from the registry.

The recorded checks include both host entry points, `doctor`, module lock
verification, valid and late capture windows, invalid clocks, malformed and
ambiguous inputs, a linear motion track, a changed tracking subject, an
opposite excursion through the standalone timing entry, public types, and rejection after a deliberate module edit. Every command and result
is written to the requested artifact folder. Source hashes are checked again
after execution. Temporary files are retained for inspection.

Matchakit owns the shared sources. Review and test each change here first.
From the host checkout run `node scripts/verify/skill-modules.mjs --matchakit /path/to/matchakit`.
After reviewing the differences, append `--write` to update the copies and
fingerprints. Recheck without `--write` and run the archive check above.
This source-vendoring test does not prove that the full Python or browser
engine is ready, and it cannot establish whole-site fidelity. It covers the
CLI and standalone skill dispatch path without browser captures.
