import { inspectCaptureTiming } from '@matchakit/capture-ready';
globalThis.measurement = inspectCaptureTiming({
  requestedMs: 1,
  beforeMs: 2,
  afterMs: 4,
  earlyMs: 0,
  lateMs: 3,
}).status;
