import type { Sample } from "./types.js";

/** The part of a Playwright locator that a recording needs. */
export type MotionLocator = {
  evaluate(
    read: (node: HTMLElement | SVGElement, plan: RecordingPlan) => Recording,
    plan: RecordingPlan,
  ): Promise<Recording>;
};
export type RecordingPlan = { times: number[]; axis: "x" | "y" };
export type Recording =
  | { rows: { px: number; readbackMs: number }[]; issue?: undefined }
  | { issue: string };
export type RecordMotionOptions = {
  /** Times to read, in milliseconds from the start of the animation, its delay included. */
  expectedTimesMs: readonly number[];
  /** Page axis of the position to read. Defaults to x. */
  axis?: "x" | "y";
  /** Name of the element, so that recordings of two different elements are refused. */
  subjectKey?: string;
};

const fields = new Set<PropertyKey>(["expectedTimesMs", "axis", "subjectKey"]);

// Runs in the page, so it cannot use anything from this module.
function readHeldMotion(
  node: HTMLElement | SVGElement,
  { times, axis }: RecordingPlan,
): Recording {
  // An ancestor's animation moves the element too, across shadow roots and slots.
  const held: Animation[] = [];
  let at: Node | null = node;
  while (at) {
    if (at instanceof Element) held.push(...at.getAnimations());
    at =
      (at as Element).assignedSlot ??
      at.parentNode ??
      (at as ShadowRoot).host ??
      null;
  }
  if (!held.length)
    return {
      issue:
        "no CSS transition, CSS animation or Web Animation is active on it",
    };
  const [first] = held;
  for (const animation of held) {
    if (animation.timeline !== node.ownerDocument.timeline)
      return {
        issue: "an animation follows scrolling or another timeline, not time",
      };
    if (animation.playbackRate !== 1)
      return { issue: "an animation has a playback rate other than 1" };
    if (
      animation.startTime !== first.startTime ||
      animation.currentTime !== first.currentTime
    )
      return {
        issue: "its animations did not start together, so they share no clock",
      };
  }
  const before = held.map((animation) => ({
    animation,
    time: animation.currentTime,
    running: animation.playState === "running",
  }));
  try {
    for (const animation of held) animation.pause();
    const rows = times.map((ms) => {
      for (const animation of held) animation.currentTime = ms;
      return {
        px: node.getBoundingClientRect()[axis],
        readbackMs: Number(first.currentTime),
      };
    });
    if (rows.every((row) => row.px === rows[0].px))
      return {
        issue: "its " + axis + " position is the same at every requested time",
      };
    return { rows };
  } finally {
    for (const { animation, time, running } of before) {
      animation.currentTime = time;
      if (running) animation.play();
    }
  }
}

/**
 * Hold the animations that move an element and read its position at planned times.
 * Start the motion first, for example with a click. Throws when the motion cannot be held.
 */
export async function recordMotion(
  locator: MotionLocator,
  options: RecordMotionOptions,
): Promise<Sample[]> {
  if (!options || typeof options !== "object")
    throw new TypeError("Recording options must be an object");
  for (const key of Reflect.ownKeys(options))
    if (!fields.has(key))
      throw new TypeError("Unknown recording option " + String(key));
  const { expectedTimesMs, axis = "x", subjectKey } = options;
  if (axis !== "x" && axis !== "y") throw new TypeError("axis must be x or y");
  if (
    subjectKey !== undefined &&
    (typeof subjectKey !== "string" || !subjectKey.trim())
  )
    throw new TypeError("subjectKey must be a non-empty string");
  if (
    !Array.isArray(expectedTimesMs) ||
    expectedTimesMs.length < 3 ||
    expectedTimesMs.length > 4096
  )
    throw new RangeError("expectedTimesMs requires 3 to 4096 times");
  const times: number[] = Array.from(expectedTimesMs);
  for (let i = 0; i < times.length; i++)
    if (
      !Number.isFinite(times[i]) ||
      times[i] < 0 ||
      (i && times[i] <= times[i - 1])
    )
      throw new RangeError(
        "expectedTimesMs must be finite, nonnegative and strictly increasing",
      );
  const recording = await locator.evaluate(readHeldMotion, { times, axis });
  if (recording.issue !== undefined)
    throw new Error("Cannot record this motion: " + recording.issue);
  return recording.rows.map(({ px, readbackMs }, i) => ({
    ms: times[i],
    px,
    readbackMs,
    resolutionMs: 1,
    ...(subjectKey === undefined ? {} : { subjectKey }),
  }));
}
