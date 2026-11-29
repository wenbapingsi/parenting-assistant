import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import swagger from '@fastify/swagger';
import { PilotApiErrorCodeSchema } from '@parenting-assistant/contracts';
import Fastify from 'fastify';
import { createConfig, lintFromString } from '@redocly/openapi-core';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';
import openapiTS, { astToString, COMMENT_HEADER } from 'openapi-typescript';
import ts from 'typescript';

import { errorResponseSchemas } from '../apps/pilot-api/dist/http/schema.js';
import { collectOpenApiRoutes } from '../apps/pilot-api/dist/openapi-routes.js';
import { createBusinessSchemaRegistry } from './openapi-business-schemas.mjs';
import {
  applyHttpContract,
  describeConversationStream,
  httpComponents,
  transportDescription,
} from './openapi-http.mjs';

const version = '3.1.0';
const errorResponseRef = { $ref: '#/components/responses/PilotError' };

function sharedComponents() {
  // The HTTP envelope is the one serialized by Fastify. F3 maintains its error codes in Zod.
  const { schema } = jsonSchemaTransform({
    openapiObject: { openapi: version },
    schema: { response: { 400: PilotApiErrorCodeSchema } },
    url: '',
  });
  const envelope = errorResponseSchemas[400];
  return {
    ...httpComponents,
    schemas: {
      ...httpComponents.schemas,
      PilotErrorCode: schema.response[400],
      PilotError: {
        ...envelope,
        properties: {
          ...envelope.properties,
          code: { $ref: '#/components/schemas/PilotErrorCode' },
        },
      },
    },
    responses: {
      ...httpComponents.responses,
      PilotError: {
        description: 'Request failed. Use requestId to correlate the error.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/PilotError' } } },
      },
    },
  };
}

function canonicalPath(url) {
  return url.replace(/\/:([A-Za-z0-9_]+)/gu, '/{$1}');
}

// Fastify validates JSON Schema draft-07 tuples; OpenAPI 3.1 uses the 2020-12 dialect.
function normalizeSchemaDialect(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'array' && Array.isArray(node.items)) {
    node.prefixItems = node.items;
    node.items = node.additionalItems ?? true;
    delete node.additionalItems;
  }
  // A bare required-only anyOf branch becomes unknown in generated clients. Distribute
  // the surrounding object constraints into the alternatives to preserve the wire contract.
  if (
    node.type === 'object' &&
    Array.isArray(node.anyOf) &&
    node.anyOf.every((branch) => Object.keys(branch).length === 1 && Array.isArray(branch.required))
  ) {
    const { anyOf, ...base } = node;
    for (const key of Object.keys(base)) delete node[key];
    node.anyOf = anyOf.map((branch) => ({
      ...base,
      required: [...new Set([...(base.required ?? []), ...branch.required])],
    }));
  }
  for (const child of Object.values(node)) normalizeSchemaDialect(child);
}

