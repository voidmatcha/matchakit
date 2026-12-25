import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { artifacts, scratch, install } from '../../scripts/tooling.mjs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const home = dirname(fileURLToPath(import.meta.url));
const bytes = await readFile(resolve(home, 'plan.json'));
const plan = JSON.parse(bytes);
const expected = (await readFile(resolve(home, 'plan.sha256'), 'utf8')).split(' ')[0];
const hash = (b) => createHash('sha256').update(b).digest('hex');
assert.equal(hash(bytes), expected, 'Predeclared plan changed');
const packs = resolve(artifacts, 'packs');
const packed = async () =>
  JSON.parse(await readFile(resolve(packs, 'manifest.json'), 'utf8')).find((r) => r.name === '@matchakit/motion-fit');
const archive = resolve(process.argv[2] ?? resolve(packs, (await packed()).filename));
const archiveHash = hash(await readFile(archive));
const { fitMotion, playback, samplePlayback } = scratch((dir) => {
  install(dir, [archive]);
  const req = createRequire(resolve(dir, 'package.json'));
  return req('@matchakit/motion-fit');
});
const clamp = (t) => Math.max(0, Math.min(1, t));
const fifth = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function truth(kind, k, t) {
  switch (kind) {
    case 'power':
      return t ** k;
    case 'outpower':
      return 1 - (1 - t) ** k;
    case 'exponential':
      return Math.expm1(k * t) / Math.expm1(k);
    case 'cosine':
      return (1 - Math.cos(Math.PI * t)) / 2;
    case 'logistic': {
      const f = (t) => 1 / (1 + Math.exp(-k * (t - 0.5)));
      return (f(t) - f(0)) / (f(1) - f(0));
    }
    case 'arctangent':
      return (Math.atan(k * (t - 0.5)) + Math.atan(k * 0.5)) / (2 * Math.atan(k * 0.5));
    case 'smootherstep':
      return fifth(t);
    case 'shifted':
      return fifth(clamp((t - 0.17) / 0.71));
    case 'sinewiggle':
      return t + 0.06 * Math.sin(2 * Math.PI * t);
    case 'damped':
      return 1 - Math.exp(-5 * t) * Math.cos(14 * t);
    case 'cycles':
      return 0.5 - 0.5 * Math.cos(4 * Math.PI * t);
    case 'triangle':
      return 1 - Math.abs(2 * t - 1);
    case 'asymmetric':
      return t < 0.35 ? fifth(t / 0.35) : 1 - fifth((t - 0.35) / 0.65);
    case 'step':
      return t < 0.37 ? 0 : 1;
    case 'jumps':
      return t < 0.19 ? 0 : t < 0.62 ? 0.4 : 1;
    case 'needle':
      return t + 0.07 * Math.max(0, 1 - Math.abs(t * 960 - 217) / 3);
    case 'flat':
      return 0.25;
    default:
      throw Error(kind);
  }
}
const times = Array.from(
  { length: plan.durationMs / plan.trainingStepMs + 1 },
  (_, i) => i * plan.trainingStepMs,
);
function score(predict, fn) {
  let peak = 0,
    total = 0,
    worstMs = 0;
  for (let ms = 0; ms <= plan.durationMs; ms += plan.denseStepMs) {
    let px;
    try {
      px = predict(ms);
    } catch {
      return null;
    }
    if (!Number.isFinite(px)) return null;
    const e = Math.abs(px - fn(ms / plan.durationMs));
    total += e * e;
    if (e > peak) {
      peak = e;
      worstMs = ms;
    }
  }
  return {
    maxErrorPx: peak,
    rmsePx: Math.sqrt(total / (plan.durationMs + 1)),
    worstMs,
    withinBudget: peak <= plan.budgetPx,
  };
}
const start = performance.now(),
  results = [];
for (const stratum of plan.strata)
  for (const [id, kind, k] of plan.functions) {
    const fn = (t) => plan.amplitudePx * truth(kind, k, t);
    const rows = times.map((ms, i) => ({
      ms,
      px: fn(ms / plan.durationMs) + (stratum === 'exact' ? 0 : 0.15 * Math.sin(17 * i + 0.7)),
    }));
    let report,
      basePredict,
      baselineError = null;
    const ts = performance.now();
    try {
      report = fitMotion(rows, { maxErrorPx: plan.budgetPx });
      if (report.selected) {
        const p = playback(report);
        basePredict = (ms) => samplePlayback(p, ms - report.startMs);
      }
    } catch (e) {
      baselineError = e.message;
    }
    const baselineMs = performance.now() - ts;
    const baseline = basePredict ? score(basePredict, fn) : null;
    results.push({
      id,
      stratum,
      baseline: {
        selected: report?.selected ?? null,
        validation: report?.validation?.status ?? null,
        error: baselineError,
        score: baseline,
        elapsedMs: baselineMs,
      },
    });
  }
const elapsedMs = performance.now() - start;
assert.equal(results.length, 48);

const strata = Object.fromEntries(
  plan.strata.map((s) => {
    const r = results.filter((r) => r.stratum === s);
    return [
      s,
      {
        cases: r.length,
        baselineWithinBudget: r.filter((x) => x.baseline.score?.withinBudget).length,
        denseMisses: r.filter((x) => !x.baseline.score?.withinBudget).map((x) => x.id),
      },
    ];
  }),
);
const output = {
  protocol: plan.protocol,
  planSha256: expected,
  archive,
  archiveSha256: archiveHash,
  runnerSha256: hash(await readFile(fileURLToPath(import.meta.url))),
  consumerResolution: 'CommonJS public package export',
  createdAt: new Date().toISOString(),
  node: process.version,
  diagnosticOnly: true,
  acceptanceEligible: false,
  elapsedMs,
  strata,
  results,
  limitations: plan.limitations,
};
const reportBytes = JSON.stringify(output, null, 2) + '\n';

await mkdir(artifacts, { recursive: true });
await writeFile(resolve(artifacts, 'independent.json'), reportBytes);
console.log(JSON.stringify({ archiveSha256: archiveHash, strata, elapsedMs }, null, 2));
assert(elapsedMs < plan.runtimeGuardMs, 'Runtime guard exceeded');
// Cases the default fit got right when this floor was set, exact and noisy.
const BASELINE = [14, 10];
for (const [i, key] of plan.strata.entries()) {
  const scores = strata[key];
  assert.equal(scores.cases, 24);
  assert(scores.baselineWithinBudget >= BASELINE[i]);
}
assert(!results.some((r) => r.baseline.error), 'Unexpected fit exception');
