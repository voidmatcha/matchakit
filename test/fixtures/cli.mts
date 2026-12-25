#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { analyzeTrack, fitMotion } from '@matchakit/motion-fit';
import type { Analysis, MotionFit } from '@matchakit/motion-fit';

const usage =
  'motion-fit [--motion [--keyframes frames.json | --source-keyframes times.json | --source-clock clock.json] [--holdout samples.json [--schedule times.json]]] [--axis x|y] [--max-error-px N] [track.json|-]\nmotion-fit [--motion] --batch N [jobs.json|-]';
async function main(args: string[]) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    return;
  }
  const batch = args[0] === '--motion' ? args.slice(1) : args;
  if (batch[0] === '--batch') {
    const [, count, file = '-'] = batch;
    if (batch.length > 3 || !/^[1-4]$/.test(count) || (file !== '-' && file.startsWith('-')))
      throw new Error(usage);
    const { runBatch } = await import('./batch.mts');
    const jobs = JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'));
    const records = await runBatch(jobs, Number(count), args[0] === '--motion');
    process.stdout.write(JSON.stringify(records) + '\n');
    process.exitCode = [1, 2, 3].find((code) => records.some((row) => row.exitCode === code)) ?? 0;
    return;
  }
  const options: Record<string, unknown> = {};
  let path: string | undefined,
    keyframePath: string | undefined,
    keyframeFlag: string | undefined,
    holdoutPath: string | undefined,
    schedulePath: string | undefined,
    motion = false;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--motion' && !motion) motion = true;
    else if (
      ['--keyframes', '--source-keyframes', '--source-clock'].includes(flag) &&
      keyframePath === undefined
    ) {
      keyframeFlag = flag;
      keyframePath = args[++i];
      if (!keyframePath || keyframePath.startsWith('-')) throw new Error(usage);
    } else if (flag === '--holdout' && holdoutPath === undefined) {
      holdoutPath = args[++i];
      if (!holdoutPath || holdoutPath.startsWith('-')) throw new Error(usage);
    } else if (flag === '--schedule' && schedulePath === undefined) {
      schedulePath = args[++i];
      if (!schedulePath || schedulePath.startsWith('-')) throw new Error(usage);
    } else if (flag === '--axis' && !('axis' in options)) {
      const axis = args[++i];
      if (!['x', 'y'].includes(axis)) throw new Error(usage);
      options.axis = axis;
    } else if (flag === '--max-error-px' && !('maxErrorPx' in options)) {
      const value = args[++i];
      if (!value?.trim() || !Number.isFinite(Number(value)) || Number(value) < 0) throw new Error(usage);
      options.maxErrorPx = Number(value);
    } else if (path === undefined && (flag === '-' || !flag.startsWith('-'))) path = flag;
    else throw new Error(usage);
  }
  if (keyframePath !== undefined) {
    if (!motion) throw new Error(keyframeFlag + ' requires --motion');
    const key =
      keyframeFlag === '--source-clock'
        ? 'sourceClock'
        : keyframeFlag === '--source-keyframes'
          ? 'sourceKeyframeTimesMs'
          : 'keyframeTimesMs';
    options[key] = JSON.parse(readFileSync(keyframePath, 'utf8'));
  }
  if (schedulePath !== undefined) {
    if (!holdoutPath) throw new Error('--schedule requires --holdout');
    options.schedule = JSON.parse(readFileSync(schedulePath, 'utf8'));
  }
  if (holdoutPath !== undefined) {
    if (!motion) throw new Error('--holdout requires --motion');
    options.holdout = JSON.parse(readFileSync(holdoutPath, 'utf8'));
  }
  const data = readFileSync(path && path !== '-' ? path : 0, 'utf8');
  const result: Analysis | MotionFit = (motion ? fitMotion : analyzeTrack)(JSON.parse(data), options);
  process.stdout.write(JSON.stringify(result) + '\n');
  if (!result.selected) process.exitCode = 2;
  else if ((result as MotionFit).holdout && (result as MotionFit).holdout!.status !== 'within-budget') process.exitCode = 3;
}
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
