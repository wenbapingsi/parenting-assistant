// Loaded only in the two disposable Web processes. Never forward a network request.
import assert from 'node:assert/strict';
import { LOCAL_ALPHA_PROVIDER_CATALOG } from '../../apps/pilot-api/dist/local-provider-admin.js';

globalThis.fetch = async (url, options) => {
  assert.equal(String(url), LOCAL_ALPHA_PROVIDER_CATALOG.qwen.endpoint);
  assert.equal(options.method, 'POST');
  assert.equal(
    new globalThis.Headers(options.headers).get('authorization'),
    'Bearer ci-redeploy-synthetic',
  );
  assert.equal(JSON.parse(options.body).model, LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel);
  return globalThis.Response.json({
    choices: [
      {
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            schemaVersion: '1',
            intent: 'consultation',
            riskLevel: 'non_health',
            answer: {
              conclusion: 'ok',
              explanation: null,
              actions: [],
              observe: [],
              escalation: null,
            },
          }),
        },
      },
    ],
  });
};
