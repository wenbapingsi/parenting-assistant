import { TextDecoder } from 'node:util';

import { z } from 'zod';

import {
  MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS,
  MAX_RAW_DOCUMENT_ELEMENTS,
  MAX_RAW_DOCUMENT_LOCATIONS,
  MAX_RAW_DOCUMENT_PAGES,
  MAX_RAW_DOCUMENT_TABLE_CELLS,
  MAX_RAW_DOCUMENT_TEXT_CHARACTERS,
  RAW_DOCUMENT_SCHEMA_VERSION,
  rawDocumentRequestSchema,
  rawDocumentSchema,
  type RawDocument,
  type RawDocumentElement,
  type RawDocumentLocation,
  type RawDocumentMimeType,
  type RawDocumentProvider,
  type RawDocumentProviderCapabilities,
  type RawDocumentRequest,
  type RawDocumentResult,
  type RawDocumentTableElement,
  type RawDocumentTextRole,
} from './raw-document.js';
import {
  ProviderOperationError,
  assertSensitiveDataApproved,
  parseProviderInput,
  runAbortable,
} from './provider-errors.js';

export const DOCLING_RAW_DOCUMENT_PROVIDER_ID = 'docling-serve' as const;
export const DEFAULT_DOCLING_SERVE_ENDPOINT = 'http://127.0.0.1:5002/v1/convert/file' as const;
export const DOCLING_RAW_DOCUMENT_MODEL = 'docling-standard-pipeline' as const;
export const MAX_DOCLING_INPUT_BYTES = 20 * 1_024 * 1_024;
export const MAX_DOCLING_RESPONSE_BYTES = 32 * 1_024 * 1_024;

const DOCLING_SUPPORTED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const satisfies readonly RawDocumentMimeType[];

export const DOCLING_RAW_DOCUMENT_CAPABILITIES: RawDocumentProviderCapabilities = Object.freeze({
  execution: 'local',
  supportedMimeTypes: Object.freeze([...DOCLING_SUPPORTED_MIME_TYPES]),
  maxInputBytes: MAX_DOCLING_INPUT_BYTES,
  maxPages: MAX_RAW_DOCUMENT_PAGES,
  coordinateSpace: 'normalized-top-left',
  requiresCredentials: false,
  sourceLeavesDevice: false,
});

export type DoclingRawDocumentRequestInit = Readonly<{
  method: 'POST';
  headers: Readonly<Record<string, string>>;
  body: FormData;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

/** Test seam only. Runtime composition should use platform fetch. */
export type DoclingRawDocumentFetch = (
  input: string,
  init: DoclingRawDocumentRequestInit,
) => Promise<Response>;

export type DoclingRawDocumentProviderOptions = Readonly<{
  endpoint?: string;
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: DoclingRawDocumentFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

const doclingReferenceSchema = z
  .object({
    $ref: z.string().min(1).max(512),
  })
  .strip();

const doclingTreeNodeSchema = z
  .object({
    self_ref: z.string().min(1).max(512).optional(),
    children: z.array(doclingReferenceSchema).max(MAX_RAW_DOCUMENT_ELEMENTS),
  })
  .strip();

const doclingBoundingBoxSchema = z
  .object({
    l: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
    t: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
    r: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
    b: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
    coord_origin: z.enum(['TOPLEFT', 'BOTTOMLEFT']),
  })
  .strip();

const doclingProvenanceSchema = z
  .object({
    page_no: z.number().int().min(1).max(MAX_RAW_DOCUMENT_PAGES),
    bbox: doclingBoundingBoxSchema,
  })
  .strip();

const doclingTextSchema = z
  .object({
    self_ref: z.string().min(1).max(512),
    label: z.string().min(1).max(128),
    text: z.string().max(MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS),
    prov: z.array(doclingProvenanceSchema).max(MAX_RAW_DOCUMENT_LOCATIONS).optional(),
    children: z.array(doclingReferenceSchema).max(MAX_RAW_DOCUMENT_ELEMENTS).optional(),
  })
  .strip();

const doclingTableCellSchema = z
  .object({
    bbox: doclingBoundingBoxSchema.nullable().optional(),
    row_span: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
    col_span: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
    start_row_offset_idx: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_RAW_DOCUMENT_TABLE_CELLS - 1),
    start_col_offset_idx: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_RAW_DOCUMENT_TABLE_CELLS - 1),
    text: z.string().max(MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS),
    column_header: z.boolean().optional(),
    row_header: z.boolean().optional(),
    row_section: z.boolean().optional(),
  })
  .strip();

