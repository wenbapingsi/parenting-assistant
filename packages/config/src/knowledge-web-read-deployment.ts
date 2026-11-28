import { isAbsolute, resolve } from 'node:path';

type KnowledgeWebReadEnvironment = Readonly<{
  PA_KNOWLEDGE_READ_MODE?: string | undefined;
  PA_KNOWLEDGE_READ_SOCKET?: string | undefined;
  PA_KNOWLEDGE_READ_CATALOG_ID?: string | undefined;
  PA_KNOWLEDGE_READ_REVISION?: string | undefined;
}>;

export type KnowledgeWebReadBinding = Readonly<{
  socketPath: string;
  catalogId: string;
  expectedRevision: number;
  access?: 'drafts' | 'publish';
}>;

export function assertKnowledgeWebBinding(binding: KnowledgeWebReadBinding): void {
  if (
    !binding ||
    typeof binding.socketPath !== 'string' ||
    !isAbsolute(binding.socketPath) ||
    resolve(binding.socketPath) !== binding.socketPath ||
    binding.socketPath === '/' ||
    /\p{Cc}/u.test(binding.socketPath) ||
    Buffer.byteLength(binding.socketPath) > 103 ||
    typeof binding.catalogId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      binding.catalogId,
    ) ||
    !Number.isSafeInteger(binding.expectedRevision) ||
    binding.expectedRevision < 0 ||
    (binding.access !== undefined && binding.access !== 'drafts' && binding.access !== 'publish')
  )
    throw new TypeError('Invalid knowledge catalog reader binding');
}

export function parseKnowledgeWebReadDeployment(environment: KnowledgeWebReadEnvironment) {
  const {
    PA_KNOWLEDGE_READ_MODE: mode,
    PA_KNOWLEDGE_READ_SOCKET: socketPath,
    PA_KNOWLEDGE_READ_CATALOG_ID: catalogId,
    PA_KNOWLEDGE_READ_REVISION: revision,
  } = environment;
  if (mode === 'file') return undefined;
  if ([mode, socketPath, catalogId, revision].every((value) => value === undefined))
    return undefined;
  if (
    (mode !== 'postgres-test' &&
      mode !== 'postgres-draft-test' &&
      mode !== 'postgres-publish-test') ||
    !socketPath ||
    !catalogId ||
    !revision ||
    !/^(0|[1-9]\d*)$/u.test(revision)
  )
    throw new TypeError('Invalid knowledge catalog reader binding');
  const binding: KnowledgeWebReadBinding = {
    socketPath,
    catalogId,
    expectedRevision: Number(revision),
    ...(mode === 'postgres-draft-test' && { access: 'drafts' }),
    ...(mode === 'postgres-publish-test' && { access: 'publish' }),
  };
  assertKnowledgeWebBinding(binding);
  return Object.freeze(binding);
}