export async function buildDocument(routes, definitions = new Map()) {
  // Only the Swagger recorder sees these registrations. Never boot a listening Web runtime.
  const recorder = Fastify({ exposeHeadRoutes: false });
  try {
    await recorder.register(swagger, {
      refResolver: {
        buildLocalReference: (schema, _base, _fragment, index) =>
          definitions.has(schema.$id) ? schema.$id : 'def-' + index,
      },
      openapi: {
        openapi: version,
        info: { title: 'Parenting Assistant API', version: '1', description: transportDescription },
      },
    });
    const shared = sharedComponents();
    for (const name of [...definitions.keys()].sort()) {
      if (Object.hasOwn(shared.schemas, name))
        throw new Error('Duplicate OpenAPI component: ' + name);
      recorder.addSchema(definitions.get(name));
    }
    const seen = new Set();
    for (const { method, url, schema } of routes) {
      const key = method + ' ' + canonicalPath(url);
      if (seen.has(key)) throw new Error('Duplicate API operation: ' + key);
      seen.add(key);
      // Mid-segment colons in catalog actions are literal public URL characters.
      // Escape them for the Swagger plugin without changing any served route.
      recorder.route({
        method,
        url: url.replace(/([^/:]):/gu, '$1::'),
        config: { swaggerTransform: () => ({ schema: globalThis.structuredClone(schema) }) },
        handler: () => {
          throw new Error('Documentation only');
        },
      });
    }
    await recorder.ready();
    const document = recorder.swagger();
    document.components = {
      ...document.components,
      ...shared,
      schemas: { ...document.components.schemas, ...shared.schemas },
    };
    for (const registration of routes) {
      const { method, url, profiles, requires, configuredWeb } = registration;
      const path = canonicalPath(url);
      const operation = document.paths[path]?.[method.toLowerCase()];
      if (!operation) throw new Error('Missing API operation: ' + method + ' ' + path);
      operation['x-runtime-profiles'] = profiles;
      operation['x-required-features'] = requires;
      operation['x-configured-web'] = configuredWeb;
      for (const [status, response] of Object.entries(operation.responses)) {
        if (
          Number(status) >= 400 &&
          isDeepStrictEqual(
            response.content?.['application/json']?.schema,
            errorResponseSchemas[400],
          )
        ) {
          operation.responses[status] = errorResponseRef;
        }
      }
      applyHttpContract(operation, method, path);
      describeConversationStream(operation, document.components.schemas);
      if (!Object.keys(operation.responses).some((code) => /^2[0-9]{2}$/u.test(code))) {
        throw new Error('Missing success response: ' + method + ' ' + path);
      }
    }
    // Adding a new route should produce a localized diff, independent of module registration order.
    document.paths = Object.fromEntries(
      Object.entries(document.paths).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    normalizeSchemaDialect(document.paths);
    normalizeSchemaDialect(document.components.schemas);
    return document;
  } finally {
    await recorder.close();
  }
}

export async function generateFiles() {
  const registry = createBusinessSchemaRegistry();
  const routes = await collectOpenApiRoutes(registry.copyWithReferences);
  const document = await buildDocument(routes, registry.definitions);
  const json = JSON.stringify(document, null, 2) + '\n';
  const config = await createConfig({
    rules: {
      struct: 'error',
      'no-unresolved-refs': 'error',
      'path-parameters-defined': 'error',
      'operation-parameters-unique': 'error',
    },
  });
  const issues = await lintFromString({
    source: json,
    absoluteRef: 'openapi/openapi.json',
    config,
  });
  if (issues.length) {
    throw new Error(
      issues.map((issue) => issue.location[0]?.pointer + ' ' + issue.message).join('\n'),
    );
  }
  const types = await openapiTS(document, {
    alphabetize: true,
    transform(schema) {
      if (schema.type === 'string' && schema.format === 'binary')
        return ts.factory.createTypeReferenceNode('Blob');
    },
  });
  return {
    'openapi.json': json,
    'client.d.ts': COMMENT_HEADER + astToString(types),
  };
}

export async function syncFiles(directory, files, mode) {
  const manifest = Object.fromEntries(
    Object.entries(files).map(([name, contents]) => [
      name,
      createHash('sha256').update(contents).digest('hex'),
    ]),
  );
  const manifestFile = new URL('manifest.json', directory);
  if (mode === 'generate') {
    await mkdir(directory, { recursive: true });
    for (const [name, contents] of Object.entries(files))
      await writeFile(new URL(name, directory), contents);
    await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    return;
  }
  if (mode !== 'check') throw new Error('Use generate or check');
  const pinned = JSON.parse(await readFile(manifestFile, 'utf8'));
  if (!isDeepStrictEqual(pinned, manifest))
    throw new Error(
      'API contract changed. Run npm run openapi:generate and review openapi/manifest.json.',
    );
  // On a fresh checkout the two review artifacts can be materialized from the revision.
  // Also detect stale files when a developer already has a generated copy.
  for (const [name, contents] of Object.entries(files)) {
    let actual;
    try {
      actual = await readFile(new URL(name, directory), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (actual !== undefined && actual !== contents)
      throw new Error('Run npm run openapi:generate to refresh ' + name);
  }
}

if (import.meta.main) {
  await syncFiles(new URL('../openapi/', import.meta.url), await generateFiles(), process.argv[2]);
}