const doclingTableSchema = z
  .object({
    self_ref: z.string().min(1).max(512),
    prov: z.array(doclingProvenanceSchema).max(MAX_RAW_DOCUMENT_LOCATIONS).optional(),
    captions: z.array(doclingReferenceSchema).max(32).optional(),
    children: z.array(doclingReferenceSchema).max(MAX_RAW_DOCUMENT_ELEMENTS).optional(),
    data: z
      .object({
        num_rows: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
        num_cols: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
        table_cells: z.array(doclingTableCellSchema).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
      })
      .strip(),
  })
  .strip();

const doclingPageSchema = z
  .object({
    page_no: z.number().int().min(1).max(MAX_RAW_DOCUMENT_PAGES),
    size: z
      .object({
        width: z.number().finite().positive().max(1_000_000),
        height: z.number().finite().positive().max(1_000_000),
      })
      .strip(),
  })
  .strip();

const doclingPagesSchema = z
  .record(z.string().min(1).max(16), doclingPageSchema)
  .superRefine((pages, context) => {
    if (Object.keys(pages).length === 0 || Object.keys(pages).length > MAX_RAW_DOCUMENT_PAGES) {
      context.addIssue({ code: 'custom', message: 'Docling page collection is outside limits' });
    }
  });

const doclingDocumentSchema = z
  .object({
    schema_name: z.literal('DoclingDocument'),
    version: z.string().min(1).max(64),
    body: doclingTreeNodeSchema,
    furniture: doclingTreeNodeSchema.optional(),
    groups: z.array(doclingTreeNodeSchema).max(MAX_RAW_DOCUMENT_ELEMENTS),
    texts: z.array(doclingTextSchema).max(MAX_RAW_DOCUMENT_ELEMENTS),
    pictures: z.array(doclingTreeNodeSchema).max(MAX_RAW_DOCUMENT_ELEMENTS).optional(),
    tables: z.array(doclingTableSchema).max(MAX_RAW_DOCUMENT_ELEMENTS),
    pages: doclingPagesSchema,
  })
  .strip();

const doclingExportContentSchema = z
  .object({
    json_content: z.unknown().nullable(),
  })
  .strip();

const doclingSingleResponseSchema = z
  .object({
    document: doclingExportContentSchema,
    status: z.enum(['success', 'partial_success', 'skipped', 'failure']),
  })
  .strip();

const doclingBatchItemSchema = z
  .object({
    kind: z.literal('ExportResult'),
    content: doclingExportContentSchema,
    status: z.enum(['success', 'partial_success', 'skipped', 'failure']),
  })
  .strip();

const doclingBatchResponseSchema = z
  .object({
    documents: z.array(doclingBatchItemSchema).length(1),
  })
  .strip();

type DoclingDocument = z.infer<typeof doclingDocumentSchema>;
type DoclingBoundingBox = z.infer<typeof doclingBoundingBoxSchema>;
type DoclingProvenance = z.infer<typeof doclingProvenanceSchema>;

export class DoclingRawDocumentProvider implements RawDocumentProvider {
  readonly provider = DOCLING_RAW_DOCUMENT_PROVIDER_ID;
  readonly approvedForSensitiveData = true;
  readonly capabilities = DOCLING_RAW_DOCUMENT_CAPABILITIES;
  readonly endpoint: string;
  readonly #fetch: DoclingRawDocumentFetch;
  readonly #now: () => number;

