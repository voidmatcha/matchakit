#!/usr/bin/env python3
"""Verify packed Matchakit sources inside an isolated ui-clone-skills host."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess as sp
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

if not __debug__:
    raise SystemExit("This verifier requires Python assertions")
ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument("--host", type=Path, required=True)
parser.add_argument("--archives", type=Path, required=True)
parser.add_argument("--out", type=Path, default=ROOT / "artifacts/host")
args = parser.parse_args()
host = args.host.resolve(strict=True)
args.out.mkdir(parents=True, exist_ok=True)
output = Path(tempfile.mkdtemp(prefix="trial-", dir=args.out.resolve()))
args.out.joinpath("latest.path").write_text(str(output) + "\n")
work = Path(tempfile.mkdtemp(prefix="matchakit-host-"))
copy = work / "host"
copy.mkdir()


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def write(p, data):
    p.write_text(json.dumps(data, indent=2) + "\n")


files = {}


def original(src, dest):
    if src.is_dir():
        for p in sorted(src.rglob("*")):
            if p.is_file() and not any(
                x in p.parts for x in ["__pycache__", "node_modules"]
            ):
                original(p, dest / p.relative_to(src))
        return
    assert src.is_file() and not src.is_symlink(), src
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)
    files[str(src.relative_to(host))] = sha(src)


for path in [
    "skills",
    "bin/ui-clone",
    "package.json",
    "pyproject.toml",
    "uv.lock",
    "ui_clone/fast/__main__.py",
    "scripts/verify/skill-modules.mjs",
    "scripts/verify/matchakit-lock.json",
]:
    original(host / path, copy / path)
private_before = {
    name: sha(copy / "skills" / owner / "scripts" / name / "package.json")
    for name, owner in [("motion-fit", "visual-debug"), ("capture-ready", "ui-capture")]
}
provenance = {}
for name, owner in [("motion-fit", "visual-debug"), ("capture-ready", "ui-capture")]:
    archives = list(args.archives.resolve().glob("matchakit-" + name + "-*.tgz"))
    assert len(archives) == 1, (name, archives)
    archive = archives[0]
    destination = copy / "skills" / owner / "scripts" / name
    selected = {}
    pkg = {}
    with tarfile.open(archive) as tar:
        for member in tar:
            p = PurePosixPath(member.name)
            assert not p.is_absolute() and ".." not in p.parts, member.name
            if not member.isfile():
                continue
            if member.name == "package/package.json":
                pkg = json.loads(tar.extractfile(member).read())
            if (
                len(p.parts) == 4
                and p.parts[:3] == ("package", "dist", "module")
                and p.suffix == ".js"
            ):
                target = p.name
            elif (
                len(p.parts) == 4
                and p.parts[:3] == ("package", "dist", "types")
                and p.name.endswith(".d.ts")
            ):
                target = p.name
            else:
                continue
            assert target not in selected, target
            selected[target] = tar.extractfile(member).read()
    source = json.loads((ROOT / "packages" / name / "package.json").read_text())
    assert (pkg["name"], pkg["version"]) == (source["name"], source["version"])
    assert "index.js" in selected and "index.d.ts" in selected
    # The probe subpath shim belongs only to the npm package.
    if name == "motion-fit":
        selected.pop("public-probe.js")
    # Keep the host's CLI/batch adapters and private package manifest. All library
    # sources and public declarations come from the new tarball.
    for p in destination.iterdir():
        if p.is_file() and (p.suffix == ".js" or p.name.endswith(".d.ts")):
            p.unlink()
    for name_in_pack, body in selected.items():
        (destination / name_in_pack).write_bytes(body)
    assert sha(destination / "package.json") == private_before[name]
    provenance[name] = {
        "archive": str(archive),
        "sha256": sha(archive),
        "publicPackage": pkg["name"],
        "version": pkg["version"],
        "vendoredFiles": {
            f: hashlib.sha256(b).hexdigest() for f, b in selected.items()
        },
    }
node = shutil.which("node")
assert node
isolated_home = work / "home"
isolated_home.mkdir()
env = {k: v for k, v in os.environ.items() if k in ["PATH", "TMPDIR", "LANG", "LC_ALL"]}
env.update(
    HOME=str(isolated_home),
    UI_CLONE_ROOT=str(copy),
    PYTHONDONTWRITEBYTECODE="1",
    npm_config_offline="true",
)
rows = []


def run(label, args, expected=0, input=None, json_output=True):
    result = sp.run(
        args, cwd=work, env=env, input=input, text=True, capture_output=True, timeout=30
    )
    (output / (label + ".stdout")).write_text(result.stdout)
    (output / (label + ".stderr")).write_text(result.stderr)
    row = {
        "label": label,
        "exit": result.returncode,
        "expected": expected,
        "command": [str(x) for x in args],
    }
    rows.append(row)
    write(output / "processes.json", rows)
    assert result.returncode == expected, (
        label,
        result.returncode,
        result.stderr[-1500:],
        result.stdout[-500:],
    )
    if json_output:
        return json.loads(result.stdout)
    return result.stdout


helper = copy / "skills/ui-reverse-engineering/scripts/ui-clone.mjs"
verify = copy / "scripts/verify/skill-modules.mjs"
run("lock-verification", [node, verify], json_output=False)
doctor = run("doctor", [node, helper, "doctor"])
assert all(v["status"] == "verified" for v in doctor["modules"].values())
assert (
    doctor["engine"]["status"] == "located" and doctor["dependenciesChecked"] is False
)
assert doctor["engine"]["root"] == str(copy)
valid = {
    "requestedMs": 450,
    "beforeMs": 460,
    "afterMs": 480,
    "earlyMs": 5,
    "lateMs": 100,
}
late = {**valid, "afterMs": 600}
invalid = {**valid, "beforeMs": 500, "afterMs": 490}
for label, data, status, code in [
    ("timing-valid", valid, "within-window", 0),
    ("timing-late", late, "outside-window", 2),
    ("timing-invalid-clock", invalid, "inconclusive", 2),
]:
    report = run(label, [node, helper, "diagnose", "-"], code, json.dumps(data))
    assert report["status"] == status and report["acceptanceEligible"] is False
for label, data in [
    ("malformed", "{"),
    ("ambiguous", json.dumps({"samples": [], "requestedMs": 450})),
    ("unknown", "{}"),
]:
    run(label, [node, helper, "diagnose", "-"], 1, data, json_output=False)
track = [{"ms": i * 25, "px": i * 5, "subjectKey": "card"} for i in range(9)]
fit = run("motion-valid", [node, helper, "diagnose", "-"], 0, json.dumps(track))
assert (
    fit["selected"] == "linear"
    and fit["validation"]["status"] == "insufficient"
    and fit["acceptanceEligible"] is False
)
changed = [
    {**p, "subjectKey": "other" if i == 4 else "card"} for i, p in enumerate(track)
]
run(
    "motion-changed-subject",
    [node, helper, "diagnose", "-"],
    1,
    json.dumps(changed),
    json_output=False,
)
run("wrapper-doctor", [node, copy / "bin/ui-clone", "doctor"])
run(
    "wrapper-valid",
    [node, copy / "bin/ui-clone", "diagnose", "-"],
    0,
    json.dumps(valid),
)
run(
    "wrapper-motion-help",
    [node, copy / "bin/ui-clone", "fit-motion", "--help"],
    json_output=False,
)
# Compile from outside the monorepo, consuming only the public declarations
# shipped in the tarballs. No workspace type paths are available here.
timing = work / "timing.mjs"
timing.write_text(
    """import {compareTimedMotion, inspectExit, planTimingReads} from './host/skills/visual-debug/scripts/timed-motion.mjs';
