import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const seen = new Set();
for (let i = 0; i < args.length; i++) {
  const flag = args[i];
  if (!['--assert', '--stdout', '--out'].includes(flag) || seen.has(flag))
    throw Error('Usage: node bench/run.mjs [--assert] [--stdout] [--out file]');
  seen.add(flag);
  if (flag === '--out' && (!args[++i] || args[i].startsWith('--'))) throw Error('--out needs a path');
}
if (seen.has('--out') && seen.has('--stdout')) throw Error('Choose --out or --stdout');
const budgetPx = 0.5;
const durationMs = 800;
const trainTimes = Array.from({ length: 21 }, (_, i) => i * 40);
const withheldTimes = Array.from({ length: 20 }, (_, i) => i * 40 + 20);
const denseTimes = Array.from({ length: 801 }, (_, i) => i);
const started = performance.now();
async function runtimeManifest(directory, prefix = '') {
  const files = [];
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const file = resolve(directory, entry.name),
      name = prefix + entry.name;
    if (entry.isDirectory()) files.push(...(await runtimeManifest(file, name + '/')));
    else if (/\.(?:js|cjs|json)$/.test(entry.name))
      files.push([
        name,
        createHash('sha256')
          .update(await readFile(file))
          .digest('hex'),
      ]);
  }
  return files;
}
const runtimeFiles = await runtimeManifest(resolve(root, 'packages/motion-fit/dist'));
const enginePackage = JSON.parse(await readFile(resolve(root, 'packages/motion-fit/package.json')));
const engine = {
  name: enginePackage.name,
  version: enginePackage.version,
  entry: import.meta.resolve('@matchakit/motion-fit').split('/packages/').at(-1),
  runtimeFiles,
  runtimeSha256: createHash('sha256').update(JSON.stringify(runtimeFiles)).digest('hex'),
};
const protocolSha256 = createHash('sha256')
  .update(await readFile(fileURLToPath(import.meta.url)))
  .digest('hex');