  constructor(options: DoclingRawDocumentProviderOptions = {}) {
    this.endpoint = parseLoopbackEndpoint(options.endpoint ?? DEFAULT_DOCLING_SERVE_ENDPOINT);
    this.#fetch =
      options.testOnlyFetch ??
      (async (input, init) => {
        return await fetch(input, init);
      });
    this.#now = options.testOnlyNow ?? Date.now;
  }

  async parse(request: RawDocumentRequest): Promise<RawDocumentResult> {
    const parsed = parseProviderInput(rawDocumentRequestSchema, request);
    assertSensitiveDataApproved(parsed.classification, this.approvedForSensitiveData);
    if (parsed.source.bytes.byteLength > this.capabilities.maxInputBytes) {
      throw new ProviderOperationError(
        'PROVIDER_PAYLOAD_TOO_LARGE',
        'Document payload exceeds the provider limit',
        false,
      );
    }
    if (!isSupportedMimeType(parsed.source.mimeType)) {
      throw new ProviderOperationError(
        'PROVIDER_CAPABILITY_UNAVAILABLE',
        'Selected document provider does not support this media type',
        false,
      );
    }
    assertSourceMagic(parsed.source.bytes, parsed.source.mimeType);

    const startedAt = this.#now();
    return await runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        const body = doclingRequestBody(
          parsed.source.bytes,
          parsed.source.mimeType,
          parsed.processing,
        );
        const releaseRequestBody = (): void => body.delete('files');
        signal.addEventListener('abort', releaseRequestBody, { once: true });
        let response: Response;
        try {
          response = await this.#fetch(this.endpoint, {
            method: 'POST',
            headers: Object.freeze({ accept: 'application/json' }),
            body,
            cache: 'no-store',
            credentials: 'omit',
            redirect: 'error',
            signal,
          });
        } catch (error) {
          if (signal.aborted) throw operationAborted();
          if (error instanceof ProviderOperationError) throw error;
          throw localExecutionFailed();
        } finally {
          signal.removeEventListener('abort', releaseRequestBody);
          releaseRequestBody();
        }

        if (!response.ok) {
          await discardResponse(response);
          throw classifyDoclingHttpFailure(response.status);
        }

        const rawEnvelope = await readBoundedJson(response, signal);
        const jsonContent = extractDoclingJsonContent(rawEnvelope);
        const parsedDocument = doclingDocumentSchema.safeParse(jsonContent);
        if (!parsedDocument.success) throw invalidOutput();

        let document: RawDocument;
        try {
          document = normalizeDoclingDocument(
            parsedDocument.data,
            parsed.source.mimeType,
            parsed.source.bytes.byteLength,
          );
        } catch (error) {
          if (error instanceof ProviderOperationError) throw error;
          throw invalidOutput();
        }

        return Object.freeze({
          document,
          metadata: Object.freeze({
            provider: this.provider,
            model: DOCLING_RAW_DOCUMENT_MODEL,
            version: parsedDocument.data.version,
            region: 'local-device',
            retention: 'none',
            latencyMs: Math.max(0, this.#now() - startedAt),
            inputUnits: parsed.source.bytes.byteLength,
            correlationId: parsed.correlationId,
          }),
        });
      },
      parsed.signal,
    );
  }
}

function parseLoopbackEndpoint(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw configurationInvalid();
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    (parsed.hostname !== '127.0.0.1' && parsed.hostname !== '[::1]') ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/v1/convert/file' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw configurationInvalid();
  }
  return parsed.toString();
}

function doclingRequestBody(
  bytes: Uint8Array,
  mimeType: RawDocumentMimeType,
  processing: RawDocumentRequest['processing'],
): FormData {
  const body = new FormData();
  const filename =
    mimeType === 'application/pdf'
      ? 'document.pdf'
      : mimeType === 'image/png'
        ? 'document.png'
        : 'document.jpg';
  body.append('files', new Blob([Buffer.from(bytes)], { type: mimeType }), filename);
  body.append('to_formats', 'json');
  body.append('do_ocr', 'true');
  body.append('force_ocr', 'false');
  body.append('ocr_preset', 'rapidocr');
  body.append('ocr_lang', 'ch');
  if (processing?.pageRange !== undefined) {
    body.append('page_range', String(processing.pageRange[0]));
    body.append('page_range', String(processing.pageRange[1]));
  }
  const tableStructure = processing?.tableStructure ?? 'accurate';
  body.append('do_table_structure', tableStructure === 'disabled' ? 'false' : 'true');
  body.append('table_mode', tableStructure === 'accurate' ? 'accurate' : 'fast');
  body.append('image_export_mode', 'placeholder');
  body.append('abort_on_error', 'true');
  return body;
}

