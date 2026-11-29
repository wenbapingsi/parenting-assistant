import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

import {
  DEFAULT_SIDECAR_ENDPOINTS,
  isSidecarOrigin,
} from '../packages/config/src/sidecar-endpoints.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CONTAINER_PORTS = Object.freeze({ docling: 5001, anythingllm: 3001 });

export async function runLocalSidecarCompose(service, args, origin, spawnDocker = spawn) {
  if (!Object.hasOwn(CONTAINER_PORTS, service) || !isSidecarOrigin(origin)) {
    throw new TypeError('Invalid local sidecar');
  }
  const file = resolve(ROOT, 'infra/compose', `docker-compose.local-${service}.yml`);
  const command = [
    'compose',
    '--project-name',
    `parenting-assistant-local-${service}-v1`,
    '--file',
    file,
  ];
  let override;
  if (args[0] === 'up' && origin !== DEFAULT_SIDECAR_ENDPOINTS[service]) {
    // Replace the entire published ports list. An ordinary merge would also publish the default port.
    const port = `${new URL(origin).host}:${CONTAINER_PORTS[service]}`;
    override = `services:\n  ${service}:\n    ports: !override\n      - '${port}'\n`;
    command.push('--file', '-');
  }
  await new Promise((accept, reject) => {
    const child = spawnDocker('docker', [...command, ...args], {
      cwd: ROOT,
      shell: false,
      stdio: [override ? 'pipe' : 'inherit', 'inherit', 'inherit'],
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0 && signal === null) accept();
      else reject(new Error('Local sidecar compose failed'));
    });
    if (override) {
      child.stdin.once('error', reject);
      child.stdin.end(override);
    }
  });
}
