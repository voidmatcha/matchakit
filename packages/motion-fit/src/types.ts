import type { observeInputFrames } from './live.js';

export type Points = [number, number, number, number];
export type Sample = {
  ms: number;
  px: number;
  /** If provided, use the same nonempty key for every fit and holdout sample. */
  subjectKey?: string;
  reason?: string | null;
  gapBefore?: boolean;
  readbackMs?: number;
  resolutionMs?: number | null;
};
export type Insufficient = { status: 'insufficient'; reason: string };
export type ErrorSummary = { css: string; rmsePx: number; maxErrorPx: number };
export type CubicFit =
  | Insufficient
  | (ErrorSummary & {
      status: 'approximation' | 'ambiguous';
      points: Points;
      durationMs: number;
      roundingSensitivityPx: number | null;
      reasons: string[];
    });
export type LinearFit =
  | Insufficient
  | (ErrorSummary & {
      status: 'approximation';
      stops: Array<[time: number, value: number]>;
    });
export type StepsFit =
  Insufficient | (ErrorSummary & { status: 'approximation'; count: number; clock?: 'seconds' });
export type WindowFit =
  | Insufficient
  | (ErrorSummary & {
      status: 'ambiguous';
      reasons: string[];
      active: { css: string; points: Points; durationMs: number };
      subframe: boolean;
      startMs: number;
      endMs: number;
      delayMs: number;
      endDelayMs: number;
      stops: Array<[time: number, value: number]>;
    });
export type SourceSpring = {
  model: 'underdamped-zero-velocity-step';
  diagnosticOnly: true;
  acceptanceEligible: false;
  omegaNPerSecond: number;
  dampedFrequencyPerSecond: number;
  decayPerSecond: number;
  stiffnessPerUnitMass: number;
  dampingPerUnitMass: number;
  dampingRatio: number;
  initialPx: number;
  equilibriumPx: number;
  displacementPx: number;
  rmsePx: number;
  maxResidualPx: number;
  durationMs: number;
  pixelStepPx: number;
  sampleCount: number;
  parameterUnits: Record<string, string>;
};
export type Track = { samples: Sample[]; pixelStep: number; sourceSpring?: SourceSpring };
export type Analysis = {
  diagnosticOnly: true;
  acceptanceEligible: false;
  startMs: number;
  durationMs: number;
  fromPx: number;
  toPx: number;
  sampleCount: number;
  maxErrorPx: number;
  pixelStep: number;
  selected: 'cubic' | 'linear' | 'steps' | 'windowed' | null;
  selectionReason:
    | 'observed-step-plateaus'
    | 'estimated-active-window'
    | 'straight-line-within-resolution'
    | 'cubic-within-sample-limit'
    | 'no-eligible-curve'
    | 'insufficient-cubic-evidence'
    | 'cubic-residual';
  cubic: CubicFit;
  linear: LinearFit;
  steps: StepsFit;
  windowed: WindowFit;
  sourceSpring?: SourceSpring;
};

export type SpringFit =
  | Insufficient
  | (ErrorSummary & {
      status: 'approximation';
      model: 'underdamped-zero-velocity-step';
      diagnosticOnly: true;
      acceptanceEligible: false;
      durationMs: number;
      stops: Array<[time: number, value: number]>;
      modelRmsePx: number;
      modelMaxErrorPx: number;
      equilibriumPx: number;
      dampingRatio: number;
      omegaNPerSecond: number;
      dampedFrequencyPerSecond: number;
      decayPerSecond: number;
      stiffnessPerUnitMass: number;
      dampingPerUnitMass: number;
    });
export type Split =
  | Insufficient
  | {
      status: 'segmented';
      ranges: Array<{ startIndex: number; endIndex: number }>;
      reasons: string[];
    };
export type Part = Pick<Analysis, 'startMs' | 'durationMs' | 'fromPx' | 'toPx'> &
  (
    | { selected: 'hold'; hold: { css: 'linear' } }
    | { selected: 'cubic'; cubic: Exclude<CubicFit, Insufficient> }
    | { selected: 'linear'; linear: Exclude<LinearFit, Insufficient> }
    | {
        selected: 'steps';
        steps: Exclude<StepsFit, Insufficient> & { sourceCutsMs?: number[]; sourceLevelsPx?: number[] };
      }
    | { selected: 'windowed'; windowed: Exclude<WindowFit, Insufficient> }
  );