function extractDoclingJsonContent(value: unknown): unknown {
  const record = objectRecord(value);
  if (record === undefined) throw invalidOutput();
  const hasDocument = Object.hasOwn(record, 'document');
  const hasDocuments = Object.hasOwn(record, 'documents');
  if (hasDocument === hasDocuments) throw invalidOutput();

  if (hasDocument) {
    const parsed = doclingSingleResponseSchema.safeParse(value);
    if (!parsed.success || parsed.data.status !== 'success') throw invalidOutput();
    if (parsed.data.document.json_content === null) throw invalidOutput();
    return parsed.data.document.json_content;
  }

  const parsed = doclingBatchResponseSchema.safeParse(value);
  const item = parsed.success ? parsed.data.documents[0] : undefined;
  if (item === undefined || item.status !== 'success' || item.content.json_content === null) {
    throw invalidOutput();
  }
  return item.content.json_content;
}

function normalizeDoclingDocument(
  source: DoclingDocument,
  mimeType: RawDocumentMimeType,
  byteLength: number,
): RawDocument {
  const pageValues = Object.values(source.pages).sort(
    (left, right) => left.page_no - right.page_no,
  );
  const pageByNumber = new Map<number, (typeof pageValues)[number]>();
  const pages = pageValues.map((page) => {
    if (pageByNumber.has(page.page_no)) throw invalidOutput();
    pageByNumber.set(page.page_no, page);
    return Object.freeze({
      number: page.page_no,
      width: page.size.width,
      height: page.size.height,
      unit: mimeType === 'application/pdf' ? ('point' as const) : ('pixel' as const),
    });
  });

  const rawTextByRef = new Map(source.texts.map((text) => [text.self_ref, text]));
  const elementByRef = new Map<string, RawDocumentElement>();
  const claimedReferences = new Set<string>();
  const claimReference = (reference: string): void => {
    if (claimedReferences.has(reference)) throw invalidOutput();
    claimedReferences.add(reference);
  };

  let textSequence = 0;
  for (const text of source.texts) {
    claimReference(text.self_ref);
    if (text.text.trim().length === 0) continue;
    textSequence += 1;
    elementByRef.set(
      text.self_ref,
      Object.freeze({
        id: canonicalId('text', textSequence),
        kind: 'text' as const,
        role: textRole(text.label),
        text: text.text,
        confidence: null,
        locations: freezeLocations(locationsFromProvenance(text.prov ?? [], pageByNumber)),
      }),
    );
  }

  let tableSequence = 0;
  let aggregateCellCount = 0;
  for (const table of source.tables) {
    claimReference(table.self_ref);
    tableSequence += 1;
    aggregateCellCount += table.data.table_cells.length;
    if (aggregateCellCount > MAX_RAW_DOCUMENT_TABLE_CELLS) throw invalidOutput();
    const tablePages = new Set((table.prov ?? []).map((provenance) => provenance.page_no));
    const onlyTablePage = tablePages.size === 1 ? [...tablePages][0] : undefined;
    const cells = table.data.table_cells.map((cell, cellIndex) => {
      const locations =
        cell.bbox === undefined || cell.bbox === null || onlyTablePage === undefined
          ? []
          : [locationFromBox(onlyTablePage, cell.bbox, pageByNumber)];
      return Object.freeze({
        id: `cell-${String(tableSequence).padStart(6, '0')}-${String(cellIndex + 1).padStart(6, '0')}`,
        row: cell.start_row_offset_idx,
        column: cell.start_col_offset_idx,
        rowSpan: cell.row_span,
        columnSpan: cell.col_span,
        text: cell.text,
        columnHeader: cell.column_header ?? false,
        rowHeader: cell.row_header ?? false,
        rowSection: cell.row_section ?? false,
        confidence: null,
        locations: freezeLocations(locations),
      });
    });
    const captions = (table.captions ?? [])
      .map((reference) => rawTextByRef.get(reference.$ref)?.text)
      .filter((text): text is string => text !== undefined && text.trim().length > 0);
    const caption = captions.length === 0 ? null : captions.join('\n');
    if (caption !== null && caption.length > MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS) {
      throw invalidOutput();
    }
    elementByRef.set(
      table.self_ref,
      Object.freeze({
        id: canonicalId('table', tableSequence),
        kind: 'table' as const,
        rowCount: table.data.num_rows,
        columnCount: table.data.num_cols,
        caption,
        locations: freezeLocations(locationsFromProvenance(table.prov ?? [], pageByNumber)),
        cells: Object.freeze(cells),
      }),
    );
  }

  const childrenByRef = new Map<string, readonly z.infer<typeof doclingReferenceSchema>[]>();
  for (const text of source.texts) {
    if (text.children !== undefined) childrenByRef.set(text.self_ref, text.children);
  }
  for (const table of source.tables) {
    if (table.children !== undefined) childrenByRef.set(table.self_ref, table.children);
  }
  for (const node of [...source.groups, ...(source.pictures ?? [])]) {
    if (node.self_ref === undefined) throw invalidOutput();
    claimReference(node.self_ref);
    childrenByRef.set(node.self_ref, node.children);
  }

  const ordered: RawDocumentElement[] = [];
  const emitted = new Set<string>();
  const visitedContainers = new Set<string>();
  const visitingContainers = new Set<string>();
  const visit = (reference: string, depth: number): void => {
    if (depth > 128) throw invalidOutput();
    const element = elementByRef.get(reference);
    if (element !== undefined && !emitted.has(reference)) {
      emitted.add(reference);
      ordered.push(element);
    }
    const children = childrenByRef.get(reference);
    if (element === undefined && children === undefined) throw invalidOutput();
    if (children === undefined || visitedContainers.has(reference)) return;
    if (visitingContainers.has(reference)) throw invalidOutput();
    visitingContainers.add(reference);
    for (const child of children) visit(child.$ref, depth + 1);
    visitingContainers.delete(reference);
    visitedContainers.add(reference);
  };
  for (const child of source.body.children) visit(child.$ref, 0);
  for (const child of source.furniture?.children ?? []) visit(child.$ref, 0);

  const remaining = [...elementByRef.entries()]
    .filter(([reference]) => !emitted.has(reference))
    .sort((left, right) => compareElementPosition(left[1], right[1]));
  for (const [reference, element] of remaining) {
    emitted.add(reference);
    ordered.push(element);
  }
  if (ordered.length > MAX_RAW_DOCUMENT_ELEMENTS) throw invalidOutput();

  const text = renderDocumentText(ordered);
  const candidate = rawDocumentSchema.safeParse({
    schemaVersion: RAW_DOCUMENT_SCHEMA_VERSION,
    source: { mimeType, byteLength },
    text,
    pages,
    elements: ordered,
  });
  if (!candidate.success) throw invalidOutput();
  return freezeRawDocument(candidate.data);
}

