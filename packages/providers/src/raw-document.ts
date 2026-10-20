import { z } from 'zod';

import type { ProviderMetadata } from './index.js';

export const RAW_DOCUMENT_SCHEMA_VERSION = '1' as const;
export const RAW_DOCUMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type RawDocumentMimeType = (typeof RAW_DOCUMENT_MIME_TYPES)[number];

export const MAX_RAW_DOCUMENT_SOURCE_BYTES = 100 * 1_024 * 1_024;
export const MAX_RAW_DOCUMENT_PAGES = 100;
export const MAX_RAW_DOCUMENT_ELEMENTS = 50_000;
export const MAX_RAW_DOCUMENT_TABLE_CELLS = 50_000;
export const MAX_RAW_DOCUMENT_TEXT_CHARACTERS = 1_000_000;
export const MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS = 100_000;
export const MAX_RAW_DOCUMENT_ID_CHARACTERS = 128;
export const MAX_RAW_DOCUMENT_LOCATIONS = 100;

const rawDocumentIdSchema = z
  .string()
  .min(1)
  .max(MAX_RAW_DOCUMENT_ID_CHARACTERS)
  .regex(/^[a-z][a-z0-9_-]*$/u);

const rawDocumentMimeTypeSchema = z.enum(RAW_DOCUMENT_MIME_TYPES);

const rawDocumentBoundingBoxSchema = z
  .tuple([
    z.number().finite().min(0).max(1),
    z.number().finite().min(0).max(1),
    z.number().finite().min(0).max(1),
    z.number().finite().min(0).max(1),
  ])
  .superRefine(([left, top, right, bottom], context) => {
    if (left > right) {
      context.addIssue({
        code: 'custom',
        path: [2],
        message: 'right must be greater than or equal to left',
      });
    }
    if (top > bottom) {
      context.addIssue({
        code: 'custom',
        path: [3],
        message: 'bottom must be greater than or equal to top',
      });
    }
  });

const rawDocumentLocationSchema = z
  .object({
    page: z.number().int().min(1).max(MAX_RAW_DOCUMENT_PAGES),
    bbox: rawDocumentBoundingBoxSchema,
  })
  .strict();

const rawDocumentLocationsSchema = z
  .array(rawDocumentLocationSchema)
  .max(MAX_RAW_DOCUMENT_LOCATIONS);

const rawDocumentConfidenceSchema = z.number().finite().min(0).max(1).nullable();

export const RAW_DOCUMENT_TEXT_ROLES = [
  'title',
  'heading',
  'paragraph',
  'list_item',
  'caption',
  'footnote',
  'page_header',
  'page_footer',
  'formula',
  'code',
  'key_value',
  'other',
] as const;
export type RawDocumentTextRole = (typeof RAW_DOCUMENT_TEXT_ROLES)[number];

const rawDocumentTextElementSchema = z
  .object({
    id: rawDocumentIdSchema,
    kind: z.literal('text'),
    role: z.enum(RAW_DOCUMENT_TEXT_ROLES),
    text: z.string().min(1).max(MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS),
    confidence: rawDocumentConfidenceSchema,
    locations: rawDocumentLocationsSchema,
  })
  .strict();

const rawDocumentTableCellSchema = z
  .object({
    id: rawDocumentIdSchema,
    row: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_RAW_DOCUMENT_TABLE_CELLS - 1),
    column: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_RAW_DOCUMENT_TABLE_CELLS - 1),
    rowSpan: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
    columnSpan: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
    text: z.string().max(MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS),
    columnHeader: z.boolean(),
    rowHeader: z.boolean(),
    rowSection: z.boolean(),
    confidence: rawDocumentConfidenceSchema,
    locations: rawDocumentLocationsSchema,
  })
  .strict();