export type SourceEstimate = Sample & {
  beforeMs: number;
  afterMs: number;
  fromLeftPx: number;
  fromRightPx: number;
};
export type SourceClock = {
  delayMs: number;
  durationMs: number;
  offsets: readonly number[];
  progress: readonly number[];
  activation?: { beforeMs: number; afterMs: number; progress: number };
  completion?: { beforeMs: number; afterMs: number; progress: number };
};
export type ProgressCut = {
  ms: number;
  side: 'before' | 'after' | 'activation';
  estimatedMs: number;
  estimatedJoinMs?: number;
  estimatedJoinPx?: number;
};
export type SourceTiming = {
  progressCuts?: ProgressCut[];
  missingTimesMs: number[];
  estimates: SourceEstimate[];
  gridTimesMs: number[];
  unresolvedTimesMs: number[];
};
export type ValidationFold = {
  phase: number;
  model: string;
  sampleCount: number;
  rmsePx: number;
  maxErrorPx: number;
  timing?: SourceTiming;
};
export type Validation =
  | { status: 'unchecked'; reasons: string[] }
  | {
      status: 'insufficient';
      reasons: string[];
      partial?: {
        missing: Array<{ phase: number; sampleCount: number; segmentReason: string }>;
        completed: ValidationFold[];
        scoredCount: number;
        unscoredCount: number;
        overBudget: number;
      };
    }
  | {
      status: 'stable' | 'unstable';
      reasons: string[];
      prediction: {
        status: 'within-budget' | 'over-budget';
        overBudget: number;
        insideBracket: number;
        overBudgetInsideBracket: number;
        widestBracketMs: number;
      };
      sampleCount: number;
      rmsePx: number;
      maxErrorPx: number;
      worstMs: number;
      worst: { previousMs: number; nextMs: number; observedPx: number; predictedPx: number; phase: number };
      nonEndpoint: Pick<Comparison, 'sampleCount' | 'rmsePx' | 'maxErrorPx' | 'worstMs'> | null;
      folds: ValidationFold[];
    };