function locationsFromProvenance(
  provenance: readonly DoclingProvenance[],
  pages: ReadonlyMap<number, DoclingDocument['pages'][string]>,
): RawDocumentLocation[] {
  return provenance.map((item) => locationFromBox(item.page_no, item.bbox, pages));
}

function locationFromBox(
  pageNumber: number,
  box: DoclingBoundingBox,
  pages: ReadonlyMap<number, DoclingDocument['pages'][string]>,
): RawDocumentLocation {
  const page = pages.get(pageNumber);
  if (page === undefined) throw invalidOutput();
  const left = Math.min(box.l, box.r) / page.size.width;
  const right = Math.max(box.l, box.r) / page.size.width;
  const [top, bottom] =
    box.coord_origin === 'TOPLEFT'
      ? [Math.min(box.t, box.b) / page.size.height, Math.max(box.t, box.b) / page.size.height]
      : [
          (page.size.height - Math.max(box.t, box.b)) / page.size.height,
          (page.size.height - Math.min(box.t, box.b)) / page.size.height,
        ];
  const normalizedBox: [number, number, number, number] = [
    boundedCoordinate(left),
    boundedCoordinate(top),
    boundedCoordinate(right),
    boundedCoordinate(bottom),
  ];
  return Object.freeze({
    page: pageNumber,
    bbox: Object.freeze(normalizedBox),
  });
}