const rawDocumentTableElementSchema = z
  .object({
    id: rawDocumentIdSchema,
    kind: z.literal('table'),
    rowCount: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
    columnCount: z.number().int().min(1).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
    caption: z.string().min(1).max(MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS).nullable(),
    locations: rawDocumentLocationsSchema,
    cells: z.array(rawDocumentTableCellSchema).max(MAX_RAW_DOCUMENT_TABLE_CELLS),
  })
  .strict()
  .superRefine((table, context) => {
    for (const [index, cell] of table.cells.entries()) {
      if (cell.row + cell.rowSpan > table.rowCount) {
        context.addIssue({
          code: 'custom',
          path: ['cells', index, 'rowSpan'],
          message: 'cell row span exceeds the table bounds',
        });
      }
      if (cell.column + cell.columnSpan > table.columnCount) {
        context.addIssue({
          code: 'custom',
          path: ['cells', index, 'columnSpan'],
          message: 'cell column span exceeds the table bounds',
        });
      }
    }
  });

const rawDocumentElementSchema = z.discriminatedUnion('kind', [
  rawDocumentTextElementSchema,
  rawDocumentTableElementSchema,
]);

const rawDocumentPageSchema = z
  .object({
    number: z.number().int().min(1).max(MAX_RAW_DOCUMENT_PAGES),
    width: z.number().finite().positive().max(1_000_000),
    height: z.number().finite().positive().max(1_000_000),
    unit: z.enum(['point', 'pixel']),
  })
  .strict();

/**
 * Provider-neutral, request-local document representation. Element array order is the canonical
 * reading order. Locations always use a normalized 0..1 top-left coordinate space.
 */
export const rawDocumentSchema = z
  .object({
    schemaVersion: z.literal(RAW_DOCUMENT_SCHEMA_VERSION),
    source: z
      .object({
        mimeType: rawDocumentMimeTypeSchema,
        byteLength: z.number().int().min(1).max(MAX_RAW_DOCUMENT_SOURCE_BYTES),
      })
      .strict(),
    text: z.string().max(MAX_RAW_DOCUMENT_TEXT_CHARACTERS),
    pages: z.array(rawDocumentPageSchema).min(1).max(MAX_RAW_DOCUMENT_PAGES),
    elements: z.array(rawDocumentElementSchema).max(MAX_RAW_DOCUMENT_ELEMENTS),
  })
  .strict()
  .superRefine((document, context) => {
    const pages = new Set<number>();
    for (const [index, page] of document.pages.entries()) {
      if (pages.has(page.number)) {
        context.addIssue({
          code: 'custom',
          path: ['pages', index, 'number'],
          message: 'page numbers must be unique',
        });
      }
      pages.add(page.number);
    }
    for (let page = 1; page <= document.pages.length; page += 1) {
      if (!pages.has(page)) {
        context.addIssue({
          code: 'custom',
          path: ['pages'],
          message: 'page numbers must be contiguous and 1-based',
        });
        break;
      }
    }

    const ids = new Set<string>();
    let cellCount = 0;
    let aggregateTextLength = document.text.length;
    const checkId = (id: string, path: readonly (string | number)[]): void => {
      if (ids.has(id)) {
        context.addIssue({ code: 'custom', path: [...path], message: 'node ids must be unique' });
      }
      ids.add(id);
    };
    const checkLocations = (
      locations: readonly z.infer<typeof rawDocumentLocationSchema>[],
      path: readonly (string | number)[],
    ): void => {
      for (const [index, location] of locations.entries()) {
        if (!pages.has(location.page)) {
          context.addIssue({
            code: 'custom',
            path: [...path, index, 'page'],
            message: 'location references an unknown page',
          });
        }
      }
    };

    for (const [elementIndex, element] of document.elements.entries()) {
      checkId(element.id, ['elements', elementIndex, 'id']);
      checkLocations(element.locations, ['elements', elementIndex, 'locations']);
      if (element.kind === 'text') {
        aggregateTextLength += element.text.length;
        continue;
      }
      if (element.caption !== null) aggregateTextLength += element.caption.length;
      cellCount += element.cells.length;
      for (const [cellIndex, cell] of element.cells.entries()) {
        checkId(cell.id, ['elements', elementIndex, 'cells', cellIndex, 'id']);
        checkLocations(cell.locations, ['elements', elementIndex, 'cells', cellIndex, 'locations']);
        aggregateTextLength += cell.text.length;
      }
    }

    if (cellCount > MAX_RAW_DOCUMENT_TABLE_CELLS) {
      context.addIssue({
        code: 'custom',
        path: ['elements'],
        message: 'document contains too many table cells',
      });
    }
    if (aggregateTextLength > 2 * MAX_RAW_DOCUMENT_TEXT_CHARACTERS) {
      context.addIssue({
        code: 'custom',
        path: ['elements'],
        message: 'document contains too much aggregate text',
      });
    }
  });