export type Holdout = {
  scheduleChecked: boolean;
  gaps?: {
    maxGapMs: number;
    widestMs: number;
    widestIntervalMs: [number, number];
    overLimit: number;
  };
  coveredIntervals: number;
  intervalCount: number;
  firstUncoveredMs: [number, number] | null;
} & (
  | { status: 'no-fit'; comparison: null }
  | { status: 'within-budget' | 'partial'; comparison: Comparison }
  | {
      status: 'over-budget';
      comparison: Comparison;
      misses: { total: number; insideJumpBrackets: number; outsideJumpBrackets: number };
    }
);
export type MotionFit = Omit<Analysis, 'selected' | 'selectionReason'> & {
  selected: Analysis['selected'] | 'spring' | 'segments';
  selectionReason:
    | Analysis['selectionReason']
    | 'observed-damped-oscillation'
    | 'observed-motion-boundaries'
    | 'estimated-keyframes';
  validation: Validation;
  acquisition?: Acquisition;
  stepClockAmbiguity?: Array<{ index: number; earliestMs: number; latestMs: number; spreadPx: number }>;
  sourceCompletionMs?: number;
  sourceTiming?: SourceTiming & {
    validation: Validation;
    clock?: SourceClock;
    stepClockAmbiguity?: Array<{
      partIndex: number;
      index: number;
      earliestMs: number;
      latestMs: number;
      spreadPx: number;
    }>;
  };
  holdout?: Holdout;
  spring: SpringFit;
  segments: Insufficient | SegmentedMotion;
};
/** `MotionFit.segments` once its status is `segmented`. */
export type SegmentedMotion = Exclude<Split, Insufficient> & {
  parts: Part[];
  rmsePx: number;
  maxErrorPx: number;
  jumpBrackets?: Array<{ before: Sample; after: Sample; estimatedMs: number }>;
  entryBracket?: { before: Sample; after: Sample; estimatedMs: number; reducedMs: number };
  departureBracket?: { before: Sample; after: Sample; estimatedMs: number; reducedMs: number };
  departureBrackets?: Array<{ before: Sample; after: Sample; estimatedMs: number; reducedMs: number }>;
  entryBrackets?: Array<{ before: Sample; after: Sample; estimatedMs: number; reducedMs: number }>;
  progressCuts?: ProgressCut[];
  estimates?: SourceEstimate[];
  gridTimesMs?: number[];
};
export type Playback = {
  readonly durationMs: number;
  readonly parts: ReadonlyArray<{
    readonly offsetMs: number;
    readonly fromPx: number;
    /** Interpolation target. For a padded return the easing ends at zero. */
    readonly toPx: number;
    /** At the next offset, use the next part's explicit starting position. */
    readonly jumpToPx?: number;
    readonly css: string;
    readonly motion: {
      readonly type: 'tween';
      readonly duration: number;
      readonly ease: (progress: number) => number;
    };
    readonly gsap: { readonly duration: number; readonly ease: (progress: number) => number };
  }>;
};
export type Comparison = {
  acquisition?: { reference: Acquisition | null; candidate: Acquisition | null; skewMs: number[] };
  diagnosticOnly: true;
  acceptanceEligible: false;
  sampleCount: number;
  rmsePx: number;
  maxErrorPx: number;
  worstMs: number;
  atWorst: { referencePx: number; candidatePx: number };
  startErrorPx: number;
  endErrorPx: number;
};
export type Acquisition = {
  nearHoldoutMs?: Array<[number, number]>;
  excessPairsMs?: Array<[number, number]>;
  nativeGaps?: Holdout['gaps'];
  status: 'separated' | 'unknown' | 'conflict';
  readings: Array<{ ms: number; readbackMs: number; resolutionMs: number | null; driftMs: number }>;
  missingMs: number[];
  missingReadbackResolutions?: Array<{ ms: number; resolutionMs: number }>;
  mismatchedMs: number[];
  collisions: Array<[number, number]>;
  reversed: Array<[number, number]>;
  unresolved: Array<[number, number]>;
};
export type SeekReading = Sample;
export type SeekableOptions = {
  refineJumpTimes?: boolean;
  refineRamps?: boolean;
  maxGapMs?: number;
  expectedTimesMs: readonly number[];
  keyframeTimesMs?: readonly number[];
  sourceKeyframeTimesMs?: readonly number[];
  sourceClock?: SourceClock;
  maxSamples: number;
  maxErrorPx?: number;
  measure: (ms: number) => SeekReading | Promise<SeekReading>;
};
export type ObservedHold = Extract<Part, { selected: 'hold' }> & {
  status: 'constant-samples';
  diagnosticOnly: true;
  acceptanceEligible: false;
};
export type SeekableResult = {
  acquisition: Acquisition;
  diagnosticOnly: true;
  acceptanceEligible: false;
  status: Holdout['status'];
  fit: MotionFit & { holdout: Holdout };
  training: Sample[];
  holdout: Sample[];
  schedule: { fit: number[]; holdout: number[]; maxGapMs?: number; fineTimesMs?: number[] };
  requestsMs: number[];
  seedTimesMs: number[];
  keyframeTimesMs: number[];
  reserved: { timesMs: number[]; comparison: Comparison | null };
  sourceKeyframeTimesMs: number[];
  plateauProbes: SeekableResult['joinProbes'];
  edgeProbes: SeekableResult['joinProbes'];
  joinProbes: Array<
    { ms: number; side: 'before' | 'after' } & (
      { status: 'measured'; reading: Sample } | { status: 'budget' | 'resolution' }
    )
  >;
  stationary: ObservedHold | { status: 'variation-observed'; firstChange: Sample } | null;
  holdBoundaryProbes?: Array<{
    ms: number;
    edge: 'start' | 'end';
    method: 'window' | 'power';
    status: 'measured' | 'budget' | 'resolution';
  }>;
  uncheckedStepSidesMs?: number[];
  jumpRefinement?: { trainingTimesMs: number[]; holdoutTimesMs: number[] };
  supportTimesMs?: number[];
  fineTimesMs?: number[];
  refinements: number;
  unresolvedIntervalsMs: Array<[number, number]>;
};
export type PlaybackCoverage = {
  count: number;
  maxErrorPx: number | null;
  worstIndex: number | null;
  missing: number[];
  outside: number[];
};
export type MotionLimits = {
  maxErrorPx: number;
  maxRmsePx?: number;
  axis?: 'x' | 'y';
  minSamples?: number;
  maxGapMs?: number;
  expectedTimesMs?: readonly number[];
};

