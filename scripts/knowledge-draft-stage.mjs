import { mkdir, rename, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import { readPrivateTransferFile } from '../apps/pilot-api/dist/knowledge-catalog-transfer-source.js';
import { writeKnowledgeBytes } from './knowledge-transfer-blobs.mjs';
import { check, privateDir, syncDir, writeNew } from './knowledge-transfer.mjs';

// One PostgreSQL session lock serializes this catalog's writers, including
// recovery across an interrupted COMMIT. Only encrypted generations enter staging.
export async function openKnowledgeDraftStage(root, live) {
  const work = join(root, '.draft-work');
  const staged = join(work, 'objects');
  const journal = join(work, 'parts.json');
  const next = join(work, 'parts.new');
  async function workExists() {
    try {
      await privateDir(work);
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  async function clear() {
    if (!(await workExists())) return;
    await rm(staged, { force: true, recursive: true });
    await rm(next, { force: true });
    await rm(journal, { force: true });
    await rmdir(work);
    await syncDir(root);
  }

  async function recover(db) {
    if (!(await workExists())) return;
    let parts;
    try {
      parts = JSON.parse((await readPrivateTransferFile(journal, 16384)).toString('utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (parts !== undefined) {
      check(
        Array.isArray(parts) && parts.length >= 1 && parts.length <= 16,
        'invalid-draft-journal',
      );
      for (const ref of parts) {
        check(
          ref.namespaceId === live.binding.namespaceId && ref.backendId === live.binding.backendId,
          'storage-binding',
        );
        const { rowCount } = await db.query(
          `SELECT 1 FROM local_pilot_knowledge_parts WHERE catalog_id=$1 AND backend_id=$2 AND object_key=$3
           UNION ALL SELECT 1 FROM local_pilot_knowledge_cleanup WHERE catalog_id=$1 AND backend_id=$2 AND object_key=$3`,
          [ref.namespaceId, ref.backendId, ref.key],
        );
        if (!rowCount) await live.remove(ref);
      }
    }
    await clear();
  }

  async function storeOriginal(protector, identity, bytes) {
    await mkdir(work, { mode: 0o700 });
    await privateDir(work);
    await syncDir(root);
    await mkdir(staged, { mode: 0o700 });
    const temporary = await LocalFsBlobStore.open(staged, live.binding);
    const blob = await writeKnowledgeBytes(temporary, protector, identity, bytes);
    await writeNew(next, JSON.stringify(blob.parts));
    await rename(next, journal);
    await syncDir(work);
    const objects = join(root, 'objects');
    for (const ref of blob.parts) {
      const name = ref.namespaceId + '.' + ref.key;
      // Rename the entire validated generation in the same filesystem. A collision
      // with another live, nonempty key directory fails without overwriting it.
      await rename(join(staged, name), join(objects, name));
      await live.read(ref);
    }
    await syncDir(objects);
    await syncDir(staged);
    return blob;
  }
  return { recover, storeOriginal, clear };
}