type DeepReadonly<Value> = Value extends (...arguments_: never[]) => unknown
  ? Value
  : Value extends readonly unknown[]
    ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
    : Value extends object
      ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
      : Value;

export type RawDocument = DeepReadonly<z.infer<typeof rawDocumentSchema>>;
export type RawDocumentPage = RawDocument['pages'][number];
export type RawDocumentLocation = DeepReadonly<z.infer<typeof rawDocumentLocationSchema>>;
export type RawDocumentElement = RawDocument['elements'][number];
export type RawDocumentTextElement = Extract<RawDocumentElement, { readonly kind: 'text' }>;
export type RawDocumentTableElement = Extract<RawDocumentElement, { readonly kind: 'table' }>;
export type RawDocumentTableCell = RawDocumentTableElement['cells'][number];

const rawDocumentSourceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('inline_image'),
      bytes: z
        .instanceof(Uint8Array)
        .refine(
          (value) => value.byteLength > 0 && value.byteLength <= MAX_RAW_DOCUMENT_SOURCE_BYTES,
        ),
      mimeType: z.enum(['image/jpeg', 'image/png']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('inline_pdf'),
      bytes: z
        .instanceof(Uint8Array)
        .refine(
          (value) => value.byteLength > 0 && value.byteLength <= MAX_RAW_DOCUMENT_SOURCE_BYTES,
        ),
      mimeType: z.literal('application/pdf'),
    })
    .strict(),
]);

const rawDocumentProcessingSchema = z
  .object({
    pageRange: z
      .tuple([
        z.number().int().min(1).max(MAX_RAW_DOCUMENT_PAGES),
        z.number().int().min(1).max(MAX_RAW_DOCUMENT_PAGES),
      ])
      .refine(([firstPage, lastPage]) => firstPage <= lastPage, {
        message: 'page range must be ordered',
      })
      .optional(),
    tableStructure: z.enum(['accurate', 'fast', 'disabled']).optional(),
  })
  .strict();

export const rawDocumentRequestSchema = z
  .object({
    source: rawDocumentSourceSchema,
    classification: z.enum(['synthetic', 'family_sensitive']),
    correlationId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u),
    timeoutMs: z.number().int().min(1).max(120_000),
    signal: z.instanceof(AbortSignal).optional(),
    processing: rawDocumentProcessingSchema.optional(),
  })
  .strict();

export type RawDocumentRequest = Readonly<z.infer<typeof rawDocumentRequestSchema>>;

export type RawDocumentResult = Readonly<{
  document: RawDocument;
  metadata: ProviderMetadata;
}>;

export type RawDocumentProviderCapabilities = Readonly<{
  execution: 'local' | 'cloud';
  supportedMimeTypes: readonly RawDocumentMimeType[];
  maxInputBytes: number;
  maxPages: number;
  coordinateSpace: 'normalized-top-left';
  requiresCredentials: boolean;
  sourceLeavesDevice: boolean;
}>;

export interface RawDocumentProvider {
  readonly provider: string;
  readonly approvedForSensitiveData: boolean;
  readonly capabilities: RawDocumentProviderCapabilities;
  parse(request: RawDocumentRequest): Promise<RawDocumentResult>;
}