export type PairedSample = { ms: number; referencePx: number; candidatePx: number };
export type KeyframeTiming = {
  timing: {
    delay?: unknown;
    duration?: unknown;
    iterations?: unknown;
    iterationStart?: unknown;
    direction?: unknown;
    easing?: unknown;
  };
  keyframes: readonly { computedOffset: number | null }[];
};
export type PairedReading = PairedSample & {
  referenceReadbackMs?: number;
  candidateReadbackMs?: number;
  resolutionMs?: number | null;
};
export type ProbeOptions = {
  expectedTimesMs: readonly number[];
  keyframeTimesMs?: readonly number[];
  maxSamples: number;
  maxErrorPx: number;
  maxErrorRatePxPerMs?: number;
  measure: (ms: number) => PairedReading | Promise<PairedReading>;
};
export type ProbeResult = {
  acquisition: { reference: Acquisition; candidate: Acquisition; skewMs: number[] };
  diagnosticOnly: true;
  acceptanceEligible: false;
  status: 'over-budget' | 'no-miss-observed';
  maxErrorPx: number;
  maxSamples: number;
  stopReason: 'sample-limit' | 'resolution-limit' | 'conditional-bound' | 'unverified-clock';
  bound:
    | null
    | { status: 'contradicted'; maxErrorRatePxPerMs: number; intervalMs: [number, number] }
    | {
        status: 'conditional';
        maxErrorRatePxPerMs: number;
        unresolvedIntervals: number;
        worstIntervalMs: [number, number];
      };
  comparison: Comparison;
  seedTimesMs: number[];
  keyframeProbesMs: number[];
  unmeasuredKeyframesMs: number[];
  requestsMs: number[];
  samples: PairedSample[];
};

export type FitExplanation = {
  diagnosticOnly: true;
  acceptanceEligible: false;
  status: 'no-fit' | 'contradicted' | 'unverified' | 'supported-observations';
  reasons: string[];
  limitations: ['between-sample-motion-unverified', 'clone-fidelity-unverified'];
};

export type MotionReadPlan = {
  readonly diagnosticOnly: true;
  readonly acceptanceEligible: false;
  readonly strategy: 'source-keyframes' | 'midpoints';
  readonly status: 'requested' | 'not-requested' | 'blocked';
  readonly reason: string;
  readonly needed: number;
  readonly maxExtraSamples: number;
  readonly additionalTimesMs: readonly number[];
  readonly fitTimesMs: readonly number[];
};

export type FrameDecay = {
  readonly diagnosticOnly: true;
  readonly acceptanceEligible: false;
} & (
  | { readonly status: 'refused'; readonly reason: string }
  | {
      readonly status: 'candidate';
      readonly method: 'frame-decay';
      readonly retention: number;
      readonly targetPx: number;
      readonly sampleFrame: (frame: number) => number | null;
      readonly cvErrorPx: number;
      readonly maxErrorPx: number;
      readonly subjectKnown: boolean;
      readonly limitations: readonly string[];
    }
);
export type FrameObservation = {
  frame: number;
  rafMs: number;
  ms: number;
  endMs: number;
  px: Record<string, number>;
};
export type PointerInput = 'pointermove' | 'pointerdown' | 'pointerup';
// A rejected capture can expose an incomplete prefix at error.partial.
export type InterruptedInput = {
  status: 'incomplete';
  diagnosticOnly: true;
  acceptanceEligible: false;
  expectedFrames: number;
  previousRafMs: number | null;
  eventMs: number | null;
  inputMs: number | null;
  action: Awaited<ReturnType<typeof observeInputFrames>>['action'] | null;
  input: Awaited<ReturnType<typeof observeInputFrames>>['input'] | null;
  frames: FrameObservation[];
  lostKeys?: { key: string; frame: number }[];
};

