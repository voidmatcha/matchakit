#!/usr/bin/env python3
"""Exercise Matchakit in a disposable copy of the e2e-skills write example."""

import argparse
import base64
import hashlib
import json
import os
import shutil
import signal
import socket
import subprocess as sp
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / "artifacts/e2e"
HERE.mkdir(exist_ok=True, parents=True)
if not __debug__:
    raise SystemExit("This verifier requires Python assertions")
parser = argparse.ArgumentParser()
parser.add_argument("--source", type=Path, required=True)
parser.add_argument("--dependencies", type=Path, required=True)
parser.add_argument("--archives", type=Path, required=True)
args = parser.parse_args()
source = args.source.resolve() / "examples/react-optimistic-write"
assert source.is_dir() and args.dependencies.is_dir()
browser = os.environ.get(
    "UI_CLONE_CHROMIUM_PATH",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
)
assert Path(browser).is_file()


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def write(p, obj):
    p.write_text(json.dumps(obj, indent=2) + "\n")


original = {
    str(p.relative_to(source)): sha(p)
    for p in source.rglob("*")
    if p.is_file()
    and not any(
        t in p.parts
        for t in ["node_modules", "dist", "test-results", "playwright-report"]
    )
}
tmp = tempfile.TemporaryDirectory(prefix="matchakit-e2e-")
run = Path(tmp.name)
logs = Path(tempfile.mkdtemp(prefix="trial-", dir=HERE))
(HERE / "latest.path").write_text(str(logs) + "\n")
write(
    logs / "plan.json",
    {
        "source": str(args.source.resolve()),
        "sourceFiles": original,
        "runtime": str(run),
        "rule": "Original write assertion, retries=0, six controls. Optional after-failure observation must never change status. Separate numeric motion regression has fixed 0.5px budget.",
    },
)
demo = run / "demo"
shutil.copytree(
    source,
    demo,
    ignore=shutil.ignore_patterns(
        "node_modules", "dist", "test-results", "playwright-report"
    ),
)
shutil.copytree(args.dependencies, demo / "node_modules", symlinks=True)
helper = ROOT / "examples/e2e-skills/after-failure.mjs"
for mode in ["installed", "absent", "failing"]:
    directory = run / "consumers" / mode
    directory.mkdir(parents=True)
    shutil.copy2(helper, directory / "after-failure.mjs")
    directory.joinpath("package.json").write_text('{"private":true,"type":"module"}\n')
install = run / "consumers/installed"
archives = sorted(
    str(p.resolve())
    for p in args.archives.glob("*.tgz")
    if p.name.startswith(("matchakit-capture-ready-", "matchakit-motion-fit-"))
)
assert len(archives) == 2, archives
with (logs / "install.log").open("w") as out:
    sp.run(
        [
            "npm",
            "install",
            "--offline",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            *archives,
        ],
        cwd=install,
        stdout=out,
        stderr=sp.STDOUT,
        check=True,
    )
package = run / "consumers/failing/node_modules/@matchakit/capture-ready"
package.mkdir(parents=True)
write(
    package / "package.json",
    {"name": "@matchakit/capture-ready", "type": "module", "exports": "./index.js"},
)
(package / "index.js").write_text(
    'export function inspectCapture(){throw Error("controlled diagnostic error")}\n'
)
assert (
    not (run / "node_modules").exists()
    and not (run / "consumers/absent/node_modules").exists()
)
path = demo / "tests/optimistic-write.spec.mjs"
body = path.read_text()
path.write_text(
    body
    + """\n// The original test body is retained verbatim above.\ntest.afterEach(async ({ page }, testInfo) => {\n const mode=process.env.MATCHAKIT_MODE;\n if(mode==='off')return;\n const {attachAfterFailure}=await import(`../../consumers/${mode}/after-failure.mjs`);\n await attachAfterFailure(page,testInfo,'.demo-card');\n});\n"""
)
(demo / "pilot.config.mjs").write_text(
    """import original from './playwright.config.mjs';\nexport default {...original,outputDir:process.env.PILOT_OUT+'/test-results',reporter:[['json',{outputFile:process.env.PILOT_OUT+'/report.json'}]],use:{...original.use,launchOptions:{executablePath:process.env.UI_CLONE_CHROMIUM_PATH}}};\n"""
)


def specs(s):
    for x in s.get("specs", []):
        yield x
    for c in s.get("suites", []):
        yield from specs(c)


def open_port(port):
    try:
        with socket.create_connection(("127.0.0.1", port), 0.2):
            return True
    except OSError:
        return False


