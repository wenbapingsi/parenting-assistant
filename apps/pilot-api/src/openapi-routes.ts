import { isDeepStrictEqual } from 'node:util';
import { MACOS_VISION_OCR_CAPABILITIES } from '@parenting-assistant/providers';
import Fastify, { type FastifySchema, type HTTPMethods } from 'fastify';

import type { LocalAlphaProviderAdmin } from './local-provider-admin.js';
import type { ValidLocalPilotAppComposition } from './routes/composition.js';
import { registerPilotV1Routes } from './routes/register-v1.js';

const features = ['admin', 'ocr', 'quick-login'] as const;
type Feature = (typeof features)[number];
type Profile = 'alpha' | 'synthetic';
type Registration = {
  method: HTTPMethods;
  url: string;
  schema: FastifySchema;
};
export type OpenApiRoute = Registration & {
  profiles: Profile[];
  requires: Feature[];
  configuredWeb: boolean;
};

function unavailable(): never {
  throw new Error('OpenAPI generation must not access a runtime service');
}

type CopySchema = (schema: FastifySchema) => FastifySchema;

// Only registration runs. No listener, session, DB, credential or provider is needed.
// Keep this module outside the live kernel's import graph.
async function capture(
  copySchema: CopySchema,
  profile: Profile,
  disabled?: Feature,
  configuredWeb = false,
) {
  const app = Fastify({ exposeHeadRoutes: false });
  // Closing a Fastify instance boots its compilers. In this recorder, skip them so
  // fast-json-stringify cannot reorder nullable types in shared runtime schemas.
  app.setSerializerCompiler(() => unavailable);
  app.setValidatorCompiler(() => unavailable);
  const registrations = new Map<string, Registration>();
  app.addHook('onRoute', ({ method, url: registered, schema }) => {
    if (!registered.startsWith('/pilot/v1/') || !schema) {
      throw new Error(`Expected a versioned route and schema: ${registered}`);
    }
    const url = registered.slice('/pilot'.length);
    for (const verb of Array.isArray(method) ? method : [method]) {
      const key = `${verb} ${url}`;
      if (registrations.has(key)) throw new Error(`Duplicate route: ${key}`);
      registrations.set(key, { method: verb, url, schema: copySchema(schema) });
    }
  });
  const turns = {
    store: unavailable,
    findExact: unavailable,
    storeFirst: unavailable,
    storeContinuation: unavailable,
    listConversations: unavailable,
    getConversation: unavailable,
    getConversationFirstTurn: unavailable,
    getConversationDetail: unavailable,
    setTurnFeedback: unavailable,
    deleteConversation: unavailable,
  };
  const passkeyOrigin = new URL('https://contract.example');
  const composition = {
    turns,
    runtimeDatabase: {},
    ...(configuredWeb && {
      webAuthDeployment: { origin: passkeyOrigin.origin, rpId: passkeyOrigin.hostname },
    }),
  } as unknown as ValidLocalPilotAppComposition;
  try {
    registerPilotV1Routes(app, composition, {
      syntheticHttps: profile === 'synthetic',
      realTextAlpha: profile === 'alpha',
      passkeyOrigin,
      quickLoginEnabled: disabled !== 'quick-login',
      healthAnswersEnabled: false,
      ...(disabled !== 'admin' &&
        profile === 'alpha' && { providerAdmin: {} as LocalAlphaProviderAdmin }),
      ...(disabled !== 'ocr' &&
        profile === 'alpha' && {
          ocrProvider: {
            provider: 'contract-ocr',
            approvedForSensitiveData: false,
            capabilities: MACOS_VISION_OCR_CAPABILITIES,
            recognize: unavailable,
          },
        }),
    });
    return registrations;
  } finally {
    await app.close();
  }
}

function mergeProfileSchemas(
  key: string,
  first: FastifySchema,
  second: FastifySchema,
): FastifySchema {
  const { response: firstResponses, ...firstRequest } = first;
  const { response: secondResponses, ...secondRequest } = second;
  if (!isDeepStrictEqual(firstRequest, secondRequest)) {
    throw new Error(`Request schemas differ across profiles: ${key}`);
  }
  const response: Record<string, unknown> = Object.fromEntries([
    ...Object.entries(firstResponses ?? {}),
    ...Object.entries(secondResponses ?? {}),
  ]);
  for (const [code, shape] of Object.entries(firstResponses ?? {})) {
    const other = (secondResponses as Record<string, unknown> | undefined)?.[code];
    if (other !== undefined && !isDeepStrictEqual(shape, other)) {
      response[code] = { anyOf: [shape, other] };
    }
  }
  return { ...firstRequest, response };
}

/** Versioned routes as registered, including optional features and synthetic-only endpoints. */
export async function collectOpenApiRoutes(
  copySchema: CopySchema = structuredClone,
): Promise<OpenApiRoute[]> {
  const alpha = await capture(copySchema, 'alpha');
  const synthetic = await capture(copySchema, 'synthetic');
  const web = await capture(copySchema, 'alpha', undefined, true);
  // A future mutually exclusive operation or schema must not disappear from the export.
  function verifySubset(variant: Map<string, Registration>, name: string) {
    for (const [key, route] of variant) {
      if (!isDeepStrictEqual(route.schema, alpha.get(key)?.schema)) {
        throw new Error(`Unrepresented ${name} route or schema: ${key}`);
      }
    }
  }
  verifySubset(web, 'configured Web');
  const required = new Map<string, Feature[]>();
  for (const feature of features) {
    const without = await capture(copySchema, 'alpha', feature);
    verifySubset(without, 'Alpha without ' + feature);
    for (const key of alpha.keys()) {
      if (!without.has(key)) required.set(key, [...(required.get(key) ?? []), feature]);
    }
  }
  const routes = new Map<string, OpenApiRoute>();
  for (const [key, route] of alpha) {
    routes.set(key, {
      ...route,
      profiles: ['alpha'],
      requires: required.get(key) ?? [],
      configuredWeb: web.has(key),
    });
  }
  for (const [key, route] of synthetic) {
    const previous = routes.get(key);
    if (previous) {
      previous.profiles.push('synthetic');
      previous.schema = mergeProfileSchemas(key, previous.schema, route.schema);
    } else {
      routes.set(key, { ...route, profiles: ['synthetic'], requires: [], configuredWeb: false });
    }
  }
  return [...routes.values()];
}
