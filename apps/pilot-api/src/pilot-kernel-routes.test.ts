import { channel } from 'node:diagnostics_channel';
import { readFile } from 'node:fs/promises';

import { LocalPilotRuntimeDatabaseBundle } from '@parenting-assistant/db';
import { MacOsVisionOcrProvider } from '@parenting-assistant/providers';
import Fastify, { type FastifyInstance } from 'fastify';
import { expect, it, vi } from 'vitest';

import {
  buildLocalPilotApp,
  buildLocalPilotRealTextAlphaHttpsKernel,
  buildLocalPilotRealTextAlphaKernel,
  buildLocalPilotSyntheticHttpsApp,
} from './app.js';
import { collectOpenApiRoutes } from './openapi-routes.js';
import * as v1 from './routes/register-v1.js';
import { LocalAlphaProviderAdmin } from './local-provider-admin.js';
import type { LocalAlphaProviderVaultSnapshot } from './local-provider-vault.js';
import { DbBackedLocalPilotProofConsumer, HmacLocalPilotLoginProofCodec } from './login-proof.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';
import * as tlsHost from './synthetic-https-host.js';

type Mode = 'pilot' | 'synthetic-https' | 'alpha' | 'alpha-https';
type Feature = 'admin' | 'ocr' | 'quick-login';

function unavailable(): never {
  throw new Error('Route registration must not perform I/O');
}

function memoryProviderAdmin(): LocalAlphaProviderAdmin {
  const snapshot = (): LocalAlphaProviderVaultSnapshot => ({
    version: 1,
    selectedProvider: null,
    selectedDocumentParser: 'local_pipeline',
    providers: {},
  });
  return new LocalAlphaProviderAdmin({
    snapshot,
    load: unavailable,
    loadKnowledgeEngine: unavailable,
    loadGoogleBooks: unavailable,
    replace: unavailable,
    dispose: () => undefined,
    toJSON: snapshot,
    toString: () => 'in-memory test vault',
  });
}

async function routesFor(
  mode: Mode,
  enabled: readonly Feature[] = [],
  configuredWeb = false,
): Promise<string[]> {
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
  // Only the database identity check and the TLS host handoff need substitutes.
  // The public kernels register real Fastify routes; no handler receives a request.
  const database = {
    turns,
    dispose: async () => undefined,
  } as unknown as LocalPilotRuntimeDatabaseBundle;
  const brand = vi
    .spyOn(LocalPilotRuntimeDatabaseBundle, 'isRuntimeInstance')
    .mockImplementation((value): value is LocalPilotRuntimeDatabaseBundle => value === database);
  const audience = mode.startsWith('alpha') ? 'https://127.0.0.1:3444' : 'https://127.0.0.1:3443';
  const options = {
    runtimeDatabase: database,
    audience,
    ...(configuredWeb && {
      webAuthDeployment: { origin: 'https://family.example', rpId: 'family.example' },
    }),
    proofConsumer: new DbBackedLocalPilotProofConsumer({
      codec: new HmacLocalPilotLoginProofCodec({ signingKey: new Uint8Array(32).fill(1) }),
      runtimeDatabase: database,
    }),
    requestIdDeriver: new HmacLocalPilotRequestIdDeriver({
      derivationKey: new Uint8Array(32).fill(2),
    }),
    sessionCodec: new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(3),
      audience,
    }),
  };
  const routes: string[] = [];
  const initialization = channel('fastify.initialization');
  let app: FastifyInstance | undefined;
  const onInit = (message: unknown) => {
    app = (message as { fastify: FastifyInstance }).fastify;
    app.addHook('onRoute', ({ method, url }) => {
      for (const verb of Array.isArray(method) ? method : [method]) routes.push(`${verb} ${url}`);
    });
  };
  initialization.subscribe(onInit);
  const admin = enabled.includes('admin') ? memoryProviderAdmin() : undefined;
  const ocr = enabled.includes('ocr')
    ? new MacOsVisionOcrProvider({ client: { recognizeText: unavailable } })
    : undefined;
  try {
    let kernel: FastifyInstance;
    if (mode === 'pilot') kernel = await buildLocalPilotApp(options);
    else if (mode === 'alpha')
      kernel = await buildLocalPilotRealTextAlphaKernel(options, turns, admin, ocr);
    else {
      const server = Fastify({ exposeHeadRoutes: false });
      const host = { dispose: () => server.close() };
      const claim = vi
        .spyOn(
          tlsHost,
          mode === 'synthetic-https'
            ? 'claimExactLocalPilotSyntheticHttpsHost'
            : 'claimExactLocalPilotHttpsHost',
        )
        .mockImplementation((value) => (value === host ? server : undefined));
      try {
        kernel =
          mode === 'synthetic-https'
            ? await buildLocalPilotSyntheticHttpsApp(host, options)
            : await buildLocalPilotRealTextAlphaHttpsKernel(
                host,
                options,
                turns,
                admin,
                enabled.includes('quick-login'),
                ocr,
              );
      } finally {
        claim.mockRestore();
      }
    }
    expect(kernel).toBe(app);
    await kernel.ready();
    return routes;
  } finally {
    initialization.unsubscribe(onInit);
    brand.mockRestore();
    await app?.close();
  }
}

