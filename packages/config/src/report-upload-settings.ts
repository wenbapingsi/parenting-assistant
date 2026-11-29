import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { z } from 'zod';

const settings = z.strictObject({
  root: z.string(),
  namespaceId: z.uuidv4(),
  publicOrigin: z.string(),
  webOrigin: z.string(),
  listenPort: z.int().min(1).max(65535),
  signingKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
function invalid(): never {
  throw new Error('REPORT_UPLOAD_CONFIG_INVALID');
}
export function separateUploadRoot(root: string, others: readonly string[]) {
  for (const other of others)
    if (root === other || root.startsWith(other + sep) || other.startsWith(root + sep)) invalid();
}
export async function readReportUploadSettings(path: string) {
  try {
    if (!isAbsolute(path) || path !== resolve(path) || (await realpath(path)) !== path) invalid();
    const dir = await lstat(dirname(path));
    if (!dir.isDirectory() || dir.uid !== process.geteuid?.() || (dir.mode & 0o7777) !== 0o700)
      invalid();
    const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const st = await fd.stat();
      if (
        !st.isFile() ||
        st.nlink !== 1 ||
        st.uid !== dir.uid ||
        (st.mode & 0o7777) !== 0o600 ||
        st.size > 8192
      )
        invalid();
      const cfg = settings.parse(JSON.parse(await fd.readFile('utf8')));
      const stage = await lstat(cfg.root);
      if (
        !isAbsolute(cfg.root) ||
        cfg.root !== (await realpath(cfg.root)) ||
        !stage.isDirectory() ||
        (stage.mode & 0o7777) !== 0o700 ||
        stage.uid !== dir.uid
      )
        invalid();
      separateUploadRoot(cfg.root, [dirname(path)]);
      for (const value of [cfg.publicOrigin, cfg.webOrigin]) {
        const url = new URL(value);
        if (
          url.origin !== value ||
          (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
        )
          invalid();
      }
      const signingKey = Buffer.from(cfg.signingKey, 'base64url');
      if (signingKey.toString('base64url') !== cfg.signingKey || cfg.publicOrigin === cfg.webOrigin)
        invalid();
      return { ...cfg, signingKey, controlOrigin: 'http://127.0.0.1:' + cfg.listenPort };
    } finally {
      await fd.close();
    }
  } catch {
    return invalid();
  }
}