const clamp = (n) => Math.min(1, Math.max(0, n));
const smooth = (t) => t * t * (3 - 2 * t);
// Independent polynomial evaluation and bisection. No fitter helpers are used as truth.
function cubic(t, x1, y1, x2, y2) {
  const axis = (u, a, b) => 3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  let a = 0,
    b = 1;
  for (let i = 0; i < 55; i++) {
    const u = (a + b) / 2;
    if (axis(u, x1, x2) < t) a = u;
    else b = u;
  }
  return axis((a + b) / 2, y1, y2);
}
const cases = [
  ['linear', (t) => 120 * t],
  ['ease-in-quadratic', (t) => 120 * t * t],
  ['ease-out-quintic', (t) => 120 * (1 - (1 - t) ** 5)],
  ['smoothstep', (t) => 120 * smooth(t)],
  ['cubic-bezier', (t) => 120 * cubic(t, 0.25, 0.1, 0.25, 1)],
  ['delayed-smoothstep', (t) => 120 * smooth(clamp((t - 0.2) / 0.65))],
  ['out-and-return', (t) => 120 * Math.sin(Math.PI * t)],
  ['damped-oscillation', (t) => 120 * (1 - Math.exp(-6 * t) * Math.cos(12 * t))],
  ['four-step-clock', (t) => (120 * Math.floor(Math.min(4, t * 4))) / 4],
  [
    'held-return',
    (t) =>
      t < 0.3
        ? 0
        : t < 0.5
          ? 120 * smooth((t - 0.3) / 0.2)
          : t < 0.7
            ? 120
            : 120 * (1 - smooth((t - 0.7) / 0.3)),
  ],
  // Entire pulse falls between both the training and withheld schedules.
  ['unobserved-pulse', (t) => 120 * t + 8 * Math.max(0, 1 - Math.abs(t * 800 - 211) / 3)],
];
function samples(times, fn) {
  return times.map((ms) => ({ ms, px: fn(ms / durationMs) }));
}
function interpolate(rows, ms) {
  let i = 1;
  while (i < rows.length - 1 && rows[i].ms < ms) i++;
  const a = rows[i - 1],
    b = rows[i],
    u = (ms - a.ms) / (b.ms - a.ms);
  return a.px * (1 - u) + b.px * u;
}
function score(times, truth, predict) {
  let maxErrorPx = 0,
    sum = 0,
    worstMs = 0;
  for (const ms of times) {
    const error = Math.abs(truth(ms) - predict(ms));
    if (!Number.isFinite(error)) throw Error('Nonfinite prediction');
    sum += error * error;
    if (error > maxErrorPx) {
      maxErrorPx = error;
      worstMs = ms;
    }
  }
  return {
    sampleCount: times.length,
    maxErrorPx,
    rmsePx: Math.sqrt(sum / times.length),
    worstMs,
    withinBudget: maxErrorPx <= budgetPx,
  };
}
function analyze(train, held, denseTruth) {
  const t = performance.now();
  let report,
    plan,
    error = null;
  try {
    report = fitMotion(train, {
      holdout: held,
      maxErrorPx: budgetPx,
      schedule: { fit: train.map((r) => r.ms), holdout: held.map((r) => r.ms) },
    });
    if (report.selected) plan = playback(report);
  } catch (e) {
    error = e.message;
  }
  const elapsedMs = performance.now() - t;
  const out = {
    trainSamples: train.length,
    withheldSamples: held.length,
    selected: report?.selected ?? null,
    validation: report?.validation?.status ?? null,
    holdout: report?.holdout?.status ?? null,
    elapsedMs,
    error,
    acceptanceEligible: report?.acceptanceEligible ?? false,
  };
  if (plan) {
    out.withheld = score(
      held.map((r) => r.ms),
      (ms) => held.find((r) => r.ms === ms).px,
      (ms) => samplePlayback(plan, ms - report.startMs),
    );
    if (denseTruth)
      out.dense = score(
        denseTimes,
        (ms) => denseTruth(ms / durationMs),
        (ms) => samplePlayback(plan, ms - report.startMs),
      );
  }
  return out;
}
// Warm the JS engine with a distinct track excluded from the report.
fitMotion(
  [
    { ms: 0, px: 0 },
    { ms: 100, px: 20 },
    { ms: 200, px: 40 },
  ],
  { maxErrorPx: budgetPx },
);
const synthetic = [];
for (const [id, truth] of cases) {
  const train = samples(trainTimes, truth),
    held = samples(withheldTimes, truth);
  const fit = analyze(train, held, truth);
  const baseline = score(
    denseTimes,
    (ms) => truth(ms / durationMs),
    (ms) => interpolate(train, ms),
  );
  const endpoints = score(
    denseTimes,
    (ms) => truth(ms / durationMs),
    (ms) => train[0].px + ((train.at(-1).px - train[0].px) * ms) / durationMs,
  );
  synthetic.push({ id, fit, baselines: { piecewiseLinear: baseline, endpointsLinear: endpoints } });
}
const valid = samples(trainTimes, (t) => 120 * t);
const badInputs = [
  ['nonfinite', valid.map((r, i) => (i === 3 ? { ...r, px: NaN } : r))],
  ['time-reuse', valid.map((r, i) => (i === 3 ? { ...r, ms: 80 } : r))],
  ['subject-change', valid.map((r, i) => ({ ...r, subjectKey: i === 3 ? 'card-b' : 'card-a' }))],
  ['observation-gap', valid.map((r, i) => (i === 3 ? { ...r, gapBefore: true } : r))],
];
const invalid = badInputs.map(([id, train]) => {
  try {
    fitMotion(train);
    return { id, rejected: false };
  } catch (e) {
    return { id, rejected: true, reason: e.message };
  }
});
const fixturePath = resolve(root, 'bench/fixtures/dat-do.json');
const raw = await readFile(fixturePath);
const recorded = JSON.parse(raw);
const real = recorded.records.map((r) => ({
  id: r.id,
  action: r.action,
  identityMetadata: r.identityMetadata,
  prior: r.prior,
  current: analyze(r.train, r.holdout),
  unchangedPriorOutcome: null,
}));
for (const row of real)
  row.unchangedPriorOutcome =
    row.prior.holdout === row.current.holdout &&
    row.prior.selected === row.current.selected &&
    row.prior.validation === row.current.validation;
