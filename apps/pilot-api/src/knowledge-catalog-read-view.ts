import {
  allowsKnowledgeEngineTarget,
  knowledgeDocumentAliases,
  knowledgeBindingOrigin,
  listKnowledgeVersions,
  readKnowledgeSourceMaterial,
  resolveKnowledgeDocument,
  type LocalAlphaKnowledgeSourceCatalog,
  type StoredCatalog,
  type StoredSourceVersion,
} from './local-knowledge-source-catalog.js';

type ReadView = Pick<
  LocalAlphaKnowledgeSourceCatalog,
  | 'list'
  | 'catalogRevision'
  | 'governanceEnabled'
  | 'sourceMaterial'
  | 'resolvePublishedDocument'
  | 'allowsKnowledgeEngineTarget'
>;

// Callers supply a validated snapshot and the original reader bound to its storage.
export function createKnowledgeReadView(
  catalog: StoredCatalog,
  readOriginal: (source: StoredSourceVersion) => Promise<Uint8Array>,
): ReadView {
  return {
    list: () => listKnowledgeVersions(catalog),
    catalogRevision: () => catalog.catalogRevision,
    governanceEnabled: () => catalog.governanceEnabled,
    allowsKnowledgeEngineTarget: (engine, target, origin) =>
      allowsKnowledgeEngineTarget(catalog, engine, target, origin),
    sourceMaterial: (id) => readKnowledgeSourceMaterial(catalog, id, readOriginal),
    resolvePublishedDocument: (name, workspace, origin) =>
      resolveKnowledgeDocument(catalog, name, workspace, origin),
  };
}

function unusedName(prefix: string, names: ReadonlySet<string>): string {
  let index = 0;
  while (names.has(prefix + index)) index++;
  return prefix + index;
}

type CitationProbe = Readonly<{
  versionId: string;
  field: string;
  documentName: string;
  workspaceSlug: string;
  origin: string;
}>;

// Probe aliases present on either side, including old publications, pending attempts and drafts.
// The field is safe for diagnostic output. The actual lookup text and workspace stay in memory.
export function* knowledgeCitationProbes(
  fileCatalog: StoredCatalog,
  dbCatalog: StoredCatalog,
): Generator<CitationProbe> {
  const sources = [...fileCatalog.sources, ...dbCatalog.sources];
  const workspaces = new Set<string>();
  const names = new Set<string>();
  for (const source of sources) {
    const scope = source.engine?.workspaceSlug ?? source.publishAttempt?.workspaceSlug;
    if (scope !== undefined) workspaces.add(scope);
    for (const alias of Object.values(knowledgeDocumentAliases(source))) names.add(alias);
  }

  const outside = unusedName('pa-parity-workspace-', workspaces);
  const unknown = unusedName('pa-parity-document-', names);
  const [first = 'pa-parity-home', second = outside] = workspaces;
  const seen = new Set<string>();
  for (const source of sources) {
    const { versionId } = source;
    const origin = knowledgeBindingOrigin(source.engine ?? source.publishAttempt ?? {});
    const home = source.engine?.workspaceSlug ?? source.publishAttempt?.workspaceSlug ?? first;
    const targets = new Map([
      [home, ''],
      [outside, 'outsideWorkspace.'],
    ]);
    const other = first === home ? second : first;
    if (other !== home && other !== outside) targets.set(other, 'otherWorkspace.');
    const aliases = { ...knowledgeDocumentAliases(source), unknownDocument: unknown };
    for (const [workspaceSlug, prefix] of targets) {
      for (const [kind, documentName] of Object.entries(aliases)) {
        const field = 'citation.' + prefix + kind;
        const key = JSON.stringify([versionId, field, documentName, workspaceSlug, origin]);
        if (seen.has(key)) continue;
        seen.add(key);
        yield { versionId, field, documentName, workspaceSlug, origin };
      }
    }
  }
}
