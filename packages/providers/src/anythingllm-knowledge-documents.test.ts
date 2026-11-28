import { describe, expect, it, vi } from 'vitest';

import {
  AnythingLlmKnowledgeDocumentManager,
  AnythingLlmManagedDocumentAmbiguousError,
  DEFAULT_ANYTHINGLLM_ENDPOINT,
  ProviderOperationError,
  type AnythingLlmKnowledgeDocumentFetch,
  type AnythingLlmManagedDocumentInput,
} from './index.js';

const MANAGED_NAME = 'pakb-version-1.pdf-existing.json';
const MANAGED_TITLE = '[PAKB:version-1] 7岁以下儿童生长标准（2022）';
const MANAGED_LOCATION = `custom-documents/${MANAGED_NAME}`;

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function validWorkspaceResponse(): Response {
  return jsonResponse({
    workspaces: [{ name: 'Parenting standards', slug: 'parenting-standards' }],
  });
}

function emptyDocumentListResponse(): Response {
  return documentListResponse([]);
}

function documentListResponse(
  documents: readonly Readonly<{ name: string; title: string }>[],
): Response {
  return jsonResponse({
    folder: 'custom-documents',
    documents,
    totalCount: documents.length,
    hasMore: false,
    error: null,
  });
}

function workspaceDetailResponse(
  docpaths: readonly string[],
  slug = 'parenting-standards',
): Response {
  return jsonResponse({
    workspace: [
      {
        slug,
        documents: docpaths.map((docpath) => ({ docpath })),
      },
    ],
  });
}

function managedInput(
  overrides: Partial<AnythingLlmManagedDocumentInput> = {},
): AnythingLlmManagedDocumentInput {
  return {
    location: MANAGED_LOCATION,
    name: MANAGED_NAME,
    title: MANAGED_TITLE,
    fileName: 'pakb-version-1.pdf',
    timeoutMs: 1_000,
    ...overrides,
  };
}