const totalElapsedMs = performance.now() - started;
const perfSamples = synthetic.map((r) => r.fit.elapsedMs).sort((a, b) => a - b);
const report = {
  schemaVersion: 1,
  engine,
  protocolSha256,
  diagnosticOnly: true,
  acceptanceEligible: false,
  budgetPx,
  method: {
    durationMs,
    trainTimes,
    withheldTimes,
    denseTimesMs: { from: 0, to: 800, step: 1 },
    truth:
      'Independent analytic functions; withheld values never used in parameter selection. fitMotion validates withheld samples after training. Dense samples scored afterward.',
    competitor: 'Two transparent baselines. No external library comparison is claimed.',
    repeatPolicy:
      'One measured fit per case after a separate warmup. Performance is a smoke guard and not a cross-machine speed claim.',
  },
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  synthetic,
  invalid,
  recorded: {
    site: recorded.site,
    fixtureSha256: createHash('sha256').update(raw).digest('hex'),
    sourceSha256: recorded.sourceSha256,
    limitations: recorded.recordingNote,
    results: real,
  },
  summary: {
    syntheticCases: synthetic.length,
    denseWithinBudget: synthetic.filter((r) => r.fit.dense?.withinBudget).length,
    denseMisses: synthetic.filter((r) => !r.fit.dense?.withinBudget).map((r) => r.id),
    withheldWithinBudgetButDenseMisses: synthetic
      .filter((r) => r.fit.withheld?.withinBudget && !r.fit.dense?.withinBudget)
      .map((r) => r.id),
    invalidRejected: invalid.filter((r) => r.rejected).length,
    realOutcomeCounts: Object.fromEntries(
      [...new Set(real.map((r) => r.current.holdout))].map((k) => [
        k,
        real.filter((r) => r.current.holdout === k).length,
      ]),
    ),
    realPriorAgreements: real.filter((r) => r.unchangedPriorOutcome).length,
  },
  performance: {
    totalElapsedMs,
    medianFitMs: perfSamples[Math.floor(perfSamples.length / 2)],
    slowestFitMs: perfSamples.at(-1),
    smokeLimitMs: 5000,
  },
};
const json = JSON.stringify(report, null, 2) + '\n';
if (args.includes('--stdout')) process.stdout.write(json);
else {
  const out = resolve(
    root,
    args.includes('--out') ? args[args.indexOf('--out') + 1] : 'artifacts/benchmark.json',
  );
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, json);
  console.log(
    JSON.stringify({ output: out, summary: report.summary, performance: report.performance }, null, 2),
  );
}

if (args.includes('--assert')) {
  assert.equal(
    invalid.every((r) => r.rejected),
    true,
    'Invalid measurements must be rejected',
  );
  assert.equal(real.length, 15, 'All retained tracks must be reported');
  assert.equal(
    synthetic.every((r) => r.fit.acceptanceEligible === false),
    true,
  );
  // Retain each previously successful control, even if another miss improves.
  assert.equal(synthetic.length, 11);
  for (const id of [
    'linear',
    'ease-in-quadratic',
    'smoothstep',
    'cubic-bezier',
    'delayed-smoothstep',
    'out-and-return',
    'four-step-clock',
  ]) {
    assert.equal(
      synthetic.find((r) => r.id === id)?.fit.dense?.withinBudget,
      true,
      id + ' exceeded the original 0.5px budget',
    );
  }
  assert.equal(
    synthetic.some((r) => r.fit.error),
    false,
    'Synthetic fitting raised an error',
  );
  assert.equal(invalid.length, 4);
  assert.equal(
    synthetic.every((r) => Number.isFinite(r.baselines.piecewiseLinear.maxErrorPx)),
    true,
    'Baseline errors must remain finite',
  );
  assert.equal(
    totalElapsedMs < 5000,
    true,
    'Runtime smoke limit exceeded. Investigate without increasing the threshold.',
  );
  const pulse = synthetic.find((r) => r.id === 'unobserved-pulse');
  assert.equal(pulse.fit.dense?.withinBudget, false, 'The unseen pulse must remain visible as a dense error');
}
