// Copy beside the tests that need an optional capture observation.
export async function attachAfterFailure(page, testInfo, selector) {
  if (testInfo.status === testInfo.expectedStatus || !['failed', 'timedOut'].includes(testInfo.status))
    return;
  let observation;
  try {
    const { inspectCapture } = await import('@matchakit/capture-ready');
    observation = await inspectCapture(page, { selector, timeoutMs: 250 });
  } catch {
    observation = {
      schemaVersion: 1,
      diagnosticOnly: true,
      acceptanceEligible: false,
      status: 'inconclusive',
      reasons: ['optional-diagnostic-unavailable'],
      sampledAtMs: null,
      metrics: null,
    };
  }
  try {
    await testInfo.attach('after-failure-capture', {
      body: JSON.stringify(observation),
      contentType: 'application/json',
    });
  } catch {
    // Preserve the original test failure when the reporter is closed.
  }
}
