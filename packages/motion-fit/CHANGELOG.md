# Changelog

## 0.0.4

### Patch Changes

- Export the `SegmentedMotion` type, so that `fit.segments` can be typed after its status is checked.
- Describe the package on npm by the problem it solves.

## 0.0.3

### Patch Changes

- Add `recordMotion` in `@matchakit/motion-fit/playwright`. It holds the CSS transitions, CSS animations and Web Animations that move a located element, reads its position at planned times and refuses motion that it cannot hold on one clock.

## 0.0.2

- Write the library in TypeScript and generate its type declarations from the source. Every documented function and its results stay the same.
- Ship the browser and bundler files from `dist/module` instead of `src`.
- Remove `fitSmoothMotion`, `refineMotion` and `translateKeyframes`. The Node build of 0.0.1 still contained these undocumented functions by mistake. The browser build did not.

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