records = []
for mode, fault in [(m, True) for m in ["off", "installed", "absent", "failing"]] + [
    (m, False) for m in ["off", "installed"]
]:
    name = mode + ("-fault" if fault else "-healthy")
    out = logs / name
    out.mkdir()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = {
        k: v
        for k, v in os.environ.items()
        if k in ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"]
    }
    env.update(
        CI="1",
        PORT=str(port),
        UI_CLONE_CHROMIUM_PATH=browser,
        MATCHAKIT_MODE=mode,
        PILOT_OUT=str(out),
        DEMO_FAULT_MODE="omit-post" if fault else "",
    )
    cmd = [
        "node",
        "node_modules/playwright/cli.js",
        "test",
        "tests/optimistic-write.spec.mjs",
        "--config=pilot.config.mjs",
        "--grep=sends exactly one like write before accepting optimistic success$",
        "--retries=0",
        "--workers=1",
    ]
    start = time.monotonic()
    with (out / "run.log").open("w") as log:
        proc = sp.Popen(
            cmd, cwd=demo, env=env, stdout=log, stderr=sp.STDOUT, start_new_session=True
        )
        try:
            rc = proc.wait(timeout=65)
        except sp.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(timeout=5)
            raise
    report = json.loads((out / "report.json").read_text())
    results = [v for s in specs(report) for t in s["tests"] for v in t["results"]]
    assert len(results) == 1 and results[0]["retry"] == 0
    result = results[0]
    expected = "failed" if fault else "passed"
    assert result["status"] == expected and rc == int(fault), (
        name,
        rc,
        result["status"],
    )
    if fault:
        assert any(
            "waitForRequest" in x.get("message", "")
            and "Timeout 3000ms exceeded" in x.get("message", "")
            for x in result["errors"]
        )
    attachments = [
        a for a in result.get("attachments", []) if a["name"] == "after-failure-capture"
    ]
    observations = []
    if not fault or mode == "off":
        assert not attachments
    else:
        assert len(attachments) == 1
        a = attachments[0]
        obs = (
            json.loads(Path(a["path"]).read_bytes())
            if "path" in a
            else json.loads(base64.b64decode(a["body"]))
        )
        assert obs["diagnosticOnly"] and obs["acceptanceEligible"] is False
        if mode in ["absent", "failing"]:
            assert obs["reasons"] == ["optional-diagnostic-unavailable"]
        if mode == "installed":
            assert obs["sampledAtMs"] is not None and obs["metrics"]["nodes"] > 0
        observations.append(obs)
    for _ in range(20):
        if not open_port(port):
            break
        time.sleep(0.1)
    assert not open_port(port), "Copied server did not stop"
    row = dict(
        case=name,
        status=result["status"],
        exit=rc,
        seconds=round(time.monotonic() - start, 2),
        serverStopped=True,
        observations=observations,
    )
    records.append(row)
    write(logs / "partial.json", records)
    print(name, row["status"], row["seconds"], flush=True)
shutil.copyfile(
    ROOT / "examples/e2e-skills/motion-regression.mjs",
    install / "motion-regression.mjs",
)
(install / "check-motion.mjs").write_text(
    """import assert from 'node:assert/strict';\nimport {assertRecordedMotion} from './motion-regression.mjs';\nconst samples=[0,25,50,75,100].map(ms=>({ms,px:ms/4,subjectKey:'heart'}));\nassertRecordedMotion(samples,samples,{maxErrorPx:.5,maxGapMs:25,expectedTimesMs:samples.map(s=>s.ms)});\nassert.throws(()=>assertRecordedMotion(samples,samples.map((s,i)=>i===2?{...s,px:s.px+2}:s),{maxErrorPx:.5}),{name:'MotionAssertionError'});\nconsole.log('unchanged track passes; 2px deviation fails at 0.5px budget');\n"""
)
with (logs / "motion.log").open("w") as log:
    sp.run(
        ["node", "check-motion.mjs"],
        cwd=install,
        stdout=log,
        stderr=sp.STDOUT,
        check=True,
    )
assert path.read_text().startswith(body)
assert all(sha(source / f) == h for f, h in original.items())
summary = dict(
    cases=records,
    sourceUnchanged=True,
    originalAssertionsPreserved=True,
    retries=0,
    repeatEach=1,
    motion="numeric control passed, separate from browser assertions",
    disposableRuntime=True,
    diagnosticOnly=True,
    acceptanceEligible=False,
    packageHashes={Path(a).name: sha(Path(a)) for a in archives},
)
write(logs / "summary.json", summary)
write(HERE / "summary.json", summary)
print("Read", logs / "summary.json", flush=True)
