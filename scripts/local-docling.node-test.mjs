import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readdir, readFile } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

import ts from 'typescript';

import {
  LocalDoclingCommandError,
  createSyntheticCanaryPng,
  runLocalDoclingCommand,
} from './local-docling.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const RESTRICTED_COMPOSITION_ROOTS = Object.freeze([
  'apps/local-ops/src',
  'packages/config/src',
  'packages/db/src',
  'packages/local-alpha-core/src',
]);
const RAW_DOCUMENT_IDENTIFIER_REFERENCE = /docling|raw_?document/iu;
const RAW_DOCUMENT_STRING_REFERENCE = /docling|raw[-_ ]?document/iu;
const DOCLING_COMPOSE_PATH = 'infra/compose/docker-compose.local-docling.yml';
const PINNED_DOCLING_IMAGE =
  'ghcr.io/docling-project/docling-serve-cpu:v1.32.0@sha256:576fc2074ac77bcfbf3fe27633aa0dd89b452a170b2cd31689c8751e94d60f7a';

function outputBuffer() {
  let value = '';
  return Object.freeze({
    output: { write: (chunk) => void (value += chunk) },
    value: () => value,
  });
}

test('doctor checks only the fixed loopback readiness endpoint', async () => {
  const output = outputBuffer();
  let observed;
  await runLocalDoclingCommand(
    'doctor',
    [],
    {
      fetch: async (url, init) => {
        observed = { url, init };
        return new globalThis.Response('{}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      readFile: async () => Buffer.alloc(0),
      stat: async () => ({ isFile: () => false, size: 0 }),
      createProvider: () => {
        throw new Error('doctor must not load the provider workspace');
      },
    },
    output.output,
  );

  assert.equal(observed.url, 'http://127.0.0.1:5002/ready');
  assert.equal(observed.init.method, 'GET');
  assert.equal(observed.init.redirect, 'error');
  assert.match(output.value(), /Docling Serve 已就绪/u);
});

test('up uses only the configured loopback binding and completes the synthetic canary', async () => {
  const output = outputBuffer();
  const composeCalls = [];
  let readyUrl;
  let observedRequest;
  await runLocalDoclingCommand(
    'up',
    [],
    {
      fetch: async (url) => {
        readyUrl = url;
        return new globalThis.Response('{}', { status: 200 });
      },
      readFile: async () => Buffer.alloc(0),
      stat: async () => ({ isFile: () => false, size: 0 }),
      runCompose: async (args, origin) => void composeCalls.push([args, origin]),
      createProvider: (endpoint) => ({
        parse: async (request) => {
          assert.equal(endpoint, 'http://[::1]:6502/v1/convert/file');
          observedRequest = request;
          return syntheticCanaryResult(request.source.bytes.byteLength);
        },
      }),
    },
    output.output,
    { PA_DOCLING_ORIGIN: 'http://[::1]:6502' },
  );

  assert.deepEqual(composeCalls, [
    [['up', '--detach', '--wait', '--wait-timeout', '600', 'docling'], 'http://[::1]:6502'],
  ]);
  assert.equal(readyUrl, 'http://[::1]:6502/ready');
  assert.equal(observedRequest.classification, 'synthetic');
  assert.equal(observedRequest.source.kind, 'inline_image');
  assert.equal(observedRequest.source.mimeType, 'image/png');
  assert.equal(
    observedRequest.source.bytes.every((byte) => byte === 0),
    true,
  );
  assert.deepEqual(JSON.parse(output.value()), {
    status: 'ok',
    schemaVersion: '1',
    provider: 'docling-serve',
    model: 'docling-standard-pipeline',
    providerVersion: '1.32.0',
    mimeType: 'image/png',
    byteLength: observedRequest.source.bytes.byteLength,
    pageCount: 1,
    elementCount: 1,
    textElementCount: 1,
    tableCount: 0,
    tableCellCount: 0,
    textCharacterCount: 24,
    canary: 'synthetic-png-v1',
    sidecar: 'started',
    endpoint: '[::1]:6502',
  });
  assert.doesNotMatch(output.value(), /synthetic-canary-content/u);
});

test('down tears down only the dedicated compose resources and never requests volume deletion', async () => {
  const output = outputBuffer();
  const composeCalls = [];
  await runLocalDoclingCommand(
    'down',
    [],
    {
      fetch: async () => new globalThis.Response('{}'),
      readFile: async () => Buffer.alloc(0),
      stat: async () => ({ isFile: () => false, size: 0 }),
      runCompose: async (arguments_) => void composeCalls.push(arguments_),
      createProvider: () => {
        throw new Error('down must not load the provider workspace');
      },
    },
    output.output,
  );

  assert.deepEqual(composeCalls, [['down', '--remove-orphans']]);
  assert.doesNotMatch(composeCalls.flat().join(' '), /(?:--volumes|-v)(?:\s|$)/u);
  assert.match(output.value(), /已停止/u);
});

test('canary creates a valid in-memory PNG and emits only content-free counts', async () => {
  const png = createSyntheticCanaryPng();
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(png.byteLength > 1_000);
  const chunks = decodePngChunks(png);
  assert.deepEqual(
    chunks.map(({ type }) => type),
    ['IHDR', 'IDAT', 'IEND'],
  );
  assert.equal(chunks[0].data.readUInt32BE(0), 1_100);
  assert.equal(chunks[0].data.readUInt32BE(4), 520);
  assert.equal(inflateSync(chunks[1].data).byteLength, (1_100 + 1) * 520);

  const output = outputBuffer();
  let observedRequest;
  await runLocalDoclingCommand(
    'canary',
    [],
    {
      fetch: async () => new globalThis.Response('{}', { status: 200 }),
      readFile: async () => Buffer.alloc(0),
      stat: async () => ({ isFile: () => false, size: 0 }),
      runCompose: async () => undefined,
      createProvider: () => ({
        parse: async (request) => {
          observedRequest = request;
          return syntheticCanaryResult(request.source.bytes.byteLength);
        },
      }),
    },
    output.output,
  );

  assert.equal(
    observedRequest.source.bytes.every((byte) => byte === 0),
    true,
  );
  assert.equal(JSON.parse(output.value()).canary, 'synthetic-png-v1');
  assert.doesNotMatch(output.value(), /synthetic-canary-content/u);
});

test('dedicated Docling compose profile is immutable and loopback-only', async () => {
  const compose = await readFile(resolve(REPOSITORY_ROOT, DOCLING_COMPOSE_PATH), 'utf8');

  assert.match(compose, /^name: parenting-assistant-local-docling-v1$/mu);
  assert.match(compose, new RegExp(`^    image: ${escapeRegExp(PINNED_DOCLING_IMAGE)}$`, 'mu'));
  assert.match(compose, /^ {6}- '127\.0\.0\.1:5002:5001'$/mu);
  assert.match(compose, /^ {4}read_only: true$/mu);
  assert.match(compose, /^ {4}restart: 'no'$/mu);
  assert.match(compose, /^ {6}- no-new-privileges:true$/mu);
  assert.match(compose, /^ {6}- ALL$/mu);
  assert.match(compose, /^ {2}docling-loopback:\n {4}driver: bridge$/mu);
  assert.match(compose, /^ {6}DOCLING_SERVE_ENABLE_UI: 'false'$/mu);
  assert.match(compose, /^ {6}DOCLING_SERVE_ENABLE_REMOTE_SERVICES: 'false'$/mu);
  assert.match(compose, /^ {6}DOCLING_SERVE_ALLOW_EXTERNAL_PLUGINS: 'false'$/mu);
  assert.match(compose, /^ {6}HF_HUB_OFFLINE: '1'$/mu);
  assert.match(compose, /^ {6}TRANSFORMERS_OFFLINE: '1'$/mu);
  assert.match(compose, /http:\/\/127\.0\.0\.1:5001\/ready/u);
  assert.doesNotMatch(compose, /(?:^|\s)(?:extends|include):/mu);
  assert.doesNotMatch(compose, /(?:^|\s)(?:volumes|secrets):/mu);
  assert.doesNotMatch(compose, /(?:^|\s)(?:API_KEY|TOKEN|PASSWORD|SECRET)(?:\s|:|=)/iu);
  assert.equal((compose.match(/^ {2}[a-z][a-z0-9-]*:$/gmu) ?? []).length, 2);
});

test('inspect sends a family-sensitive inline source and prints content-free structure counts', async () => {
  const output = outputBuffer();
  const original = Buffer.from('%PDF-1.7 synthetic-private-value', 'utf8');
  let observedRequest;
  await runLocalDoclingCommand(
    'inspect',
    ['/tmp/synthetic-report.pdf'],
    {
      fetch: async () => new globalThis.Response('{}'),
      readFile: async () => Buffer.from(original),
      stat: async () => ({ isFile: () => true, size: original.byteLength }),
      createProvider: (endpoint) => ({
        parse: async (request) => {
          assert.equal(endpoint, 'http://127.0.0.1:9502/v1/convert/file');
          observedRequest = request;
          return {
            document: {
              schemaVersion: '1',
              source: { mimeType: 'application/pdf', byteLength: request.source.bytes.byteLength },
              text: 'synthetic-private-value',
              pages: [{ number: 1, width: 100, height: 100, unit: 'point' }],
              elements: [
                {
                  id: 'text-000001',
                  kind: 'text',
                  role: 'paragraph',
                  text: 'synthetic-private-value',
                  confidence: null,
                  locations: [],
                },
                {
                  id: 'table-000001',
                  kind: 'table',
                  rowCount: 1,
                  columnCount: 1,
                  caption: null,
                  locations: [],
                  cells: [
                    {
                      id: 'cell-000001-000001',
                      row: 0,
                      column: 0,
                      rowSpan: 1,
                      columnSpan: 1,
                      text: '42',
                      columnHeader: false,
                      rowHeader: false,
                      rowSection: false,
                      confidence: null,
                      locations: [],
                    },
                  ],
                },
              ],
            },
            metadata: {
              provider: 'docling-serve',
              model: 'docling-standard-pipeline',
              version: '2.0',
            },
          };
        },
      }),
    },
    output.output,
    { PA_DOCLING_ORIGIN: 'http://127.0.0.1:9502' },
  );

  assert.equal(observedRequest.classification, 'family_sensitive');
  assert.equal(observedRequest.source.kind, 'inline_pdf');
  assert.equal(observedRequest.source.mimeType, 'application/pdf');
  assert.equal(
    observedRequest.source.bytes.every((byte) => byte === 0),
    true,
  );
  const summary = JSON.parse(output.value());
  assert.deepEqual(summary, {
    status: 'ok',
    schemaVersion: '1',
    provider: 'docling-serve',
    model: 'docling-standard-pipeline',
    providerVersion: '2.0',
    mimeType: 'application/pdf',
    byteLength: original.byteLength,
    pageCount: 1,
    elementCount: 2,
    textElementCount: 1,
    tableCount: 1,
    tableCellCount: 1,
    textCharacterCount: 23,
  });
  assert.doesNotMatch(output.value(), /synthetic-private-value/u);
});

test('inspect rejects unsupported file names without reading the source', async () => {
  let read = false;
  await assert.rejects(
    runLocalDoclingCommand('inspect', ['/tmp/private.docx'], {
      fetch: async () => new globalThis.Response('{}'),
      readFile: async () => {
        read = true;
        return Buffer.alloc(0);
      },
      stat: async () => ({ isFile: () => true, size: 1 }),
      createProvider: () => ({ parse: async () => undefined }),
    }),
    (error) =>
      error instanceof LocalDoclingCommandError && error.code === 'LOCAL_DOCLING_SOURCE_INVALID',
  );
  assert.equal(read, false);
});

test('keeps Docling and the RawDocument bridge outside shared packages and synthetic entry points', async () => {
  const pilotSource = resolve(REPOSITORY_ROOT, 'apps/pilot-api/src');
  const syntheticSources = (await readdir(pilotSource))
    .filter((name) => /^(?:synthetic-.*|exact-composition)\.ts$/u.test(name))
    .map((name) => resolve(pilotSource, name));
  const discovered = (
    await Promise.all(
      RESTRICTED_COMPOSITION_ROOTS.map(async (root) =>
        collectCompositionSources(resolve(REPOSITORY_ROOT, root)),
      ),
    )
  )
    .flat()
    .concat(syntheticSources)
    .sort();
  const violations = [];

  for (const path of discovered) {
    const repositoryPath = relative(REPOSITORY_ROOT, path);
    if (isTestSource(repositoryPath)) continue;
    const source = await readFile(path, 'utf8');
    const references =
      extname(path) === '.html'
        ? htmlBoundaryReferences(source)
        : scriptBoundaryReferences(path, source);
    if (references.length > 0) violations.push({ path: repositoryPath, references });
  }

  assert.deepEqual(violations, []);
});

async function collectCompositionSources(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectCompositionSources(path)));
      continue;
    }
    if (entry.isFile() && ['.html', '.js', '.ts'].includes(extname(entry.name))) files.push(path);
  }
  return files;
}