function boundedCoordinate(value: number): number {
  const tolerance = 0.000_001;
  if (!Number.isFinite(value) || value < -tolerance || value > 1 + tolerance) {
    throw invalidOutput();
  }
  return Math.min(1, Math.max(0, value));
}

function textRole(label: string): RawDocumentTextRole {
  switch (label) {
    case 'title':
      return 'title';
    case 'section_header':
      return 'heading';
    case 'text':
    case 'paragraph':
      return 'paragraph';
    case 'list_item':
      return 'list_item';
    case 'caption':
      return 'caption';
    case 'footnote':
      return 'footnote';
    case 'page_header':
      return 'page_header';
    case 'page_footer':
      return 'page_footer';
    case 'formula':
      return 'formula';
    case 'code':
      return 'code';
    case 'key_value_region':
    case 'key_value':
      return 'key_value';
    default:
      return 'other';
  }
}

function canonicalId(kind: 'text' | 'table', sequence: number): string {
  return `${kind}-${String(sequence).padStart(6, '0')}`;
}

function compareElementPosition(left: RawDocumentElement, right: RawDocumentElement): number {
  const leftLocation = left.locations[0];
  const rightLocation = right.locations[0];
  if (leftLocation === undefined)
    return rightLocation === undefined ? left.id.localeCompare(right.id) : 1;
  if (rightLocation === undefined) return -1;
  return (
    leftLocation.page - rightLocation.page ||
    leftLocation.bbox[1] - rightLocation.bbox[1] ||
    leftLocation.bbox[0] - rightLocation.bbox[0] ||
    left.id.localeCompare(right.id)
  );
}

function renderDocumentText(elements: readonly RawDocumentElement[]): string {
  const parts: string[] = [];
  let length = 0;
  for (const element of elements) {
    const text = element.kind === 'text' ? element.text : renderTableText(element);
    if (text.length === 0) continue;
    length += text.length + (parts.length === 0 ? 0 : 1);
    if (length > MAX_RAW_DOCUMENT_TEXT_CHARACTERS) throw invalidOutput();
    parts.push(text);
  }
  return parts.join('\n');
}

function renderTableText(table: RawDocumentTableElement): string {
  const rows = new Map<number, RawDocumentTableElement['cells'][number][]>();
  for (const cell of table.cells) {
    const row = rows.get(cell.row) ?? [];
    row.push(cell);
    rows.set(cell.row, row);
  }
  return [...rows.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, cells]) =>
      cells
        .sort((left, right) => left.column - right.column)
        .map((cell) => cell.text)
        .join('\t'),
    )
    .join('\n');
}

function freezeLocations(
  locations: readonly RawDocumentLocation[],
): readonly RawDocumentLocation[] {
  return Object.freeze([...locations]);
}

function freezeRawDocument(document: z.infer<typeof rawDocumentSchema>): RawDocument {
  const pages = Object.freeze(document.pages.map((page) => Object.freeze({ ...page })));
  const elements = Object.freeze(
    document.elements.map((element) => {
      if (element.kind === 'text') {
        return Object.freeze({
          ...element,
          locations: Object.freeze(element.locations.map(freezeLocation)),
        });
      }
      return Object.freeze({
        ...element,
        locations: Object.freeze(element.locations.map(freezeLocation)),
        cells: Object.freeze(
          element.cells.map((cell) =>
            Object.freeze({
              ...cell,
              locations: Object.freeze(cell.locations.map(freezeLocation)),
            }),
          ),
        ),
      });
    }),
  );
  return Object.freeze({
    ...document,
    source: Object.freeze({ ...document.source }),
    pages,
    elements,
  });
}

