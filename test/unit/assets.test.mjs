import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCapture } from '../../packages/capture-ready/dist/module/index.js';

test('CSS image uncertainty survives a page adapter without granting acceptance', async () => {
  let calls = 0;
  const result = await inspectCapture(
    {
      evaluate: async () => {
        calls++;
        return {
          sampledAtMs: 1,
          status: 'inconclusive',
          reasons: ['css-image-unverified'],
          metrics: {
            nodes: 1,
            activeAnimations: 0,
            infiniteAnimations: 0,
            pendingImages: 0,
            failedImages: 0,
          },
          acceptanceEligible: true,
        };
      },
    },
    { selector: '#hero' },
  );
  assert.equal(calls, 1);
  assert.equal(result.status, 'inconclusive');
  assert.deepEqual(result.reasons, ['css-image-unverified']);
  assert.equal(result.acceptanceEligible, false);
});

test('a contradictory clear CSS image observation is refused', async () => {
  const result = await inspectCapture(
    {
      evaluate: async () => ({
        sampledAtMs: 1,
        status: 'clear',
        reasons: ['css-image-unverified'],
        metrics: { nodes: 1, activeAnimations: 0, infiniteAnimations: 0, pendingImages: 0, failedImages: 0 },
      }),
    },
    { selector: '#hero' },
  );
  assert.equal(result.status, 'inconclusive');
  assert.deepEqual(result.reasons, ['invalid-observation']);
});