/** Initial state at input dispatch. targetPx is the destination before this gesture. */
export type WheelState = {
  startPx: number;
  targetPx: number;
  limitPx: number;
  deltaY: number;
  previousMs: number;
};
export type WheelRule = { wheelMultiplier: number; roundTarget: boolean } & (
  | { lerp: number; durationMs?: never; samples?: never }
  | { durationMs: number; samples: readonly number[]; lerp?: never }
);
export type ScrollBox = readonly [x: number, y: number, width: number, height: number];
export type ScrollLayerRow = { readonly scrollPx: number; readonly box: ScrollBox };
export type ScrollLayerCurve = {
  readonly lag: 0 | 1;
  readonly basis: 0 | 1;
  readonly rangePx: readonly [number, number];
  readonly validation: {
    readonly maxErrorPx: number;
    readonly observed: number;
    readonly planned: number;
  } | null;
  readonly knots: readonly (ScrollLayerRow & { readonly spreadPx: number })[];
};
export type ScrollLayerValidation = {
  readonly status: 'pass' | 'fail' | 'insufficient';
  readonly planned: number;
  readonly observed: number;
  readonly unsupported: number;
  readonly passing: number;
  readonly failed: number;
  readonly maxErrorPx: number | null;
  readonly relativeMaxErrorPx: number | null;
};
export type ScrollLayer = {
  readonly schemaVersion: 1;
  readonly diagnosticOnly: true;
  readonly acceptanceEligible: false;
  readonly validation?: ScrollLayerValidation & {
    readonly tolerancePx: 0.5;
    readonly maxLayoutErrorPx: number | null;
    readonly directions: Readonly<
      Record<
        'down' | 'up',
        ScrollLayerValidation & {
          readonly layoutErrorPx: number | null;
        }
      >
    >;
  };
} & (
  | { readonly kind: 'document' | 'fixed'; readonly origin: ScrollLayerRow }
  | {
      readonly kind: 'curves';
      readonly reversible?: {
        readonly observed: number;
        readonly maxErrorPx: number;
        readonly directionalMaxErrorPx: number;
      };
      readonly directions: Readonly<Record<'down' | 'up', ScrollLayerCurve>>;
    }
);
export type ScrollLegModel = {
  readonly schemaVersion: 1;
  readonly diagnosticOnly: true;
  readonly acceptanceEligible: false;
  readonly kind: 'leg';
  readonly direction: 'down' | 'up';
  readonly curve: ScrollLayerCurve;
};

export type ScrollEase =
  | 'linear'
  | 'expo.out'
  | `power${1 | 2 | 3 | 4}.${'in' | 'out' | 'inOut'}`
  | readonly [number, number, number, number];

export type TimedScrollRow = { readonly ms: number; readonly scrollPx: number };
export type ScrollInertiaTrial = Readonly<
  Record<'down' | 'up', readonly (TimedScrollRow & ScrollLayerRow)[]>
> & {
  readonly returnHistory?: readonly TimedScrollRow[];
};
export type ScrollDistanceFold = {
  readonly distancePx: number;
  readonly trainingDistancesPx: readonly number[];
  readonly supportPx: readonly [number, number];
  readonly usedForModelSelection: boolean;
  readonly trajectories: readonly {
    readonly trialIndex: number;
    readonly direction: 'down' | 'up';
    readonly planned: number;
    readonly observed: number;
    readonly passing: number;
    readonly unmeasured: number;
    readonly outsideSupport: number;
    readonly maxErrorPx: number | null;
    readonly peakMiss: Readonly<{ frame: number; ms: number; statePx: number; errorPx: number }> | null;
    readonly unsupportedRanges: readonly Readonly<{
      startFrame: number;
      endFrame: number;
      startMs: number;
      endMs: number;
      minStatePx: number;
      maxStatePx: number;
      maxSupportGapPx: number;
    }>[];
  }[];
};
export type ScrollInertiaModel = {
  readonly schemaVersion: 1;
  readonly kind: 'scroll-inertia';
  readonly diagnosticOnly: true;
  readonly acceptanceEligible: false;
  readonly alpha: number;
  readonly cadenceMs: number;
  readonly lag: number;
  readonly knots: readonly number[];
  readonly boxes: readonly ScrollBox[];
  readonly supportPx: readonly [number, number];
  readonly validation: {
    readonly status: 'sufficient' | 'insufficient';
    readonly maxErrorPx: number | null;
    readonly observed: number;
    readonly planned: number;
    readonly passing: number;
    readonly distanceGroups: number;
    readonly method: 'leave-one-distance-out';
    readonly independent: false;
    readonly folds: readonly ScrollDistanceFold[];
  };
  readonly calibration: {
    readonly trials: number;
    readonly distanceGroups: number;
    readonly withHistory: boolean;
  };
};

