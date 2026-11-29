import { once } from 'node:events';
import { createServer } from 'node:http';
import { parseSidecarEndpoints } from '@parenting-assistant/config/sidecar-endpoints';
import { describe, expect, it, vi } from 'vitest';

import { probeLocalRuntimeDependencies } from './local-runtime-dependency-status.js';

describe('local runtime dependency status', () => {
  it('probes only fixed loopback endpoints and returns a bounded public status', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));

    const status = await probeLocalRuntimeDependencies({
      fetch: fetcher,
      now: () => new Date('2026-10-09T08:00:00.000Z'),
    });

    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:3001/api/ping',
      'http://127.0.0.1:5002/ready',
    ]);
    for (const [, init] of fetcher.mock.calls) {
      expect(init).toMatchObject({
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
    expect(status).toEqual({
      schemaVersion: '1',
      checkedAt: '2026-10-09T08:00:00.000Z',
      services: [
        {
          id: 'alpha_web',
          label: 'Alpha Web',
          status: 'ready',
          endpoint: 'https://127.0.0.1:3444',
          optional: false,
        },
        {
          id: 'anythingllm',
          label: 'AnythingLLM',
          status: 'ready',
          endpoint: 'http://127.0.0.1:3001',
          optional: true,
        },
        {
          id: 'docling',
          label: 'Docling',
          status: 'ready',
          endpoint: 'http://127.0.0.1:5002',
          optional: true,
        },
      ],
    });
  });

  it('fetches fixed readiness paths on the configured local listeners', async () => {
    const paths: string[] = [];
    const start = async (id: string) => {
      const server = createServer((request, response) => {
        paths.push(id + ' ' + request.method + ' ' + request.url);
        response.writeHead(204).end();
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      return server;
    };
    await using knowledge = await start('knowledge');
    await using ocr = await start('ocr');
    const origin = (server: typeof ocr) => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
      return 'http://127.0.0.1:' + address.port;
    };
    const sidecarEndpoints = parseSidecarEndpoints({
      PA_DOCLING_ORIGIN: origin(ocr),
      PA_ANYTHINGLLM_ORIGIN: origin(knowledge),
    });

    const { services } = await probeLocalRuntimeDependencies({ sidecarEndpoints });
    expect(paths.sort()).toEqual(['knowledge GET /api/ping', 'ocr GET /ready']);
    expect(services.slice(1).map(({ endpoint, status }) => [endpoint, status])).toEqual([
      [origin(knowledge), 'ready'],
      [origin(ocr), 'ready'],
    ]);
  });

  it('maps rejected and non-success probes to unavailable without exposing details', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('private connection detail'))
      .mockResolvedValueOnce(new Response('{}', { status: 503 }));

    const status = await probeLocalRuntimeDependencies({ fetch: fetcher });

    expect(status.services.map(({ status: state }) => state)).toEqual([
      'ready',
      'unavailable',
      'unavailable',
    ]);
    expect(JSON.stringify(status)).not.toContain('private connection detail');
  });

  it('propagates operation cancellation', async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled');
    controller.abort(reason);

    await expect(probeLocalRuntimeDependencies({ signal: controller.signal })).rejects.toBe(reason);
  });
});
