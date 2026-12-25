// Node CLI only. Each job owns its samples, timing evidence and options.
import { parentPort, Worker, workerData } from 'node:worker_threads';
import { analyzeTrack, fitMotion } from '@matchakit/motion-fit';
import type { Analysis, MotionFit, Sample } from '@matchakit/motion-fit';

export type BatchRecord = { exitCode: number; result?: Analysis | MotionFit; error?: string };
type Job = { input: Sample[]; motion?: boolean; options?: object };

function run(job: Job, defaultMotion: boolean): BatchRecord {
  try {
    if (!job || typeof job !== 'object' || !Object.hasOwn(job, 'input') ||
        Object.keys(job).some((key) => !['input', 'motion', 'options'].includes(key)))
      throw new TypeError('Expected a job with input, optional motion and options');
    const { input, motion = defaultMotion, options = {} } = job;
    if (typeof motion !== 'boolean' || !options || typeof options !== 'object' || Array.isArray(options))
      throw new TypeError('Expected a boolean motion and an options object');
    if (!motion && Object.keys(options).some((key) => !['axis', 'maxErrorPx'].includes(key)))
      throw new TypeError('Scalar options are axis and maxErrorPx');
    const result: Analysis | MotionFit = (motion ? fitMotion : analyzeTrack)(input, options);
    const exitCode = !result.selected ? 2 : (result as MotionFit).holdout && (result as MotionFit).holdout!.status !== 'within-budget' ? 3 : 0;
    return { exitCode, result };
  } catch (error) {
    return { exitCode: 1, error: (error as Error).message };
  }
}

if (parentPort && workerData?.type === 'curve-batch') {
  parentPort.on('message', (job) => parentPort!.postMessage(run(job, workerData.defaultMotion)));
}

export async function runBatch(jobs: Job[], count: number, defaultMotion: boolean): Promise<BatchRecord[]> {
  if (!Array.isArray(jobs) || !jobs.length) throw new TypeError('Expected a nonempty job array');
  if (count === 1 || jobs.length === 1) return jobs.map((job) => run(job, defaultMotion));
  const workers: Worker[] = [];
  const results = new Array(jobs.length);
  // One outstanding job per worker. Only the parent assigns output indices.
  let next = 0;
  function consume() {
    return new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { type: 'curve-batch', defaultMotion } });
      workers.push(worker);
      let index: number;
      function dispatch() {
        if (next === jobs.length) return resolve();
        index = next++;
        worker.postMessage(jobs[index]);
      }
      worker.on('error', reject);
      worker.on('messageerror', reject);
      worker.on('exit', () => reject(new Error('Curve worker exited before returning all results')));
      worker.on('message', (record) => {
        results[index] = record;
        dispatch();
      });
      dispatch();
    });
  }
  try {
    await Promise.all(Array.from({ length: Math.min(count, jobs.length) }, consume));
    return results;
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}
