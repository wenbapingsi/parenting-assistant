import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { types } from 'node:util';

const chunkSize = 512 * 1024;
const limits = { original: 8 * 1024 * 1024, catalog: 4 * 1024 * 1024 };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const partFields = ['backendId', 'namespaceId', 'key', 'format', 'byteLength', 'sha256', 'version'];

function requireValid(condition) {
  if (!condition) throw new Error('knowledge-transfer-invalid');
}

function exactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function checkIdentity(input) {
  requireValid(exactKeys(input, ['catalogId', 'originalId', 'kind']));
  const { catalogId, originalId, kind } = input;
  requireValid(
    typeof catalogId === 'string' &&
      uuid.test(catalogId) &&
      typeof originalId === 'string' &&
      uuid.test(originalId) &&
      (kind === 'original' || kind === 'catalog'),
  );
  return { catalogId, originalId, kind };
}

function checkLength(kind, value) {
  requireValid(Number.isSafeInteger(value) && value >= 1 && value <= limits[kind]);
}

function context({ catalogId, originalId, kind }, total, index) {
  return {
    purpose: 'knowledge-transfer-' + kind + ':v1',
    recordId: originalId,
    fieldName: 'part:' + index,
    relatedRecordIds: [catalogId, String(total), String(Math.ceil(total / chunkSize))],
  };
}

function chunkLength(total, index) {
  return Math.min(chunkSize, total - index * chunkSize);
}

// Each independently authenticated chunk contains one shared, random transfer ID. Even two
// copies of the same record, with different bytes but equal lengths, cannot be spliced.
const transferPrefixSize = 37;
function checkPart(part, binding, size) {
  requireValid(exactKeys(part, partFields));
  const encodedLength = transferPrefixSize + Math.ceil((size * 4) / 3);
  requireValid(
    part.backendId === binding.backendId &&
      part.namespaceId === binding.namespaceId &&
      part.format === 'PAF2' &&
      typeof part.key === 'string' &&
      uuid.test(part.key) &&
      Number.isInteger(part.byteLength) &&
      // PAF2 has 33 fixed bytes and a key ID of 1..31 bytes.
      part.byteLength >= encodedLength + 34 &&
      part.byteLength <= encodedLength + 64 &&
      typeof part.sha256 === 'string' &&
      /^[0-9a-f]{64}$/u.test(part.sha256) &&
      typeof part.version === 'string' &&
      part.version.trim() !== '' &&
      part.version !== 'null' &&
      Buffer.byteLength(part.version) <= 1024 &&
      !/\p{Cc}/u.test(part.version),
  );
  return { ...part };
}

async function readPart(store, protector, identity, total, index, part) {
  const encrypted = await store.read(part);
  const payload = await protector.revealString(encrypted, context(identity, total, index));
  const size = chunkLength(total, index);
  requireValid(
    payload.length === transferPrefixSize + Math.ceil((size * 4) / 3) &&
      payload[36] === '.' &&
      uuid.test(payload.slice(0, 36)),
  );
  const encoded = payload.slice(transferPrefixSize);
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.length !== size || bytes.toString('base64url') !== encoded) {
    bytes.fill(0);
    throw new Error('knowledge-transfer-invalid');
  }
  return { transferId: payload.slice(0, 36), bytes };
}

export async function writeKnowledgeBytes(store, protector, input, bytes) {
  const identity = checkIdentity(input);
  requireValid(types.isUint8Array(bytes));
  checkLength(identity.kind, bytes.byteLength);
  const snapshot = Buffer.from(bytes);
  const total = snapshot.length;
  const parts = [];
  const transferId = randomUUID();
  try {
    for (let offset = 0; offset < total; offset += chunkSize) {
      const index = parts.length;
      const chunk = snapshot.subarray(offset, offset + chunkSize);
      const encrypted = await protector.protectString(
        transferId + '.' + chunk.toString('base64url'),
        context(identity, total, index),
      );
      const part = checkPart(
        await store.put(store.prepare('PAF2', encrypted), encrypted),
        store.binding,
        chunk.length,
      );
      const checked = await readPart(store, protector, identity, total, index, part);
      try {
        requireValid(checked.transferId === transferId && checked.bytes.equals(chunk));
      } finally {
        checked.bytes.fill(0);
      }
      parts.push(part);
    }
    return { byteLength: total, parts };
  } finally {
    snapshot.fill(0);
  }
}

export async function readKnowledgeBytes(store, protector, input, reference) {
  const identity = checkIdentity(input);
  requireValid(exactKeys(reference, ['byteLength', 'parts']));
  const { byteLength, parts } = reference;
  checkLength(identity.kind, byteLength);
  requireValid(Array.isArray(parts) && parts.length === Math.ceil(byteLength / chunkSize));
  const checked = Array.from(parts, (part, i) =>
    checkPart(part, store.binding, chunkLength(byteLength, i)),
  );
  requireValid(new Set(checked.map((part) => part.key)).size === checked.length);
  const bytes = Buffer.alloc(byteLength);
  let transferId;
  try {
    for (const [index, part] of checked.entries()) {
      const block = await readPart(store, protector, identity, byteLength, index, part);
      try {
        if (index === 0) transferId = block.transferId;
        requireValid(block.transferId === transferId);
        block.bytes.copy(bytes, index * chunkSize);
      } finally {
        block.bytes.fill(0);
      }
    }
    return bytes;
  } catch (error) {
    bytes.fill(0);
    throw error;
  }
}
