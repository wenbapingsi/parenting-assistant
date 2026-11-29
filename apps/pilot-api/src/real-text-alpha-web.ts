import { readFile } from 'node:fs/promises';

import type { FastifyInstance, FastifyReply } from 'fastify';

import { LOCAL_REAL_TEXT_ALPHA_WEB_PATHS } from './browser-shell-boundary.js';

const PUBLIC_ROOT = new URL('../public/real-text-alpha/', import.meta.url);
const MAX_DOCUMENT_BYTES = 192 * 1_024;
const MAX_STYLESHEET_BYTES = 256 * 1_024;
// The main no-build console has a separate startup size bound from its small feature scripts.
// Keep a narrow headroom above the current asset while retaining a startup
// fail-closed bound against accidental bundling or generated payloads.
export const LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES = 944 * 1_024;

type LoadedAsset = Readonly<{
  content: string;
  contentType: string;
}>;

/**
 * Loads the exact code-owned UI files before the application can start, then
 * serves the immutable in-memory copies from the same loopback HTTPS origin as
 * the Alpha API. There is no runtime path lookup or user-controlled file name.
 */
export async function registerLocalPilotRealTextAlphaWeb(
  app: FastifyInstance,
  uploadOrigin?: string,
  conversationStreamEnabled = false,
): Promise<void> {
  if (uploadOrigin !== undefined) {
    const url = new URL(uploadOrigin);
    if (
      url.origin !== uploadOrigin ||
      !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/u.test(url.hostname) ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    ) {
      throw new Error('Invalid upload origin for browser shell');
    }
  }
  const [document, stylesheet, script, uploadScript, reviewScript, conversationScript] =
    await Promise.all([
      loadAsset('index.html', 'text/html; charset=utf-8', MAX_DOCUMENT_BYTES),
      loadAsset('styles.css', 'text/css; charset=utf-8', MAX_STYLESHEET_BYTES),
      loadAsset('app.js', 'text/javascript; charset=utf-8', LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES),
      loadAsset('report-upload.js', 'text/javascript; charset=utf-8', 24 * 1024),
      loadAsset('report-review-form.js', 'text/javascript; charset=utf-8', 48 * 1024),
      loadAsset('conversation-transport.js', 'text/javascript; charset=utf-8', 24 * 1024),
    ]);

  const marker = '<meta name="report-upload-origin" content="" />';
  if (uploadOrigin && !document.content.includes(marker))
    throw new Error('Missing upload origin marker');
  const streamMarker = '<meta name="conversation-stream-enabled" content="false" />';
  if (!document.content.includes(streamMarker))
    throw new Error('Missing conversation stream marker');
  const shell = {
    ...document,
    content: document.content
      .replace(
        marker,
        '<meta name="report-upload-origin" content="' + (uploadOrigin ?? '') + '" />',
      )
      .replace(
        streamMarker,
        '<meta name="conversation-stream-enabled" content="' + conversationStreamEnabled + '" />',
      ),
  };
  app.get(
    LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.document,
    uploadOrigin
      ? {
          helmet: {
            contentSecurityPolicy: {
              directives: { connectSrc: ["'self'", uploadOrigin + '/put/'] },
            },
          },
        }
      : {},
    async (_request, reply) => sendAsset(reply, shell),
  );
  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.style, async (_request, reply) =>
    sendAsset(reply, stylesheet),
  );
  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.script, async (_request, reply) =>
    sendAsset(reply, script),
  );
  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.uploadScript, async (_req, reply) =>
    sendAsset(reply, uploadScript),
  );
  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.reviewScript, async (_req, reply) =>
    sendAsset(reply, reviewScript),
  );
  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.conversationScript, async (_req, reply) =>
    sendAsset(reply, conversationScript),
  );
}

async function loadAsset(
  fileName:
    | 'index.html'
    | 'styles.css'
    | 'app.js'
    | 'report-upload.js'
    | 'report-review-form.js'
    | 'conversation-transport.js',
  contentType: string,
  maximumBytes: number,
): Promise<LoadedAsset> {
  const content = await readFile(new URL(fileName, PUBLIC_ROOT), 'utf8');
  const byteLength = Buffer.byteLength(content, 'utf8');
  if (byteLength < 1 || byteLength > maximumBytes) {
    throw new Error('Local real-text Alpha web asset is invalid');
  }
  return Object.freeze({ content, contentType });
}

function sendAsset(reply: FastifyReply, asset: LoadedAsset): FastifyReply {
  reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  reply.header('Pragma', 'no-cache');
  reply.header('Expires', '0');
  return reply.type(asset.contentType).send(asset.content);
}
