const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/u;
const DEFAULT_PORT = 3213;

export type MockChannelDeployment = 'host' | 'compose';

export type MockChannelConfig = Readonly<{
  deployment: MockChannelDeployment;
  listenHost: '127.0.0.1' | '0.0.0.0';
  port: number;
  allowedHosts: readonly string[];
  sendToken: string;
  operatorToken: string;
}>;

export class MockChannelConfigurationError extends Error {
  readonly code = 'LOCAL_MOCK_CHANNEL_CONFIGURATION_INVALID';

  constructor() {
    super('LOCAL_MOCK_CHANNEL_CONFIGURATION_INVALID');
    this.name = 'MockChannelConfigurationError';
  }
}

/**
 * This process is deliberately outside the production composition. Its
 * environment is parsed independently so an application config change cannot
 * accidentally widen the mock channel's network or provider boundary.
 */
export function loadMockChannelConfig(env: NodeJS.ProcessEnv = process.env): MockChannelConfig {
  const deployment = env['PA_LOCAL_DURABLE_DEPLOYMENT'];
  const port = parsePort(env['PA_MOCK_CHANNEL_PORT']);
  const sendToken = env['PA_LOCAL_DURABLE_SINK_TOKEN'];
  const operatorToken = env['PA_MOCK_CHANNEL_OPERATOR_TOKEN'];

  const featureFlags = [
    'WECHAT_OUTBOUND_ENABLED',
    'HEALTH_ANSWERS_ENABLED',
    'PROACTIVE_MESSAGES_ENABLED',
    'VOICE_ENABLED',
    'OCR_ENABLED',
    'WEB_RETRIEVAL_ENABLED',
  ];
  const featureBoundaryUnsafe = featureFlags.some(
    (name) => env[name] !== undefined && env[name] !== 'false',
  );
  const externalCredentialPresent = [
    'OPENAI_API_KEY',
    'OPENAI_MODEL',
    'ALIBABA_CLOUD_ACCESS_KEY_ID',
    'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
    'ALIBABA_CLOUD_SECURITY_TOKEN',
    'ALIYUN_NLS_APP_KEY',
    'OBJECT_STORAGE_ACCESS_KEY',
    'OBJECT_STORAGE_SECRET_KEY',
  ].some((name) => present(env[name]));
  const providerBoundaryUnsafe =
    (env['WECHAT_ADAPTER'] !== undefined && env['WECHAT_ADAPTER'] !== 'mock') ||
    (env['GENERATION_PROVIDER'] !== undefined && env['GENERATION_PROVIDER'] !== 'mock');

  if (
    env['NODE_ENV'] !== 'development' ||
    env['PA_LOCAL_DURABLE'] !== 'true' ||
    !disabledOrMissing(env['PA_LOCAL_DEMO']) ||
    !disabledOrMissing(env['PA_PERSISTENT_SYNTHETIC']) ||
    (deployment !== 'host' && deployment !== 'compose') ||
    port === undefined ||
    typeof sendToken !== 'string' ||
    !TOKEN_PATTERN.test(sendToken) ||
    typeof operatorToken !== 'string' ||
    !TOKEN_PATTERN.test(operatorToken) ||
    sendToken === operatorToken ||
    featureBoundaryUnsafe ||
    externalCredentialPresent ||
    providerBoundaryUnsafe
  ) {
    throw new MockChannelConfigurationError();
  }

  const allowedHosts =
    deployment === 'host'
      ? Object.freeze([`127.0.0.1:${port}`])
      : Object.freeze([`mock-channel:${port}`, `127.0.0.1:${port}`]);

  return Object.freeze({
    deployment,
    listenHost: deployment === 'host' ? '127.0.0.1' : '0.0.0.0',
    port,
    allowedHosts,
    sendToken,
    operatorToken,
  });
}

function disabledOrMissing(value: string | undefined): boolean {
  return value === undefined || value === 'false';
}

function present(value: string | undefined): boolean {
  return typeof value === 'string' && value.length > 0;
}

function parsePort(value: string | undefined): number | undefined {
  if (value === undefined) return DEFAULT_PORT;
  if (!/^\d{1,5}$/u.test(value)) return undefined;
  const port = Number(value);
  return Number.isSafeInteger(port) && port >= 1 && port <= 65_535 ? port : undefined;
}
