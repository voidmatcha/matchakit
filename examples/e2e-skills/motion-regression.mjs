import { assertMotion } from '@matchakit/motion-fit/assert';

// Inputs must use the same declared clock, subject and sample times.
// Obtain each track independently. Do not select the best matching frames.
export function assertRecordedMotion(reference, candidate, options) {
  return assertMotion(reference, candidate, options);
}
