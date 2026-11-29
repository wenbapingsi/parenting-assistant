import { Buffer } from 'node:buffer';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createKnowledgeReadView,
  knowledgeCitationProbes,
} from '../apps/pilot-api/dist/knowledge-catalog-read-view.js';
import { openKnowledgeParitySource } from '../apps/pilot-api/dist/knowledge-catalog-transfer-source.js';
import { readKnowledgeParityConfig, withKnowledgeReadSnapshot } from './knowledge-postgres.mjs';
import { check, diagnostic } from './knowledge-transfer.mjs';

function compareListFields(left, right, path, record) {
  // Only public Web projection keys enter the diagnostic. Values may contain private text.
  for (const field of Object.keys(left)) {
    const a = left[field],
      b = right[field];
    if (a === b) continue;
    const name = path + '.' + field;
    if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object')
      compareListFields(a, b, name, record);
    else record(name);
  }
}

async function download(view, id) {
  try {
    return { state: 'available', material: await view.sourceMaterial(id) };
  } catch (error) {
    // An intentional refusal is a Web result. Failure to read retained bytes is a discrepancy,
    // including when the exact same original has been lost on both sides.
    const state = ['not_found', 'not_allowed'].includes(error?.reason)
      ? error.reason
      : 'unreadable';
    return { state };
  }
}

async function compareDownload(left, right, id, add) {
  const a = await download(left, id);
  let b;
  try {
    b = await download(right, id);
    if (a.state === 'unreadable' || b.state === 'unreadable') {
      const side = a.state === b.state ? 'both' : a.state === 'unreadable' ? 'file' : 'postgres';
      add(id, 'download.bytes', side + '-unreadable');
    }
    if (a.state !== b.state && ![a.state, b.state].includes('unreadable'))
      add(id, 'download.availability');
    if (a.material && b.material) {
      if (a.material.fileName !== b.material.fileName) add(id, 'download.fileName');
      if (a.material.mimeType !== b.material.mimeType) add(id, 'download.mimeType');
      if (Buffer.compare(a.material.bytes, b.material.bytes) !== 0) add(id, 'download.bytes');
    }
  } finally {
    a.material?.bytes.fill(0);
    b?.material?.bytes.fill(0);
  }
}

async function compareReads(file, db, expectedRevision) {
  const left = createKnowledgeReadView(file.catalog, file.readOriginal);
  const right = createKnowledgeReadView(db.catalog, db.readOriginal);
  const differences = new Map();
  function add(versionId, field, kind = 'mismatch') {
    differences.set(JSON.stringify([versionId, field, kind]), { versionId, field, kind });
  }

  if (left.governanceEnabled() !== right.governanceEnabled())
    add(null, 'catalog.governanceEnabled');
  const fileVersions = new Map(left.list().map((v) => [v.versionId, v]));
  const dbVersions = new Map(right.list().map((v) => [v.versionId, v]));
  const ids = new Set([...fileVersions.keys(), ...dbVersions.keys()]);
  // Compare only the relative order of shared versions. One missing row should not flag all later rows.
  const common = [...fileVersions.keys()].filter((id) => dbVersions.has(id));
  const dbCommon = [...dbVersions.keys()].filter((id) => fileVersions.has(id));
  common.forEach((id, index) => {
    if (dbCommon[index] !== id) add(id, 'list.order');
  });

  for (const id of ids) {
    const a = fileVersions.get(id),
      b = dbVersions.get(id);
    if (a && b) compareListFields(a, b, 'list', (field) => add(id, field));
    else add(id, 'list.version', a ? 'file-only' : 'postgres-only');
    await compareDownload(left, right, id, add);
  }

  function citation(view, probe) {
    if (!view.governanceEnabled()) return 'ungoverned';
    return (
      view.resolvePublishedDocument(probe.documentName, probe.workspaceSlug, probe.origin)
        ?.versionId ?? null
    );
  }
  let citationProbes = 0;
  for (const probe of knowledgeCitationProbes(file.catalog, db.catalog)) {
    citationProbes++;
    if (citation(left, probe) !== citation(right, probe)) add(probe.versionId, probe.field);
  }
  return {
    status: differences.size ? 'different' : 'matched',
    expectedRevision,
    fileVersions: fileVersions.size,
    postgresVersions: dbVersions.size,
    citationProbes,
    differences: [...differences.values()],
  };
}

export async function checkKnowledgeReadParity(configPath) {
  const config = await readKnowledgeParityConfig(configPath);
  const { expectedRevision } = config;
  const stale = () => ({ status: 'stale', expectedRevision, differences: [] });
  try {
    const file = await openKnowledgeParitySource(config.sourceRoot);
    if (file.catalog.catalogRevision !== expectedRevision) return stale();
    const result = await withKnowledgeReadSnapshot(config, (db) =>
      compareReads(file, db, expectedRevision),
    );
    await file.confirmUnchanged();
    return result;
  } catch (error) {
    // No provisional field differences can be attributed to a moving revision.
    if (
      error?.code === 'KNOWLEDGE_PARITY_SOURCE_CHANGED' ||
      diagnostic(error) === 'catalog-revision-conflict'
    )
      return stale();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    check(process.argv.length === 3, 'invalid-command');
    const report = await checkKnowledgeReadParity(process.argv[2]);
    process.stdout.write(JSON.stringify(report) + '\n');
    process.exitCode = { matched: 0, different: 2, stale: 3 }[report.status];
  } catch (error) {
    process.stderr.write(JSON.stringify({ status: 'failed', code: diagnostic(error) }) + '\n');
    process.exitCode = 1;
  }
}