import * as core from './host/skills/visual-debug/scripts/motion-fit/timing.js';
import assert from 'node:assert/strict';
assert.equal(compareTimedMotion, core.compareTimedMotion);
assert.equal(inspectExit, core.inspectExit);
assert.equal(planTimingReads, core.planTimingReads);
const track = (id, mid) => ({
  id, inputMs: 0, width: 200, height: 300, subjectKey: 'card', unit: 'px',
  frames: [0,mid,0].map((value, ms) => ({ms,value})),
});
const report = compareTimedMotion({ref:track('a',5), repeat:track('b',5), impl:track('c',-5)},
  {clock:'input', targetsMs:[0,2], maxGapMs:1, limits:{position:0,speed:0,path:0}});
console.log(JSON.stringify(report));
"""
)
report = run("motion-timing", [node, timing])
assert report["status"] == "different" and report["acceptanceEligible"] is False
pair = report["pairs"]["ref-impl"]
assert pair["position"]["maximum"] == 0 and pair["positionEvidence"]["direct"]["maximum"] == 10

checks = work / "public-types.mts"
checks.write_text(
    """import {compareTimedMotion} from './host/skills/visual-debug/scripts/motion-fit/timing.js';
const timing = compareTimedMotion({}, {clock:'input', targetsMs:[0,2], maxGapMs:1,
  limits:{position:0,speed:0,path:0}});
