import { describe, expect, it } from 'vitest';

import { loadMockChannelConfig, MockChannelConfigurationError } from './config.js';

const SEND_TOKEN = 'local_sink_token_0123456789abcdef0123456789';
const OPERATOR_TOKEN = 'local_operator_token_0123456789abcdef012345';

describe('local mock channel configuration gate', () => {
  it('binds only loopback in host mode and uses an exact host allowlist', () => {
    const config = loadMockChannelConfig(validEnvironment());

    expect(config).toMatchObject({
      deployment: 'host',
      listenHost: '127.0.0.1',
      port: 3213,
      sendToken: SEND_TOKEN,
      operatorToken: OPERATOR_TOKEN,
    });
    expect([...config.allowedHosts]).toEqual(['127.0.0.1:3213']);
  });

  it('permits the fixed internal service name and loopback health check in compose mode', () => {
    const config = loadMockChannelConfig(
      validEnvironment({
        PA_LOCAL_DURABLE_DEPLOYMENT: 'compose',
        PA_MOCK_CHANNEL_PORT: '4321',
      }),
    );

    expect(config.listenHost).toBe('0.0.0.0');
    expect([...config.allowedHosts]).toEqual(['mock-channel:4321', '127.0.0.1:4321']);
  });

  it.each([
    { NODE_ENV: 'production' },
    { PA_LOCAL_DURABLE: 'false' },
    { PA_LOCAL_DURABLE_DEPLOYMENT: 'public' },
    { PA_MOCK_CHANNEL_PORT: '0' },
    { PA_MOCK_CHANNEL_PORT: '3213.5' },
    { PA_LOCAL_DURABLE_SINK_TOKEN: 'short' },
    { PA_MOCK_CHANNEL_OPERATOR_TOKEN: SEND_TOKEN },
    { PA_LOCAL_DEMO: 'true' },
    { PA_LOCAL_DEMO: 'ambiguous' },
    { PA_PERSISTENT_SYNTHETIC: 'true' },
    { WECHAT_ADAPTER: 'official' },
    { GENERATION_PROVIDER: 'openai' },
    { WECHAT_OUTBOUND_ENABLED: 'true' },
    { WECHAT_OUTBOUND_ENABLED: 'TRUE' },
    { WEB_RETRIEVAL_ENABLED: 'true' },
    { OPENAI_API_KEY: 'must-not-enter-the-mock-channel-process' },
    { OBJECT_STORAGE_SECRET_KEY: 'must-not-enter-the-mock-channel-process' },
  ])('rejects an unsafe or ambiguous environment: %j', (override) => {
    expect(() => loadMockChannelConfig(validEnvironment(override))).toThrow(
      MockChannelConfigurationError,
    );
  });
});

function validEnvironment(override: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'development',
    PA_LOCAL_DURABLE: 'true',
    PA_LOCAL_DURABLE_DEPLOYMENT: 'host',
    PA_LOCAL_DURABLE_SINK_TOKEN: SEND_TOKEN,
    PA_MOCK_CHANNEL_OPERATOR_TOKEN: OPERATOR_TOKEN,
    ...override,
  };
}