function freezeLocation(
  location: z.infer<typeof rawDocumentSchema>['elements'][number]['locations'][number],
): RawDocumentLocation {
  const bbox: [number, number, number, number] = [
    location.bbox[0],
    location.bbox[1],
    location.bbox[2],
    location.bbox[3],
  ];
  return Object.freeze({
    ...location,
    bbox: Object.freeze(bbox),
  });
}

async function readBoundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType.split(';', 1)[0]?.trim() !== 'application/json') {
    await discardResponse(response);
    throw invalidOutput();
  }
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null && /^\d+$/u.test(declaredLength)) {
    const bytes = Number(declaredLength);
    if (!Number.isSafeInteger(bytes) || bytes > MAX_DOCLING_RESPONSE_BYTES) {
      await discardResponse(response);
      throw invalidOutput();
    }
  }
  if (response.body === null) throw invalidOutput();

  const reader = response.body.getReader();
  const cancelOnAbort = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancelOnAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (signal.aborted) throw operationAborted();
      const chunk: unknown = await reader.read();
      const chunkRecord = objectRecord(chunk);
      if (chunkRecord === undefined || typeof chunkRecord['done'] !== 'boolean') {
        throw invalidOutput();
      }
      if (chunkRecord['done']) break;
      const value = chunkRecord['value'];
      if (!(value instanceof Uint8Array)) throw invalidOutput();
      total += value.byteLength;
      if (total > MAX_DOCLING_RESPONSE_BYTES) throw invalidOutput();
      chunks.push(value);
    }
    if (signal.aborted) throw operationAborted();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof ProviderOperationError) throw error;
    if (signal.aborted) throw operationAborted();
    throw invalidOutput();
  } finally {
    signal.removeEventListener('abort', cancelOnAbort);
    reader.releaseLock();
  }

  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(joined)) as unknown;
  } catch {
    throw invalidOutput();
  }
}

async function discardResponse(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function classifyDoclingHttpFailure(status: number): ProviderOperationError {
  if (status === 413) {
    return new ProviderOperationError(
      'PROVIDER_PAYLOAD_TOO_LARGE',
      'Document payload exceeds the provider limit',
      false,
    );
  }
  if (status === 400 || status === 415 || status === 422) {
    return new ProviderOperationError(
      'PROVIDER_INPUT_INVALID',
      'Local document parser rejected the input',
      false,
    );
  }
  if (status === 429) {
    return new ProviderOperationError(
      'PROVIDER_RATE_LIMITED',
      'Local document parser is busy',
      true,
    );
  }
  return localExecutionFailed();
}

function isSupportedMimeType(value: string): value is RawDocumentMimeType {
  return (DOCLING_SUPPORTED_MIME_TYPES as readonly string[]).includes(value);
}

function assertSourceMagic(bytes: Uint8Array, mimeType: RawDocumentMimeType): void {
  const valid =
    (mimeType === 'application/pdf' &&
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d) ||
    (mimeType === 'image/jpeg' &&
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff) ||
    (mimeType === 'image/png' &&
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a);
  if (!valid) {
    throw new ProviderOperationError(
      'PROVIDER_INPUT_INVALID',
      'Document payload does not match the declared media type',
      false,
    );
  }
}

function objectRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function configurationInvalid(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Docling endpoint must be the fixed conversion route on a numeric loopback address',
    false,
  );
}

function invalidOutput(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    'Local document parser returned an invalid response',
    true,
  );
}

function localExecutionFailed(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_LOCAL_EXECUTION_FAILED',
    'Local document parser is unavailable',
    true,
  );
}

function operationAborted(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_ABORTED',
    'Local document parsing was aborted',
    false,
  );
}
