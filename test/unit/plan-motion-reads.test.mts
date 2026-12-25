import test from "node:test";
import assert from "node:assert/strict";
import * as api from "#motion-fit/index.js";
import type { MotionFit, Validation, ValidationFold } from '#motion-fit/index.js';

type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;

const positions = (fn = (t: number) => 100 * t) =>
  Array.from({ length: 21 }, (_, i) => ({
    ms: i * 40,
    px: fn(i / 20),
    readbackMs: i * 40,
    subjectKey: "panel",
    resolutionMs: 1,
  }));
test("hidden motion on an apparently linear track requires fresh reads, never held-out points", () => {
  const before = positions();
  const options = {
    seekable: true,
    sourceKeyframeTimesMs: [0, 201, 206, 211, 800],
  };
  const plan = api.planMotionReads(before, options);
  assert.deepEqual(plan.additionalTimesMs, [201, 206, 211]);
  assert.equal(plan.fitTimesMs.length, 24);
  assert.ok(plan.diagnosticOnly && !plan.acceptanceEligible);
  assert.equal(
    api.planMotionReads(before, { ...options, reservedTimesMs: [201] }).status,
    "blocked",
  );
  assert.equal(
    api.planMotionReads(before, { ...options, maxExtraSamples: 2 }).status,
    "blocked",
  );
  const fit = api.fitMotion(before, {
    sourceKeyframeTimesMs: options.sourceKeyframeTimesMs,
  });
  assert.ok(api.explainFit(fit).reasons.includes("source-timing-unresolved"));
});
test("blocked plans demand identity and a clock and never give a partial set", () => {
  const track = positions(),
    opts = { seekable: true, sourceKeyframeTimesMs: [200.2, 206, 211] };
  for (const rows of [
    track,
    track.map(({ readbackMs, ...row }) => row),
    track.map(({ subjectKey, ...row }) => row),
  ]) {
    const plan = api.planMotionReads(rows, opts);
    assert.equal(plan.status, "blocked");
    assert.deepEqual(plan.additionalTimesMs, []);
  }
  assert.throws(() =>
    api.planMotionReads(track, { ...opts, reservedTimesMs: [0] }),
  );
  assert.throws(() => api.planMotionReads(track, { ...opts, holdout: track } as never));
});

test("source timing support requires complete numeric evidence after serialization", () => {
  const rows = Array.from({ length: 41 }, (_, i) => ({
    ms: i * 25,
    px: i * 3,
    readbackMs: i * 25,
    resolutionMs: 1,
    subjectKey: "card",
  }));
  const training = rows.filter((_, i) => i % 2 === 0);
  const holdout = rows.filter((_, i) => i % 2);
  const original = api.fitMotion(training, {
    holdout,
    schedule: {
      fit: training.map((r) => r.ms),
      holdout: holdout.map((r) => r.ms),
    },
    sourceKeyframeTimesMs: [0, 1000],
  });
  const copy = (): MotionFit => JSON.parse(JSON.stringify(original));
  assert.equal(api.explainFit(copy()).status, "supported-observations");
  for (const update of [
    (v: Scored) => (v.maxErrorPx = 999),
    (v: Scored) => (v.folds[0].rmsePx = 999),
    (v: Scored) => (v.prediction.overBudget = 1),
    (v: Scored) => (v.prediction.status = "over-budget"),
  ]) {
    const report = copy();
    update(report.sourceTiming!.validation as Scored);
    const result = api.explainFit(report);
    assert.equal(result.status, "contradicted");
    assert.ok(result.reasons.some((r) => r.startsWith("source-")));
    assert.equal(result.acceptanceEligible, false);
  }
  for (const update of [
    (v: Scored) => delete (v.folds[1] as Partial<ValidationFold>).sampleCount,
    (v: Scored) => (v.folds[2].phase = 0),
    (v: Scored) => delete (v.prediction as Partial<Scored['prediction']>).overBudget,
    (v: Scored) => ((v as { partial?: unknown }).partial = { missing: [2] }),
    (v: Scored) => v.reasons.push("unresolved-step-time"),
  ]) {
    const report = copy();
    update(report.sourceTiming!.validation as Scored);
    assert.equal(api.explainFit(report).status, "unverified");
  }
});
