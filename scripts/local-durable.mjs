import { spawnSync } from 'node:child_process';
import process from 'node:process';

const BASE_COMPOSE = 'infra/compose/docker-compose.yml';
const APP_COMPOSE = 'infra/compose/docker-compose.local-durable.yml';
const SYNTHETIC_FIELD_KEY = 'cGFyZW50aW5nLWxvY2FsLWR1cmFibGUtZmllbGQtdjE';
const SYNTHETIC_SINK_TOKEN = 'cGFyZW50aW5nLWxvY2FsLXNpbmstdG9rZW4tdjEAAAA';
const SYNTHETIC_OPERATOR_TOKEN = 'cGFyZW50aW5nLWxvY2FsLW9wZXJhdG9yLXRva2VuLXY';
const SYNTHETIC_MOCK_SECRET = 'local-durable-mock-channel-secret-v1';

const command = process.argv[2];
if (process.argv.length !== 3 || command === undefined) {
  fail('LOCAL_DURABLE_COMMAND_INVALID');
}

switch (command) {
  case 'up':
    runCompose(['up', '--build', '-d', '--wait', 'api', 'worker', 'mock-channel', 'gateway']);
    break;
  case 'down':
    runCompose(['down', '--remove-orphans']);
    break;
  case 'status':
    runCompose(['ps']);
    break;
  case 'logs':
    runCompose([
      'logs',
      '--tail=200',
      'api',
      'worker',
      'mock-channel',
      'gateway',
      'migrate',
      'seed',
    ]);
    break;
  case 'restart':
    runCompose(['restart', 'api', 'worker']);
    runCompose(['up', '-d', '--wait', 'api', 'worker', 'mock-channel', 'gateway']);
    break;
  case 'smoke':
    run('node', ['apps/local-ops/dist/index.js', 'smoke'], localHostEnvironment());
    break;
  case 'compose-smoke':
    runCompose(['--profile', 'smoke', 'run', '--rm', 'smoke']);
    break;
  case 'migrate-status':
    runCompose([
      'run',
      '--rm',
      'migrate',
      'node',
      'apps/local-ops/dist/index.js',
      'migrate',
      'status',
    ]);
    break;
  default:
    fail('LOCAL_DURABLE_COMMAND_INVALID');
}

function runCompose(args) {
  run('docker', ['compose', '-f', BASE_COMPOSE, '-f', APP_COMPOSE, ...args], process.env);
}

function run(executable, args, env) {
  const result = spawnSync(executable, args, { cwd: process.cwd(), env, stdio: 'inherit' });
  if (result.error !== undefined || result.status !== 0) {
    fail(
      executable === 'docker'
        ? 'LOCAL_DURABLE_DOCKER_COMMAND_FAILED'
        : 'LOCAL_DURABLE_COMMAND_FAILED',
    );
  }
}

function localHostEnvironment() {
  const environment = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: '3000',
    PA_LOCAL_DEMO: 'false',
    PA_LOCAL_DURABLE: 'true',
    PA_LOCAL_DURABLE_DEPLOYMENT: 'host',
    PA_LOCAL_DURABLE_WORKER_PORT: '3212',
    PA_LOCAL_DURABLE_SINK_URL: 'http://127.0.0.1:3213/send',
    PA_LOCAL_DURABLE_SINK_TOKEN: process.env.PA_LOCAL_DURABLE_SINK_TOKEN ?? SYNTHETIC_SINK_TOKEN,
    PA_MOCK_CHANNEL_OPERATOR_TOKEN:
      process.env.PA_MOCK_CHANNEL_OPERATOR_TOKEN ?? SYNTHETIC_OPERATOR_TOKEN,
    PA_PERSISTENT_SYNTHETIC: 'false',
    DATABASE_URL: 'postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting',
    REDIS_URL: 'redis://127.0.0.1:6379',
    FIELD_ENCRYPTION_KEY: process.env.PA_LOCAL_DURABLE_FIELD_KEY ?? SYNTHETIC_FIELD_KEY,
    MOCK_CHANNEL_SECRET: process.env.PA_LOCAL_DURABLE_MOCK_SECRET ?? SYNTHETIC_MOCK_SECRET,
    WECHAT_ADAPTER: 'mock',
    WECHAT_PRODUCTION_VERIFIED: 'false',
    WECHAT_OUTBOUND_ENABLED: 'false',
    GENERATION_PROVIDER: 'mock',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
    ASR_PROVIDER: 'mock',
    OCR_PROVIDER: 'mock',
    ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA: 'false',
    ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'false',
    HEALTH_ANSWERS_ENABLED: 'false',
    PROACTIVE_MESSAGES_ENABLED: 'false',
    VOICE_ENABLED: 'false',
    OCR_ENABLED: 'false',
    WEB_RETRIEVAL_ENABLED: 'false',
  };
  for (const name of [
    'OBJECT_STORAGE_ENDPOINT',
    'OBJECT_STORAGE_BUCKET',
    'OBJECT_STORAGE_ACCESS_KEY',
    'OBJECT_STORAGE_SECRET_KEY',
    'OPENAI_API_KEY',
    'OPENAI_MODEL',
    'ALIBABA_CLOUD_ACCESS_KEY_ID',
    'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
    'ALIBABA_CLOUD_SECURITY_TOKEN',
    'ALIYUN_NLS_APP_KEY',
  ]) {
    delete environment[name];
  }
  return environment;
}

function fail(code) {
  process.stderr.write(`${code}\n`);
  process.exit(1);
}