function isTestSource(path) {
  return /(?:^|\.)test\.[cm]?[jt]s$/u.test(path);
}

function htmlBoundaryReferences(source) {
  return RAW_DOCUMENT_STRING_REFERENCE.test(source) ? ['document-boundary-reference'] : [];
}

function scriptBoundaryReferences(path, source) {
  const sourceFile = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    extname(path) === '.ts' ? ts.ScriptKind.TS : ts.ScriptKind.JS,
  );
  const references = new Set();
  const relativePath = relative(REPOSITORY_ROOT, path);
  const visit = (node) => {
    // Deployment config names the loopback service without importing any OCR implementation.
    const configToken =
      (ts.isIdentifier(node) || ts.isStringLiteral(node)) &&
      ((relativePath === 'packages/config/src/server-config.ts' &&
        node.text === 'PA_DOCLING_ORIGIN') ||
        (relativePath === 'packages/config/src/sidecar-endpoints.ts' &&
          ['docling', 'PA_DOCLING_ORIGIN'].includes(node.text)));
    if (configToken) return;
    if (ts.isIdentifier(node) && RAW_DOCUMENT_IDENTIFIER_REFERENCE.test(node.text)) {
      references.add(node.text);
    }
    if (
      (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      RAW_DOCUMENT_STRING_REFERENCE.test(node.text)
    ) {
      references.add('document-boundary-string');
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...references].sort();
}

function syntheticCanaryResult(byteLength) {
  return {
    document: {
      schemaVersion: '1',
      source: { mimeType: 'image/png', byteLength },
      text: 'synthetic-canary-content',
      pages: [{ number: 1, width: 1_100, height: 520, unit: 'pixel' }],
      elements: [
        {
          id: 'text-000001',
          kind: 'text',
          role: 'paragraph',
          text: 'synthetic-canary-content',
          confidence: null,
          locations: [],
        },
      ],
    },
    metadata: {
      provider: 'docling-serve',
      model: 'docling-standard-pipeline',
      version: '1.32.0',
    },
  };
}

function escapeRegExp(value) {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function decodePngChunks(bytes) {
  const buffer = Buffer.from(bytes);
  const chunks = [];
  let offset = 8;
  while (offset < buffer.byteLength) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    chunks.push({ type, data: buffer.subarray(dataStart, dataStart + length) });
    offset = dataStart + length + 4;
  }
  assert.equal(offset, buffer.byteLength);
  return chunks;
}