type RouteSnapshot = Readonly<{
  alpha: ReadonlyArray<readonly [route: string, ...requires: Feature[]]>;
  syntheticHttps: readonly string[];
  pilot: readonly string[];
}>;

it('preserves the ordered kernel routes and their registration conditions', async () => {
  // Keep the pre-refactor snapshot intact. B4 appends two probes in every kernel.
  const probes = ['GET /healthz', 'GET /readyz'];
  const snapshot = JSON.parse(
    await readFile(new URL('./fixtures/pilot-kernel-routes.json', import.meta.url), 'utf8'),
  ) as RouteSnapshot;

  expect(await routesFor('pilot')).toEqual([...snapshot.pilot, ...probes]);
  expect(await routesFor('synthetic-https')).toEqual([...snapshot.syntheticHttps, ...probes]);
  const profiles: Feature[][] = [
    [],
    ['admin'],
    ['ocr'],
    ['quick-login'],
    ['admin', 'ocr'],
    ['admin', 'quick-login'],
    ['ocr', 'quick-login'],
    ['admin', 'ocr', 'quick-login'],
  ];
  for (const enabled of profiles) {
    const expected = snapshot.alpha
      .filter(([, ...requires]) => requires.every((feature) => enabled.includes(feature)))
      .map(([route]) => route)
      .concat(probes);
    expect(await routesFor('alpha-https', enabled), `Alpha HTTPS: ${enabled.join(', ')}`).toEqual(
      expected,
    );
    if (!enabled.includes('quick-login')) {
      expect(await routesFor('alpha', enabled), `Unlistened Alpha: ${enabled.join(', ')}`).toEqual(
        expected,
      );
    }
  }
}, 30_000);

it('covers the versioned kernel snapshots and their feature gates in the offline contract', async () => {
  const snapshot = JSON.parse(
    await readFile(new URL('./fixtures/pilot-kernel-routes.json', import.meta.url), 'utf8'),
  ) as RouteSnapshot;
  const routes = await collectOpenApiRoutes();
  const registration = (route: (typeof routes)[number]) => route.method + ' /pilot' + route.url;
  expect(
    routes
      .filter((route) => route.profiles.includes('alpha'))
      .map((route) => [registration(route), ...route.requires]),
  ).toEqual(snapshot.alpha);
  expect(
    routes
      .filter((route) => route.profiles.includes('synthetic'))
      .map(registration)
      .sort(),
  ).toEqual([...snapshot.syntheticHttps].sort());
  const deployed = await routesFor('alpha-https', ['admin', 'ocr', 'quick-login'], true);
  expect(routes.filter((route) => route.configuredWeb).map(registration)).toEqual(
    deployed.filter((entry) => entry.includes('/pilot/v1/')),
  );
  expect(
    routes
      .filter((route) => !route.configuredWeb)
      .map(registration)
      .sort(),
  ).toEqual([
    'GET /pilot/v1/synthetic-readiness',
    'POST /pilot/v1/auth/local-identity-sessions',
    'POST /pilot/v1/auth/sessions',
  ]);

  const privateTurn = routes.find(
    (route) => route.method === 'POST' && route.url === '/v1/private-turns',
  );
  for (const status of ['200', '201']) {
    expect(privateTurn?.schema.response).toMatchObject({
      [status]: {
        anyOf: [
          { required: ['requestId', 'reply', 'replySource', 'createdAt', 'replayed'] },
          { required: ['requestId', 'createdAt', 'replayed'] },
        ],
      },
    });
  }
});

it('rejects a newly configured-Web-only operation until its availability is represented', async () => {
  const register = v1.registerPilotV1Routes;
  const spy = vi
    .spyOn(v1, 'registerPilotV1Routes')
    .mockImplementation((app, composition, options) => {
      register(app, composition, options);
      if (composition.webAuthDeployment) {
        app.get(
          '/pilot/v1/contract-test-only',
          { schema: { response: { 200: { type: 'string' } } } },
          unavailable,
        );
      }
    });
  try {
    await expect(collectOpenApiRoutes()).rejects.toThrow(
      'Unrepresented configured Web route or schema: GET /v1/contract-test-only',
    );
  } finally {
    spy.mockRestore();
  }
});
