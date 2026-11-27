import { readFile } from 'node:fs/promises';

import type { FastifyInstance, FastifyReply } from 'fastify';

import { LOCAL_REAL_TEXT_ALPHA_WEB_PATHS } from './browser-shell-boundary.js';

const PUBLIC_ROOT = new URL('../public/real-text-alpha/', import.meta.url);
const MAX_DOCUMENT_BYTES = 192 * 1_024;
const MAX_STYLESHEET_BYTES = 256 * 1_024;
// The reviewed, code-owned management console remains one no-build script.
// Keep a narrow headroom above the current asset while retaining a startup
// fail-closed bound against accidental bundling or generated payloads.
export const LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES = 912 * 1_024;

type LoadedAsset = Readonly<{
  content: string;
  contentType: string;
}>;

/**
 * Loads the exact code-owned UI files before the application can start, then
 * serves the immutable in-memory copies from the same loopback HTTPS origin as
 * the Alpha API. There is no runtime path lookup or user-controlled file name.
 */
export async function registerLocalPilotRealTextAlphaWeb(app: FastifyInstance): Promise<void> {
  const [document, stylesheet, script] = await Promise.all([
    loadAsset('index.html', 'text/html; charset=utf-8', MAX_DOCUMENT_BYTES),
    loadAsset('styles.css', 'text/css; charset=utf-8', MAX_STYLESHEET_BYTES),
    loadAsset('app.js', 'text/javascript; charset=utf-8', LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES),
  ]);

  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.document, async (_request, reply) =>
    sendAsset(reply, document),
  );
  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.style, async (_request, reply) =>
    sendAsset(reply, stylesheet),
  );
  app.get(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS.script, async (_request, reply) =>
    sendAsset(reply, script),
  );
}

async function loadAsset(
  fileName: 'index.html' | 'styles.css' | 'app.js',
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
