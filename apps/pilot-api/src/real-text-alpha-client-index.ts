import process from 'node:process';
import { createInterface } from 'node:readline/promises';

import {
  LOCAL_REAL_TEXT_ALPHA_PROOF_FILE_ENV,
  type LocalRealTextAlphaClient,
  openLocalRealTextAlphaClient,
} from './real-text-alpha-client.js';

const input = createInterface({ input: process.stdin, output: process.stdout });
let client: LocalRealTextAlphaClient | undefined;

try {
  if (process.argv.length !== 2) throw new Error('Unexpected arguments');
  const proofFile = process.env[LOCAL_REAL_TEXT_ALPHA_PROOF_FILE_ENV];
  const secretRoot = process.env['PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT'];
  if (proofFile === undefined || secretRoot === undefined) throw new Error('Missing local paths');
  let text = await input.question('请输入本次要测试的文字（直接回车退出）：');
  if (text.trim().length > 0) {
    client = await openLocalRealTextAlphaClient({ proofFile, secretRoot });
  }
  while (text.trim().length > 0) {
    const result = await client?.ask(text);
    if (result === undefined) throw new Error('Client is unavailable');
    const diagnostic =
      result.providerFailureCode === undefined
        ? ''
        : `\n诊断码：${result.providerFailureCode}（请在 Web UI 模型设置中检查对应供应商）`;
    process.stdout.write(`\n${result.reply}${diagnostic}\n\n`);
    text = await input.question('继续输入下一条文字（直接回车退出）：');
  }
} catch {
  process.exitCode = 1;
  process.stderr.write('LOCAL_REAL_TEXT_ALPHA_CLIENT_FAILED\n');
} finally {
  client?.close();
  input.close();
}
