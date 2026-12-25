# Changelog

## 0.0.1

First release.

### Compare and assert

- Compare two recordings at declared times, or fail a test with `assertMotion`. A point missing from both recordings is an error.
- Compare live recordings whose frame times differ with `/timing`, against two visits to the reference. Interpolated differences stay separate from observed ones, and `planTimingReads` proposes times for a second look.

### Fit a curve

- Fit easing, springs and segments to one moving subject, and test the fit on reads kept aside. `explainFit` names missing, ambiguous and conflicting evidence.
- Follow bounded, segmented returns with `allowReversals`.
- Choose further read times for seekable motion with `/probe`.

### Scroll and input (experimental)

- Replay wheel controllers from recorded input, and calibrate scroll-linked rectangles in both directions.
- Diagnose scroll layers, repeatability, phases and inertia. Unsupported states stay missing instead of being guessed.

### Packaging

- ES modules, CommonJS and types from one runtime, with separate subpaths and size limits for each export.

Results are diagnostics. None of them certifies that two pages are equal.
