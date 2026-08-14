import { readFile } from 'node:fs/promises';
import process from 'node:process';

const compose = await readFile('infra/compose/docker-compose.yml', 'utf8');
const postgresInit = await readFile('infra/compose/postgres/init/001_extensions.sql', 'utf8');
const objectStorageInit = await readFile('infra/compose/object-storage/initialize.sh', 'utf8');

const requiredComposeFragments = [
  'pgvector/pgvector:',
  'redis:',
  'minio/minio:',
  'minio/mc:',
  '127.0.0.1:5432:5432',
  '127.0.0.1:6379:6379',
  '127.0.0.1:9000:9000',
  './postgres/init:/docker-entrypoint-initdb.d:ro',
  './object-storage:/init:ro',
  'OBJECT_STORAGE_BUCKET: parenting-private',
];

const violations = [];
for (const fragment of requiredComposeFragments) {
  if (!compose.includes(fragment)) {
    violations.push(`compose is missing required fragment: ${fragment}`);
  }
}

if (/image:\s*\S+:latest(?:\s|$)/m.test(compose)) {
  violations.push('local infrastructure images must use pinned tags');
}

if (!/CREATE EXTENSION IF NOT EXISTS vector;/i.test(postgresInit)) {
  violations.push('PostgreSQL initialization must enable pgvector');
}

if (!objectStorageInit.includes('mc mb --ignore-existing')) {
  violations.push('object storage initialization must be idempotent');
}

if (!objectStorageInit.includes('mc anonymous set none')) {
  violations.push('object storage initialization must keep the bucket private');
}

if (violations.length > 0) {
  process.stderr.write(`Local infrastructure check failed:\n${violations.join('\n')}\n`);
  process.exitCode = 1;
}
