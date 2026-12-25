# Accuracy and runtime benchmark

Run from the repository root after installing development dependencies and building the packages.

```sh
npm run build
node bench/run.mjs --assert
node bench/run.mjs --stdout > artifacts/benchmark-full.json
```

The benchmark imports the built package through `@matchakit/motion-fit`. It writes `artifacts/benchmark.json` by default. `--out path.json` selects another local output. `--stdout` writes the full report without creating a result file. No browser, network, account, site assets or credentials are needed.

## What is measured

Eleven synthetic tracks use analytic ground truth defined in this folder. Each track lasts 800 ms and spans up to 120 CSS pixels. The fit receives 21 training observations at 40 ms intervals. Twenty independent observations at 20 ms offsets are supplied as holdout validation. A further 801 one-millisecond observations are scored after the fit. The pixel budget stays fixed at 0.5 px for every case.

The cubic-bezier ground truth uses an independent polynomial evaluator and 55-step bisection. Other cases cover polynomial easing, a delayed reveal, a return, a damped oscillation, steps and a held return. The benchmark compares predictions with transparent piecewise interpolation and endpoint-only interpolation baselines. These baselines establish the cost of interpolation without making a claim about an external competitor. No third-party motion-fitting implementation is included or measured.

The `unobserved-pulse` control contains an 8 px pulse between both the training and holdout schedules. Its dense result must fail even if the supplied holdout passes. This demonstrates that validation at measured timestamps does not prove motion between observations. Nonfinite positions, repeated timestamps, subject changes and observation gaps are separate invalid-input controls. All outcomes, errors and refusals remain in the report.

One separate warmup precedes the timed fits. The report records the protocol and built runtime SHA-256, the fixture digest, environment, per-case fit time, median and slowest synthetic fit time, and total elapsed time. The fixed five-second smoke guard detects severe regressions. These timings do not establish cross-machine performance or a speed advantage. Compare runs on the same machine with the same Node version and system load.

## Retained real observations

`fixtures/dat-do.json` contains all 15 numeric title-position tracks from the Dat Do portfolio website measurements retained by ui-clone-skills. The fixture includes the original raw-report SHA-256, the SHA-256 of each train and holdout file, action labels, identity-change counts and historical outcomes. No page implementation, assets or executable site code is copied.

The inputs preserve the original split of alternating observation indices. Historical outcomes were 8 over-budget and 7 no-fit. They were installation-parity diagnostics and provide no accuracy ground truth. Their input records have no subjectKey and can include title or selection changes. The current outcomes are reported beside the historical outcomes, with no requirement to reproduce failures forever. An eventual changed result requires inspecting the original observations before calling it an improvement.

## Interpreting the report

`denseWithinBudget` counts synthetic models whose independent dense predictions remain within 0.5 px. No-fit, exceptions and unavailable predictions count as misses. `withheldWithinBudgetButDenseMisses` exposes models that passed the recorded validation observations and still missed unobserved motion. It should never be removed from the report to improve the headline number.

`--assert` checks diagnostic-only flags, invalid-input rejection, all seven previously passing dense controls, finite baseline errors, retention of all 15 real tracks, the hidden-pulse negative control and the runtime smoke limit. It deliberately permits and reports accuracy misses. A successful exit certifies the benchmark's checks, not universal fitting accuracy, website cloning accuracy or production readiness.

## Packed evaluation

After `npm run pack:verify`, run `npm run benchmark:packed`. The runner checks the digest of [the fixed plan](independent/plan.json), installs the local motion archive into an isolated project and uses its public CommonJS export. It reports each fit in `artifacts/independent.json` with the archive and plan hashes.

The 24 analytic functions use a 137 px scale and a new 960 ms clock, sampled every 48 ms. A second stratum adds 0.15 px sinusoidal noise to training observations. Each result is scored against 961 clean positions at the same 0.5 px threshold. Missing predictions stay in the denominator. This is an additional authored evaluation with deterministic noise. Reusing the plan for regression testing makes future runs familiar controls.
