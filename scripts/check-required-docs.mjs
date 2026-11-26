import { access } from 'node:fs/promises';
import process from 'node:process';

const requiredFiles = [
  'docs/adr/0001-typescript-monorepo-and-prototype-status.md',
  'docs/adr/0003-single-stack-ios-and-admin.md',
  'docs/data-retention-policy.md',
  'docs/implementation-traceability.md',
  'docs/product-architecture-roadmap.html',
  'docs/provider-matrix.md',
  'docs/release-gates.md',
  'docs/security-review-m0.md',
];

const missing = [];
for (const file of requiredFiles) {
  try {
    await access(file);
  } catch {
    missing.push(file);
  }
}

if (missing.length > 0) {
  process.stderr.write(`Missing required operational documents:\n${missing.join('\n')}\n`);
  process.exitCode = 1;
}
