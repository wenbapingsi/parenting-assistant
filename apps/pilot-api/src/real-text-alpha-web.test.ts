import helmet from '@fastify/helmet';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import {
  isExactLocalRealTextAlphaWebFetch,
  localRealTextAlphaWebResource,
} from './browser-shell-boundary.js';
import { rewritePilotApiUrl } from './http/api-path.js';
import { registerLocalPilotRealTextAlphaWeb } from './real-text-alpha-web.js';

describe('local real-text Alpha HTTPS browser shell', () => {
  it('loads and serves only the code-owned static resources', async () => {
    const app = Fastify({ logger: false, exposeHeadRoutes: false, rewriteUrl: rewritePilotApiUrl });
    app.setNotFoundHandler(async (_request, reply) => reply.status(404).send({ code: 'missing' }));
    await registerLocalPilotRealTextAlphaWeb(app);

    const document = await app.inject({ method: 'GET', url: '/' });
    const stylesheet = await app.inject({ method: 'GET', url: '/assets/styles.css' });
    const script = await app.inject({ method: 'GET', url: '/app.js' });
    const favicon = await app.inject({ method: 'GET', url: '/favicon.ico' });
    const head = await app.inject({ method: 'HEAD', url: '/' });

    expect(document.statusCode).toBe(200);
    expect(document.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(document.body).toContain('<meta name="conversation-stream-enabled" content="false" />');
    expect(document.body).toContain('<script src="/conversation-transport.js" defer></script>');
    expect(stylesheet.statusCode).toBe(200);
    expect(stylesheet.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(stylesheet.body.length).toBeGreaterThan(0);
    expect(script.statusCode).toBe(200);
    expect(script.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(script.body.length).toBeGreaterThan(0);
    for (const path of [
      '/report-upload.js',
      '/report-review-form.js',
      '/conversation-transport.js',
    ]) {
      expect((await app.inject({ method: 'GET', url: path })).headers['content-type']).toBe(
        'text/javascript; charset=utf-8',
      );
      expect(localRealTextAlphaWebResource('GET', path + '?v=1')).toBeUndefined();
    }
    for (const url of [
      '/v1/app.js',
      '/v1/report-upload.js',
      '/v1/report-review-form.js',
      '/v1/conversation-transport.js',
      '/v1/assets/styles.css',
      '/v1/',
    ]) {
      const missing = await app.inject({ method: 'GET', url });
      expect(missing.statusCode).toBe(404);
    }
    expect(favicon.statusCode).toBe(404);
    expect(head.statusCode).toBe(404);
    await app.close();
  });

  it('limits browser PUT connections to the configured gateway while preserving the default shell policy', async () => {
    for (const origin of [undefined, 'https://upload.example.test:8443']) {
      const app = Fastify({ logger: false });
      try {
        await app.register(helmet);
        await registerLocalPilotRealTextAlphaWeb(app, origin, true);
        const res = await app.inject('/');
        expect(res.body).toContain('<meta name="conversation-stream-enabled" content="true" />');
        const transport = await app.inject('/conversation-transport.js');
        expect(transport.statusCode).toBe(200);
        expect(transport.headers['cache-control']).toContain('no-store');
        const policy = res.headers['content-security-policy'];
        expect(policy).toMatch(/script-src 'self'/u);
        expect(res.body).toContain(
          '<meta name="report-upload-origin" content="' + (origin ?? '') + '" />',
        );
        if (origin)
          expect(String(policy).split(';')).toContain("connect-src 'self' " + origin + '/put/');
        else expect(policy).not.toContain('connect-src');
        const script = await app.inject('/report-upload.js');
        expect(script.headers['content-security-policy']).not.toContain('connect-src');
      } finally {
        await app.close();
      }
    }
    await expect(
      registerLocalPilotRealTextAlphaWeb(Fastify(), 'https://*.example.test'),
    ).rejects.toThrow();
  });

  it('separates top-level navigation from exact same-origin subresource metadata', () => {
    const document = localRealTextAlphaWebResource('GET', '/');
    const style = localRealTextAlphaWebResource('GET', '/assets/styles.css');
    const script = localRealTextAlphaWebResource('GET', '/app.js');
    if (document === undefined || style === undefined || script === undefined) {
      throw new Error('Expected exact browser resources');
    }

    expect(
      isExactLocalRealTextAlphaWebFetch(document, {
        origins: [],
        sites: ['none'],
        modes: ['navigate'],
        destinations: ['document'],
      }),
    ).toBe(true);
    expect(
      isExactLocalRealTextAlphaWebFetch(document, {
        origins: [],
        sites: ['same-origin'],
        modes: ['navigate'],
        destinations: ['document'],
      }),
    ).toBe(true);
    expect(
      isExactLocalRealTextAlphaWebFetch(document, {
        origins: [],
        sites: ['cross-site'],
        modes: ['navigate'],
        destinations: ['document'],
      }),
    ).toBe(true);
    expect(
      isExactLocalRealTextAlphaWebFetch(style, {
        origins: [],
        sites: ['same-origin'],
        modes: ['no-cors'],
        destinations: ['style'],
      }),
    ).toBe(true);
    expect(
      isExactLocalRealTextAlphaWebFetch(script, {
        origins: [],
        sites: ['same-origin'],
        modes: ['no-cors'],
        destinations: ['script'],
      }),
    ).toBe(true);

    for (const metadata of [
      {
        origins: ['https://127.0.0.1:3444'],
        sites: ['cross-site'],
        modes: ['navigate'],
        destinations: ['document'],
      },
      { origins: [], sites: ['same-site'], modes: ['navigate'], destinations: ['document'] },
      { origins: [], sites: ['cross-site'], modes: ['cors'], destinations: ['document'] },
      { origins: [], sites: ['cross-site'], modes: ['navigate'], destinations: ['empty'] },
      { origins: [], sites: ['cross-site'], modes: ['navigate'], destinations: ['iframe'] },
      { origins: [], sites: ['same-origin'], modes: ['cors'], destinations: ['empty'] },
      {
        origins: [],
        sites: ['same-origin', 'same-origin'],
        modes: ['navigate'],
        destinations: ['document'],
      },
    ]) {
      expect(isExactLocalRealTextAlphaWebFetch(document, metadata)).toBe(false);
    }
    expect(
      isExactLocalRealTextAlphaWebFetch(style, {
        origins: [],
        sites: ['cross-site'],
        modes: ['no-cors'],
        destinations: ['style'],
      }),
    ).toBe(false);
    expect(
      isExactLocalRealTextAlphaWebFetch(script, {
        origins: [],
        sites: ['cross-site'],
        modes: ['no-cors'],
        destinations: ['script'],
      }),
    ).toBe(false);
    expect(localRealTextAlphaWebResource('GET', '/?unexpected=1')).toBeUndefined();
    expect(localRealTextAlphaWebResource('GET', '/assets/styles.css?unexpected=1')).toBeUndefined();
    expect(localRealTextAlphaWebResource('GET', '/app.js?unexpected=1')).toBeUndefined();
    expect(localRealTextAlphaWebResource('HEAD', '/')).toBeUndefined();
    expect(localRealTextAlphaWebResource('GET', '/pilot/v1/auth/session')).toBeUndefined();
  });
});
