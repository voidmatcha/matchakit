import assert from 'node:assert/strict';
import test from 'node:test';
import { attachAfterFailure } from './after-failure.mjs';

for (const [status, expectedStatus] of [
  ['passed', 'passed'],
  ['failed', 'failed'],
  ['skipped', 'passed'],
  ['interrupted', 'passed'],
]) {
  test(`does not inspect ${status}/${expectedStatus}`, async () => {
    await attachAfterFailure(
      {
        evaluate() {
          throw Error('should not inspect');
        },
      },
      {
        status,
        expectedStatus,
        attach() {
          throw Error('should not attach');
        },
      },
      '.card',
    );
  });
}
test('closed page preserves an unexpected failure and emits inconclusive evidence', async () => {
  let observation;
  await attachAfterFailure(
    {
      evaluate() {
        throw Error('closed page');
      },
    },
    {
      status: 'failed',
      expectedStatus: 'passed',
      async attach(name, { body, contentType }) {
        assert.equal(name, 'after-failure-capture');
        assert.equal(contentType, 'application/json');
        observation = JSON.parse(body);
      },
    },
    '.card',
  );
  assert.equal(observation.status, 'inconclusive');
  assert.equal(observation.acceptanceEligible, false);
  assert.equal(observation.diagnosticOnly, true);
});
test('closed reporter preserves the original timeout status', async () => {
  const info = {
    status: 'timedOut',
    expectedStatus: 'passed',
    async attach() {
      throw Error('closed reporter');
    },
  };
  await attachAfterFailure(
    {
      evaluate() {
        throw Error('closed page');
      },
    },
    info,
    '.card',
  );
  assert.equal(info.status, 'timedOut');
});