describe('AnythingLlmKnowledgeDocumentManager', () => {
  it('confirms uncertain uploads by reading the exact managed document and workspace only', async () => {
    let documents = [{ name: MANAGED_NAME, title: MANAGED_TITLE }];
    let attached = false;
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'test-only',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: async (url, init) => {
        expect(init.method).toBe('GET');
        if (url.endsWith('/workspace/parenting-standards')) {
          return workspaceDetailResponse(attached ? [MANAGED_LOCATION] : []);
        }
        expect(url).toContain('/documents/folder/custom-documents?');
        return documentListResponse(documents);
      },
    });
    const input = { title: MANAGED_TITLE, fileName: 'pakb-version-1.pdf', timeoutMs: 1000 };
    await expect(manager.confirmAttachedPublication(input)).rejects.toThrow();
    attached = true;
    await expect(manager.confirmAttachedPublication(input)).resolves.toEqual({
      name: MANAGED_NAME,
      title: MANAGED_TITLE,
      location: MANAGED_LOCATION,
    });
    documents = [...documents, { name: 'pakb-version-1.pdf-other.json', title: MANAGED_TITLE }];
    await expect(manager.confirmAttachedPublication(input)).rejects.toBeInstanceOf(
      AnythingLlmManagedDocumentAmbiguousError,
    );
    documents = [];
    await expect(manager.confirmAttachedPublication(input)).rejects.toThrow();
  });

  it('preflights the exact workspace with one read-only request', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (_url, init) => {
      expect(init.method).toBe('GET');
      expect(init.body).toBeUndefined();
      return validWorkspaceResponse();
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'anythingllm-secret',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.verifyWorkspace({ timeoutMs: 1_000 })).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe(`${DEFAULT_ANYTHINGLLM_ENDPOINT}/api/v1/workspaces`);
  });

  it('uploads one managed document and directly embeds it into the configured workspace', async () => {
    const uploadedName = 'pakb-version-1.pdf-uploaded.json';
    const uploadedLocation = `custom-documents/${uploadedName}`;
    const uploadedTitle = '[PAKB:version-1] 7岁以下儿童生长标准（2022）';
    let uploaded = false;
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse(uploaded ? [uploadedLocation] : []);
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        return uploaded
          ? documentListResponse([{ name: uploadedName, title: uploadedTitle }])
          : emptyDocumentListResponse();
      }
      uploaded = true;
      return jsonResponse({
        success: true,
        error: null,
        documents: [
          {
            location: uploadedLocation,
            title: uploadedTitle,
          },
        ],
      });
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'anythingllm-secret',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    const result = await manager.uploadAndEmbed({
      bytes: new TextEncoder().encode('%PDF-1.7 synthetic'),
      fileName: 'pakb-version-1.pdf',
      mimeType: 'application/pdf',
      title: '[PAKB:version-1] 7岁以下儿童生长标准（2022）',
      author: '国家卫生健康委员会',
      description: 'WS/T 423—2022；产品审核版本 version-1',
      source: 'https://www.nhc.gov.cn/example.pdf',
      timeoutMs: 1_000,
    });

    expect(result).toEqual({
      location: 'custom-documents/pakb-version-1.pdf-uploaded.json',
      name: 'pakb-version-1.pdf-uploaded.json',
      title: '[PAKB:version-1] 7岁以下儿童生长标准（2022）',
    });
    expect(fetcher).toHaveBeenCalledTimes(5);
    const [url, init] = fetcher.mock.calls[2]!;
    expect(url).toBe(`${DEFAULT_ANYTHINGLLM_ENDPOINT}/api/v1/document/upload`);
    expect(init.headers).toEqual({ authorization: 'Bearer anythingllm-secret' });
    if (!(init.body instanceof FormData)) throw new TypeError('Expected upload form');
    expect(init.body.get('addToWorkspaces')).toBe('parenting-standards');
    const metadata = init.body.get('metadata');
    if (typeof metadata !== 'string') throw new TypeError('Expected metadata');
    expect(JSON.parse(metadata)).toEqual({
      title: '[PAKB:version-1] 7岁以下儿童生长标准（2022）',
      docAuthor: '国家卫生健康委员会',
      description: 'WS/T 423—2022；产品审核版本 version-1',
      docSource: 'https://www.nhc.gov.cn/example.pdf',
    });
    const file = init.body.get('file');
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe('pakb-version-1.pdf');
  });

  it('rejects remote endpoints and malformed upload responses', async () => {
    expect(
      () =>
        new AnythingLlmKnowledgeDocumentManager({
          apiKey: 'key',
          workspaceSlug: 'parenting-standards',
          endpoint: 'https://example.com',
        }),
    ).toThrowError(ProviderOperationError);

    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: async (url) => {
        if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
        if (url.includes('/api/v1/documents/folder/custom-documents')) {
          return emptyDocumentListResponse();
        }
        return jsonResponse({ success: true, documents: [] });
      },
    });
    await expect(
      manager.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'source.pdf',
        mimeType: 'application/pdf',
        title: 'title',
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 100,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });

    const mismatchedTitle = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: async (url) => {
        if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
        if (url.includes('/api/v1/documents/folder/custom-documents')) {
          return emptyDocumentListResponse();
        }
        return jsonResponse({
          success: true,
          documents: [
            { location: 'custom-documents/source.json', name: 'source.json', title: 'other' },
          ],
        });
      },
    });
    await expect(
      mismatchedTitle.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'source.pdf',
        mimeType: 'application/pdf',
        title: 'title',
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 100,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });

    const mismatchedIdentity = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: async (url) => {
        if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
        if (url.includes('/api/v1/documents/folder/custom-documents')) {
          return emptyDocumentListResponse();
        }
        return jsonResponse({
          success: true,
          documents: [
            {
              location: 'custom-documents/source-location.json',
              name: 'source-other.json',
              title: 'title',
            },
          ],
        });
      },
    });
    await expect(
      mismatchedIdentity.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'source.pdf',
        mimeType: 'application/pdf',
        title: 'title',
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 100,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
  });

  it('does not accept upload success until the exact document is present and attached', async () => {
    const name = 'pakb-version-1.pdf-uploaded.json';
    const location = `custom-documents/${name}`;
    let uploaded = false;
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([]);
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        return uploaded
          ? documentListResponse([{ name, title: MANAGED_TITLE }])
          : emptyDocumentListResponse();
      }
      uploaded = true;
      return jsonResponse({
        success: true,
        error: null,
        documents: [{ location, name, title: MANAGED_TITLE }],
      });
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(
      manager.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'pakb-version-1.pdf',
        mimeType: 'application/pdf',
        title: MANAGED_TITLE,
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 1_000,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('classifies multiple managed filename/title candidates as ambiguous without uploading', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
      return documentListResponse([
        { name: 'pakb-version-1.pdf-first.json', title: MANAGED_TITLE },
        { name: 'pakb-version-1.pdf-second.json', title: MANAGED_TITLE },
      ]);
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(
      manager.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'pakb-version-1.pdf',
        mimeType: 'application/pdf',
        title: MANAGED_TITLE,
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 1_000,
      }),
    ).rejects.toBeInstanceOf(AnythingLlmManagedDocumentAmbiguousError);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/api/v1/document/upload'))).toBe(false);
  });

  it('rejects an unknown workspace before reading or uploading the document', async () => {
    const fetcher = vi
      .fn<AnythingLlmKnowledgeDocumentFetch>()
      .mockResolvedValue(
        jsonResponse({ workspaces: [{ name: 'Actual workspace', slug: 'actual-workspace' }] }),
      );
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(
      manager.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'source.pdf',
        mimeType: 'application/pdf',
        title: 'title',
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 100,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe(`${DEFAULT_ANYTHINGLLM_ENDPOINT}/api/v1/workspaces`);
  });

  it('recovers an existing managed upload and embeds it without uploading a duplicate', async () => {
    const storedName = 'pakb-version-1.pdf-existing.json';
    let attached = false;
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url, init) => {
      if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse(attached ? [`custom-documents/${storedName}`] : []);
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        return jsonResponse({
          folder: 'custom-documents',
          documents: [
            {
              name: storedName,
              title: '[PAKB:version-1] 7岁以下儿童生长标准（2022）',
            },
          ],
          totalCount: 1,
          hasMore: false,
          error: null,
        });
      }
      expect(url).toBe(
        `${DEFAULT_ANYTHINGLLM_ENDPOINT}/api/v1/workspace/parenting-standards/update-embeddings`,
      );
      expect(init.body).toBe(
        JSON.stringify({ adds: [`custom-documents/${storedName}`], deletes: [] }),
      );
      attached = true;
      return jsonResponse({ workspace: { slug: 'parenting-standards' } });
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(
      manager.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'pakb-version-1.pdf',
        mimeType: 'application/pdf',
        title: '[PAKB:version-1] 7岁以下儿童生长标准（2022）',
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 100,
      }),
    ).resolves.toEqual({
      location: `custom-documents/${storedName}`,
      name: storedName,
      title: '[PAKB:version-1] 7岁以下儿童生长标准（2022）',
    });
    expect(fetcher).toHaveBeenCalledTimes(7);
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/api/v1/document/upload'))).toBe(false);
  });

  it('returns an already-attached managed upload without updating embeddings again', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspaces')) return validWorkspaceResponse();
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([MANAGED_LOCATION]);
      }
      return documentListResponse([{ name: MANAGED_NAME, title: MANAGED_TITLE }]);
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(
      manager.uploadAndEmbed({
        bytes: new Uint8Array([1]),
        fileName: 'pakb-version-1.pdf',
        mimeType: 'application/pdf',
        title: MANAGED_TITLE,
        author: 'author',
        description: 'description',
        source: 'source',
        timeoutMs: 1_000,
      }),
    ).resolves.toEqual({
      location: MANAGED_LOCATION,
      name: MANAGED_NAME,
      title: MANAGED_TITLE,
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls.some(([url]) => url.includes('update-embeddings'))).toBe(false);
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/api/v1/document/upload'))).toBe(false);
  });

  it('inspects an exact managed identity and reports its workspace attachment', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url, init) => {
      expect(init.headers).toEqual({ authorization: 'Bearer anythingllm-secret' });
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([MANAGED_LOCATION]);
      }
      return documentListResponse([{ name: MANAGED_NAME, title: MANAGED_TITLE }]);
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'anythingllm-secret',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.inspectManagedDocument(managedInput())).resolves.toEqual({
      status: 'present',
      attached: true,
      document: {
        location: MANAGED_LOCATION,
        name: MANAGED_NAME,
        title: MANAGED_TITLE,
      },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('reports an exact mapping plus a competing managed prefix/title document as ambiguous', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([MANAGED_LOCATION]);
      }
      return documentListResponse([
        { name: MANAGED_NAME, title: MANAGED_TITLE },
        { name: 'pakb-version-1.pdf-competing.json', title: MANAGED_TITLE },
      ]);
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.inspectManagedDocument(managedInput())).resolves.toEqual({
      status: 'ambiguous',
      attached: true,
      matches: 2,
    });
  });

  it('reports one replacement managed candidate as recoverable only when the old mapping is detached', async () => {
    const replacementName = 'pakb-version-1.pdf-recovered.json';
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([]);
      }
      return documentListResponse([{ name: replacementName, title: MANAGED_TITLE }]);
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.inspectManagedDocument(managedInput())).resolves.toEqual({
      status: 'recoverable',
      attached: false,
      document: {
        location: `custom-documents/${replacementName}`,
        name: replacementName,
        title: MANAGED_TITLE,
      },
    });
  });

  it('does not treat a similar managed title or filename prefix as the exact document', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([]);
      }
      return documentListResponse([
        { name: `unmanaged-${MANAGED_NAME}-copy.json`, title: MANAGED_TITLE },
        { name: MANAGED_NAME.replace('version-1', 'version-10'), title: MANAGED_TITLE },
      ]);
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.inspectManagedDocument(managedInput())).resolves.toEqual({
      status: 'missing',
      attached: false,
    });
  });

  it('distinguishes ambiguous, mismatched, and orphaned managed identities', async () => {
    const responses = [
      workspaceDetailResponse([]),
      documentListResponse([
        { name: MANAGED_NAME, title: MANAGED_TITLE },
        { name: MANAGED_NAME, title: MANAGED_TITLE },
      ]),
      workspaceDetailResponse([]),
      documentListResponse([{ name: MANAGED_NAME, title: 'different title' }]),
      workspaceDetailResponse([MANAGED_LOCATION]),
      emptyDocumentListResponse(),
    ];
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async () => responses.shift()!);
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.inspectManagedDocument(managedInput())).resolves.toEqual({
      status: 'ambiguous',
      attached: false,
      matches: 2,
    });
    await expect(manager.inspectManagedDocument(managedInput())).resolves.toEqual({
      status: 'mismatch',
      attached: false,
    });
    await expect(manager.inspectManagedDocument(managedInput())).resolves.toEqual({
      status: 'mismatch',
      attached: true,
    });
  });

  it('fails closed when the configured workspace cannot be proven to exist', async () => {
    const fetcher = vi
      .fn<AnythingLlmKnowledgeDocumentFetch>()
      .mockResolvedValue(jsonResponse({ workspace: [] }));
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.inspectManagedDocument(managedInput())).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('rejects a location that is not the exact custom-documents/name mapping', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>();
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(
      manager.inspectManagedDocument(
        managedInput({ location: `custom-documents/not-${MANAGED_NAME}` }),
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('detaches only the exact attached document and verifies the post-state', async () => {
    let attached = true;
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url, init) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse(attached ? [MANAGED_LOCATION] : []);
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        return documentListResponse([{ name: MANAGED_NAME, title: MANAGED_TITLE }]);
      }
      expect(url).toBe(
        `${DEFAULT_ANYTHINGLLM_ENDPOINT}/api/v1/workspace/parenting-standards/update-embeddings`,
      );
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify({ adds: [], deletes: [MANAGED_LOCATION] }));
      attached = false;
      return jsonResponse({ workspace: { slug: 'parenting-standards' } });
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.detachManagedDocument(managedInput())).resolves.toEqual({
      outcome: 'detached',
      state: {
        status: 'present',
        attached: false,
        document: {
          location: MANAGED_LOCATION,
          name: MANAGED_NAME,
          title: MANAGED_TITLE,
        },
      },
    });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('makes detach idempotent for a missing or already-detached document', async () => {
    const responses = [
      workspaceDetailResponse([]),
      emptyDocumentListResponse(),
      workspaceDetailResponse([]),
      documentListResponse([{ name: MANAGED_NAME, title: MANAGED_TITLE }]),
    ];
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async () => responses.shift()!);
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.detachManagedDocument(managedInput())).resolves.toEqual({
      outcome: 'document_missing',
      state: { status: 'missing', attached: false },
    });
    await expect(manager.detachManagedDocument(managedInput())).resolves.toMatchObject({
      outcome: 'already_detached',
      state: { status: 'present', attached: false },
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('does not detach an ambiguous or mismatched identity', async () => {
    const responses = [
      workspaceDetailResponse([]),
      documentListResponse([
        { name: MANAGED_NAME, title: MANAGED_TITLE },
        { name: MANAGED_NAME, title: MANAGED_TITLE },
      ]),
      workspaceDetailResponse([]),
      documentListResponse([{ name: MANAGED_NAME, title: 'different title' }]),
    ];
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async () => responses.shift()!);
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.detachManagedDocument(managedInput())).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    await expect(manager.detachManagedDocument(managedInput())).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    expect(fetcher.mock.calls.some(([url]) => url.includes('update-embeddings'))).toBe(false);
  });

  it('does not detach or delete an exact mapping when a competing managed candidate exists', async () => {
    let attached = true;
    let mutationCalls = 0;
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse(attached ? [MANAGED_LOCATION] : []);
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        return documentListResponse([
          { name: MANAGED_NAME, title: MANAGED_TITLE },
          { name: 'pakb-version-1.pdf-competing.json', title: MANAGED_TITLE },
        ]);
      }
      mutationCalls += 1;
      return jsonResponse({ success: true });
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.detachManagedDocument(managedInput())).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    attached = false;
    await expect(manager.permanentlyDeleteManagedDocument(managedInput())).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    expect(mutationCalls).toBe(0);
  });

  it('permanently deletes only an exact detached document and verifies it is missing', async () => {
    let deleted = false;
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url, init) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([]);
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        return deleted
          ? emptyDocumentListResponse()
          : documentListResponse([{ name: MANAGED_NAME, title: MANAGED_TITLE }]);
      }
      expect(url).toBe(`${DEFAULT_ANYTHINGLLM_ENDPOINT}/api/v1/system/remove-documents`);
      expect(init.method).toBe('DELETE');
      expect(init.body).toBe(JSON.stringify({ names: [MANAGED_LOCATION] }));
      deleted = true;
      return jsonResponse({ success: true, message: 'Documents removed successfully' });
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.permanentlyDeleteManagedDocument(managedInput())).resolves.toEqual({
      outcome: 'deleted',
      state: { status: 'missing', attached: false },
    });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('makes permanent deletion idempotent when the exact document is already missing', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([]);
      }
      return emptyDocumentListResponse();
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.permanentlyDeleteManagedDocument(managedInput())).resolves.toEqual({
      outcome: 'already_missing',
      state: { status: 'missing', attached: false },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('refuses global deletion while the exact document remains attached', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([MANAGED_LOCATION]);
      }
      return documentListResponse([{ name: MANAGED_NAME, title: MANAGED_TITLE }]);
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.permanentlyDeleteManagedDocument(managedInput())).rejects.toMatchObject({
      code: 'PROVIDER_UPSTREAM_REJECTED',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('fails closed when permanent deletion cannot be verified', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>(async (url) => {
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return workspaceDetailResponse([]);
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        return documentListResponse([{ name: MANAGED_NAME, title: MANAGED_TITLE }]);
      }
      return jsonResponse({ success: true, message: 'Documents removed successfully' });
    });
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });

    await expect(manager.permanentlyDeleteManagedDocument(managedInput())).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('classifies cancellation, timeout, and authentication failure without leaking the API key', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const fetcher = vi.fn<AnythingLlmKnowledgeDocumentFetch>();
    const manager = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'top-secret-anythingllm-key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: fetcher,
    });
    await expect(
      manager.inspectManagedDocument(managedInput({ signal: aborted.signal })),
    ).rejects.toMatchObject({ code: 'PROVIDER_ABORTED' });
    expect(fetcher).not.toHaveBeenCalled();

    const timedOut = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'top-secret-anythingllm-key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: async () => await new Promise<Response>(() => undefined),
    });
    await expect(
      timedOut.inspectManagedDocument(managedInput({ timeoutMs: 5 })),
    ).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });

    const unauthorized = new AnythingLlmKnowledgeDocumentManager({
      apiKey: 'top-secret-anythingllm-key',
      workspaceSlug: 'parenting-standards',
      testOnlyFetch: async () => jsonResponse({ error: 'secret echoed upstream' }, 401),
    });
    let error: unknown;
    try {
      await unauthorized.inspectManagedDocument(managedInput());
    } catch (value) {
      error = value;
    }
    expect(error).toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED' });
    if (!(error instanceof Error)) throw new TypeError('Expected provider error');
    const publicError = `${error.name}: ${error.message}`;
    expect(publicError).not.toContain('top-secret-anythingllm-key');
    expect(publicError).not.toContain('secret echoed upstream');
  });
});