export type ScrollTrialPlan = {
  roles: readonly string[];
  timesMs: readonly number[];
  deltaY: number;
  clientX: number;
  clientY: number;
  inputMs?: number;
};
export type ScrollCapture = {
  trace: Awaited<ReturnType<typeof observeInputFrames>>;
  subjects: readonly {
    role: string;
    selector: string;
    identity: { tag: string } | null;
    count?: number;
    visible?: boolean;
    reason?: string;
    issues?: readonly string[];
    changedFields?: readonly string[];
    expectedIdentity?: { tag: string };
    lostFrame?: number;
    observedIdentity?: { tag: string };
  }[];
};
export type ScrollProjection = {
  kind: 'projection';
  timesMs: readonly number[];
  offsetsPx: readonly (number | null)[];
  boxes: Readonly<Record<string, readonly (ScrollBox | null)[]>>;
};
export type ScrollMetric = {
  status: 'pass' | 'fail' | 'unmeasured';
  maxErrorPx: number | null;
  failedFrames: number[];
  missingFrames: number[];
};
export type ScrollCounts = { passed: number; failed: number; unmeasured: number };
export type ScrollGroup = 'static' | 'scroll-only' | 'additional' | 'unknown';
export type ScrollLayerReport = {
  diagnosticOnly: true;
  acceptanceEligible: false;
  kind: 'capture' | 'projection';
  status: ScrollMetric['status'];
  tolerancePx: 0.5;
  frames: number;
  visual: 'unmeasured';
  timing: { status: 'aligned' | 'unmeasured'; reference: string | null; candidate: string | null };
  coverage: { planned: number; measured: number; unmeasured: number };
  scroll: ScrollMetric & { exercised: boolean };
  absolute: ScrollCounts;
  groups: Record<ScrollGroup, ScrollCounts>;
  joint: ScrollCounts;
  jointGroups: Record<ScrollGroup, ScrollCounts>;
  rows: {
    role: string;
    group: ScrollGroup;
    status: ScrollMetric['status'];
    reason: string | null;
    jointStatus: ScrollMetric['status'];
    layoutErrorPx: number | null;
    absolute: ScrollMetric;
    postInput: ScrollMetric;
    relative: ScrollMetric;
    residual: ScrollMetric;
    referenceOnsetMs: number | null;
    candidateOnsetMs: number | null;
    referenceResidualOnsetMs: number | null;
    candidateResidualOnsetMs: number | null;
  }[];
};
export type ScrollRepeatReport = {
  diagnosticOnly: true;
  acceptanceEligible: false;
  kind: 'repeats';
  visual: 'unmeasured';
  status: ScrollMetric['status'];
  tolerancePx: 0.5;
  visits: number;
  pairCount: number;
  sameClock: boolean;
  sameScroll: boolean;
  joint: ScrollCounts;
  rows: {
    role: string;
    status: ScrollMetric['status'];
    measuredPairs: number;
    failedPairs: number;
    minimumWorstErrorPx: number | null;
    incompatibleFrames: number[] | null;
  }[];
};

export type ScrollPhaseCapture = ScrollCapture & {
  paired: boolean;
  hold: number;
  problem?: string | null;
  wall: readonly { frame: number; hold: number }[];
  marks: readonly { tick: number; ms: number; serial: number }[];
  follow: readonly (Omit<FrameObservation, 'rafMs'> & { serial: number })[];
  events: readonly { kind: 'scroll'; trusted: boolean; ms: number; tick: number; serial: number }[];
};
export type ScrollPhaseStatus = 'changed' | 'stable' | 'unmeasured';
