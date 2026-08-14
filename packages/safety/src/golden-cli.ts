import { ZH_CN_SYNTHETIC_SAFETY_GOLDEN_DATASET } from './fixtures/zh-cn-synthetic-golden.js';
import { runSafetyGoldenDataset } from './golden-runner.js';

const report = await runSafetyGoldenDataset(ZH_CN_SYNTHETIC_SAFETY_GOLDEN_DATASET);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);

if (!process.argv.includes('--report-only') && report.releaseGate.status === 'blocked') {
  process.exitCode = 1;
}