const peak:number|null = timing.pairs['ref-impl'].positionEvidence.direct.maximum;
import {fitLinear,assertMotion,type Sample} from './host/skills/visual-debug/scripts/motion-fit/index.js';\nimport {compareMotion} from './host/skills/visual-debug/scripts/motion-fit/compare.js';\nimport {inspectCaptureTiming} from './host/skills/ui-capture/scripts/capture-ready/index.js';\nconst rows:Sample[]=[{ms:0,px:0},{ms:1,px:1},{ms:2,px:2}];\nfitLinear(rows);compareMotion(rows,rows);assertMotion(rows,rows,{maxErrorPx:0});\ninspectCaptureTiming({requestedMs:1,beforeMs:2,afterMs:4,earlyMs:0,lateMs:3});\n"""
)
tsc = ROOT / "node_modules/typescript/bin/tsc"
assert tsc.is_file()
run(
    "public-types",
    [
        node,
        tsc,
        "--noEmit",
        "--strict",
        "--target",
        "es2022",
        "--module",
        "NodeNext",
        checks,
    ],
    json_output=False,
)
tamper = copy / "skills/ui-capture/scripts/capture-ready/index.js"
original_capture = tamper.read_bytes()
tamper.write_text(tamper.read_text() + "\n// Controlled tamper test.\n")
doctor_after = run("tampered-doctor", [node, helper, "doctor"])
assert doctor_after["modules"]["capture-ready"]["status"] == "mismatch"
run(
    "tampered-command",
    [node, helper, "diagnose", "-"],
    1,
    json.dumps(valid),
    json_output=False,
)
tamper.write_bytes(original_capture)
run("restored-lock-verification", [node, verify], json_output=False)
assert all(sha(host / f) == h for f, h in files.items())
summary = {
    "host": str(host),
    "isolatedCopy": str(copy),
    "sourceUnchanged": True,
    "sourceFileHashes": files,
    "packages": provenance,
    "commands": rows,
    "publicTypecheck": "passed",
    "engineRuntimeChecked": False,
    "browserRun": False,
    "originalHostLocksVerified": True,
    "privateManifestsPreserved": True,
    "tamperedModuleRejected": True,
    "diagnosticOnly": True,
    "acceptanceEligible": False,
}
write(output / "summary.json", summary)
write(args.out / "summary.json", summary)
print(
    "Passed",
    len(rows),
    "commands; packed sources and public types consumed; host source unchanged",
)
print("Read", output / "summary.json")
