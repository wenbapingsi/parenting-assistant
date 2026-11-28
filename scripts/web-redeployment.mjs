import process from 'node:process';

import { loadConfig } from '@parenting-assistant/config';

import {
  LocalRealTextAlphaRunnerError,
  prepareLocalRealTextAlphaRuntime,
  runLocalRealTextAlphaCommand,
} from './local-real-text-alpha.mjs';
import {
  captureSameHostRedeploymentBinding,
  SameHostRedeploymentError,
} from '../apps/pilot-api/dist/same-host-redeployment.js';

async function run(command) {
  if (process.argv.length !== 3 || !['capture', 'start-existing'].includes(command)) {
    throw new LocalRealTextAlphaRunnerError(
      'PA_REDEPLOYMENT_COMMAND_INVALID',
      '用法：npm run --silent web:redeployment -- capture|start-existing',
    );
  }
  if (!process.env.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT) {
    throw new LocalRealTextAlphaRunnerError(
      'PA_REDEPLOYMENT_SECRET_ROOT_REQUIRED',
      '请显式指定当前部署使用的 PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT。',
    );
  }
  if (command === 'start-existing') {
    if (!process.env.PA_REDEPLOYMENT_BINDING) {
      throw new LocalRealTextAlphaRunnerError(
        'PA_REDEPLOYMENT_BINDING_REQUIRED',
        '请从部署配置中提供先前保存的 PA_REDEPLOYMENT_BINDING。',
      );
    }
    return await runLocalRealTextAlphaCommand('web');
  }

  if (process.env.PA_REDEPLOYMENT_BINDING !== undefined) {
    throw new LocalRealTextAlphaRunnerError(
      'PA_REDEPLOYMENT_BINDING_ALREADY_SET',
      '登记请使用已独立核实的原部署环境，并保留先前的绑定值。',
    );
  }
  const prepared = await prepareLocalRealTextAlphaRuntime(process.env, undefined, {
    requireFreePort: false,
  });
  const binding = await captureSameHostRedeploymentBinding(loadConfig(prepared.environment));
  process.stdout.write(binding + '\n');
  return 0;
}

try {
  process.exitCode = await run(process.argv[2]);
} catch (error) {
  if (error instanceof LocalRealTextAlphaRunnerError) {
    process.stderr.write(error.code + '\n' + error.message + '\n');
  } else {
    const safeCode =
      error instanceof SameHostRedeploymentError ? error.code : 'PA_REDEPLOYMENT_CAPTURE_FAILED';
    process.stderr.write(safeCode + '\n');
  }
  process.exitCode = 1;
}
