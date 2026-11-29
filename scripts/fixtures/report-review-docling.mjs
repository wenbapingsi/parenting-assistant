// Synthetic network boundary for the trusted writer subprocess in the PG17 rehearsal.
import { syntheticDoclingReport } from '../../apps/pilot-api/dist/test-support/report-review-docling.js';
import assert from 'node:assert/strict';

globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'http://127.0.0.1:25982/v1/convert/file');
  const input = init.body.get('files');
  const lines =
    input.type === 'application/pdf'
      ? ['ASQ-3 20月龄信息汇总', '沟通 50 高于界值']
      : ['儿童健康检查记录', '身长 88.5 cm'];
  return syntheticDoclingReport(lines);
};
