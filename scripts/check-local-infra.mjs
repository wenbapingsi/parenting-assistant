import { readFile } from 'node:fs/promises';
import process from 'node:process';

const dockerfile = await readFile('Dockerfile', 'utf8');
const dockerignore = await readFile('.dockerignore', 'utf8');
const violations = [];

if (/\b(?:latest|edge)\b/u.test(dockerfile) || !dockerfile.includes('node:24.18.0-')) {
  violations.push('application image must use the pinned repository Node 24 runtime');
}

for (const fragment of [
  'USER node',
  'STOPSIGNAL SIGTERM',
  'npm ci --ignore-scripts --no-audit',
  'npm prune --omit=dev --ignore-scripts --no-audit',
  'CMD ["node", "apps/pilot-api/dist/synthetic-https-index.js"]',
]) {
  if (!dockerfile.includes(fragment)) {
    violations.push(`application image is missing required fragment: ${fragment}`);
  }
}

for (const fragment of [
  'node_modules',
  '.env',
  '.local',
  'legacy',
  '.git',
  '.npmrc',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
]) {
  if (!dockerignore.includes(fragment)) {
    violations.push(`dockerignore is missing required fragment: ${fragment}`);
  }
}

if (violations.length > 0) {
  process.stderr.write(`Local infrastructure check failed:\n${violations.join('\n')}\n`);
  process.exitCode = 1;
}
