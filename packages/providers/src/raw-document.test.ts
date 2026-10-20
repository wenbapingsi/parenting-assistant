import { describe, expect, it } from 'vitest';

import {
  MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS,
  MAX_RAW_DOCUMENT_PAGES,
  MAX_RAW_DOCUMENT_SOURCE_BYTES,
  MAX_RAW_DOCUMENT_TABLE_CELLS,
  MAX_RAW_DOCUMENT_TEXT_CHARACTERS,
  RAW_DOCUMENT_SCHEMA_VERSION,
  rawDocumentRequestSchema,
  rawDocumentSchema,
} from './index.js';

function validDocument(): Record<string, unknown> {
  return {
    schemaVersion: RAW_DOCUMENT_SCHEMA_VERSION,
    source: { mimeType: 'application/pdf', byteLength: 1234 },
    text: '20个月ASQ-3信息汇总\n沟通\t60',
    pages: [{ number: 1, width: 612, height: 792, unit: 'point' }],
    elements: [
      {
        id: 'text-000001',
        kind: 'text',
        role: 'title',
        text: '20个月ASQ-3信息汇总',
        confidence: null,
        locations: [{ page: 1, bbox: [0.1, 0.05, 0.9, 0.1] }],
      },
      {
        id: 'table-000001',
        kind: 'table',
        rowCount: 1,
        columnCount: 2,
        caption: '评分结果',
        locations: [{ page: 1, bbox: [0.1, 0.2, 0.9, 0.4] }],
        cells: [
          {
            id: 'cell-000001-000001',
            row: 0,
            column: 0,
            rowSpan: 1,
            columnSpan: 1,
            text: '沟通',
            columnHeader: false,
            rowHeader: true,
            rowSection: false,
            confidence: null,
            locations: [{ page: 1, bbox: [0.1, 0.2, 0.4, 0.4] }],
          },
          {
            id: 'cell-000001-000002',
            row: 0,
            column: 1,
            rowSpan: 1,
            columnSpan: 1,
            text: '60',
            columnHeader: false,
            rowHeader: false,
            rowSection: false,
            confidence: 0.98,
            locations: [{ page: 1, bbox: [0.4, 0.2, 0.6, 0.4] }],
          },
        ],
      },
    ],
  };
}

describe('raw document v1 contract', () => {
  it('accepts bounded text, pages, table structure, and normalized evidence locations', () => {
    const parsed = rawDocumentSchema.parse(validDocument());

    expect(parsed.schemaVersion).toBe('1');
    expect(parsed.elements.map(({ id }) => id)).toEqual(['text-000001', 'table-000001']);
    expect(parsed.elements[0]).toMatchObject({
      kind: 'text',
      confidence: null,
      locations: [{ page: 1, bbox: [0.1, 0.05, 0.9, 0.1] }],
    });
    expect(parsed.elements[1]).toMatchObject({
      kind: 'table',
      rowCount: 1,
      columnCount: 2,
      cells: [
        { rowSpan: 1, columnSpan: 1, rowHeader: true, confidence: null },
        { rowSpan: 1, columnSpan: 1, columnHeader: false, confidence: 0.98 },
      ],
    });
  });

  it('rejects unknown fields at every level, invalid ids, and duplicate node ids', () => {
    expect(rawDocumentSchema.safeParse({ ...validDocument(), providerPayload: {} }).success).toBe(
      false,
    );

    const nestedExtra = structuredClone(validDocument());
    const nestedElements = nestedExtra['elements'] as Record<string, unknown>[];
    const nestedText = nestedElements[0];
    if (nestedText === undefined) throw new Error('Expected text fixture');
    nestedText['providerLabel'] = 'docling-title';
    expect(rawDocumentSchema.safeParse(nestedExtra).success).toBe(false);

    const invalidId = structuredClone(validDocument());
    const invalidIdElements = invalidId['elements'] as Record<string, unknown>[];
    const invalidIdText = invalidIdElements[0];
    if (invalidIdText === undefined) throw new Error('Expected text fixture');
    invalidIdText['id'] = '#/texts/0';
    expect(rawDocumentSchema.safeParse(invalidId).success).toBe(false);

    const duplicate = structuredClone(validDocument());
    const duplicateElements = duplicate['elements'] as Record<string, unknown>[];
    const table = duplicateElements[1];
    if (table === undefined) throw new Error('Expected table fixture');
    const cells = table['cells'] as Record<string, unknown>[];
    const secondCell = cells[1];
    if (secondCell === undefined) throw new Error('Expected cell fixture');
    secondCell['id'] = 'text-000001';
    expect(rawDocumentSchema.safeParse(duplicate).success).toBe(false);
  });

  it('rejects non-contiguous or duplicate pages and invalid normalized locations', () => {
    const unknownPage = structuredClone(validDocument());
    const unknownPageElements = unknownPage['elements'] as Record<string, unknown>[];
    const text = unknownPageElements[0];
    if (text === undefined) throw new Error('Expected text fixture');
    text['locations'] = [{ page: 2, bbox: [0, 0, 1, 1] }];
    expect(rawDocumentSchema.safeParse(unknownPage).success).toBe(false);

    const missingPage = structuredClone(validDocument());
    missingPage['pages'] = [{ number: 2, width: 612, height: 792, unit: 'point' }];
    expect(rawDocumentSchema.safeParse(missingPage).success).toBe(false);

    const duplicatePage = structuredClone(validDocument());
    duplicatePage['pages'] = [
      { number: 1, width: 612, height: 792, unit: 'point' },
      { number: 1, width: 612, height: 792, unit: 'point' },
    ];
    expect(rawDocumentSchema.safeParse(duplicatePage).success).toBe(false);

    const tooManyPages = structuredClone(validDocument());
    tooManyPages['pages'] = Array.from({ length: MAX_RAW_DOCUMENT_PAGES + 1 }, (_, index) => ({
      number: index + 1,
      width: 612,
      height: 792,
      unit: 'point',
    }));
    expect(rawDocumentSchema.safeParse(tooManyPages).success).toBe(false);

    const inverted = structuredClone(validDocument());
    const invertedElements = inverted['elements'] as Record<string, unknown>[];
    const firstElement = invertedElements[0];
    if (firstElement === undefined) throw new Error('Expected text fixture');
    firstElement['locations'] = [{ page: 1, bbox: [0.8, 0.1, 0.2, 0.3] }];
    expect(rawDocumentSchema.safeParse(inverted).success).toBe(false);

    const outOfRange = structuredClone(validDocument());
    const outOfRangeElements = outOfRange['elements'] as Record<string, unknown>[];
    const outOfRangeText = outOfRangeElements[0];
    if (outOfRangeText === undefined) throw new Error('Expected text fixture');
    outOfRangeText['locations'] = [{ page: 1, bbox: [-0.01, 0.1, 0.2, 0.3] }];
    expect(rawDocumentSchema.safeParse(outOfRange).success).toBe(false);
  });

  it('rejects table spans outside either dimension and confidence outside 0..1', () => {
    const outside = structuredClone(validDocument());
    const outsideElements = outside['elements'] as Record<string, unknown>[];
    const table = outsideElements[1];
    if (table === undefined) throw new Error('Expected table fixture');
    const cells = table['cells'] as Record<string, unknown>[];
    const firstCell = cells[0];
    if (firstCell === undefined) throw new Error('Expected cell fixture');
    firstCell['rowSpan'] = 2;
    expect(rawDocumentSchema.safeParse(outside).success).toBe(false);

    const outsideColumn = structuredClone(validDocument());
    const outsideColumnElements = outsideColumn['elements'] as Record<string, unknown>[];
    const outsideColumnTable = outsideColumnElements[1];
    if (outsideColumnTable === undefined) throw new Error('Expected table fixture');
    const outsideColumnCells = outsideColumnTable['cells'] as Record<string, unknown>[];
    const outsideColumnCell = outsideColumnCells[1];
    if (outsideColumnCell === undefined) throw new Error('Expected cell fixture');
    outsideColumnCell['columnSpan'] = 2;
    expect(rawDocumentSchema.safeParse(outsideColumn).success).toBe(false);

    const invalidConfidence = structuredClone(validDocument());
    const confidenceElements = invalidConfidence['elements'] as Record<string, unknown>[];
    const confidenceText = confidenceElements[0];
    if (confidenceText === undefined) throw new Error('Expected text fixture');
    confidenceText['confidence'] = 1.01;
    expect(rawDocumentSchema.safeParse(invalidConfidence).success).toBe(false);
  });

  it('rejects aggregate text above the document-wide limit', () => {
    const document = validDocument();
    const elementText = '字'.repeat(MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS);
    document['text'] = '总'.repeat(MAX_RAW_DOCUMENT_TEXT_CHARACTERS);
    document['elements'] = Array.from({ length: 11 }, (_, index) => ({
      id: `text-${String(index + 1).padStart(6, '0')}`,
      kind: 'text',
      role: 'paragraph',
      text: elementText,
      confidence: null,
      locations: [],
    }));

    const parsed = rawDocumentSchema.safeParse(document);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: 'document contains too much aggregate text' }),
        ]),
      );
    }
  });

  it('rejects aggregate cells above the document-wide limit', () => {
    const document = validDocument();
    const cells = Array.from({ length: MAX_RAW_DOCUMENT_TABLE_CELLS }, (_, index) => ({
      id: `cell-a-${String(index + 1).padStart(6, '0')}`,
      row: index,
      column: 0,
      rowSpan: 1,
      columnSpan: 1,
      text: '',
      columnHeader: false,
      rowHeader: false,
      rowSection: false,
      confidence: null,
      locations: [],
    }));
    document['text'] = '';
    document['elements'] = [
      {
        id: 'table-a',
        kind: 'table',
        rowCount: MAX_RAW_DOCUMENT_TABLE_CELLS,
        columnCount: 1,
        caption: null,
        locations: [],
        cells,
      },
      {
        id: 'table-b',
        kind: 'table',
        rowCount: 1,
        columnCount: 1,
        caption: null,
        locations: [],
        cells: [
          {
            id: 'cell-b-000001',
            row: 0,
            column: 0,
            rowSpan: 1,
            columnSpan: 1,
            text: '',
            columnHeader: false,
            rowHeader: false,
            rowSection: false,
            confidence: null,
            locations: [],
          },
        ],
      },
    ];

    const parsed = rawDocumentSchema.safeParse(document);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: 'document contains too many table cells' }),
        ]),
      );
    }
  });

  it('strictly validates inline sources independently from provider limits', () => {
    const request = {
      source: {
        kind: 'inline_pdf',
        bytes: new TextEncoder().encode('%PDF-1.7'),
        mimeType: 'application/pdf',
      },
      classification: 'family_sensitive',
      correlationId: 'cor_raw_document_1',
      timeoutMs: 1_000,
    };

    expect(rawDocumentRequestSchema.safeParse(request).success).toBe(true);
    expect(
      rawDocumentRequestSchema.safeParse({ ...request, source: { ...request.source, name: 'x' } })
        .success,
    ).toBe(false);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        source: { kind: 'inline_image', bytes: request.source.bytes, mimeType: 'application/pdf' },
      }).success,
    ).toBe(false);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        source: { kind: 'inline_image', bytes: request.source.bytes, mimeType: 'image/bmp' },
      }).success,
    ).toBe(false);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        source: { ...request.source, bytes: new Uint8Array() },
      }).success,
    ).toBe(false);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        source: {
          ...request.source,
          bytes: new Uint8Array(MAX_RAW_DOCUMENT_SOURCE_BYTES + 1),
        },
      }).success,
    ).toBe(false);
    expect(
      rawDocumentSchema.safeParse({
        ...validDocument(),
        source: { mimeType: 'image/bmp', byteLength: 1 },
      }).success,
    ).toBe(false);
    expect(
      rawDocumentSchema.safeParse({
        ...validDocument(),
        source: { mimeType: 'application/pdf', byteLength: MAX_RAW_DOCUMENT_SOURCE_BYTES + 1 },
      }).success,
    ).toBe(false);
    expect(rawDocumentRequestSchema.safeParse({ ...request, timeoutMs: 120_001 }).success).toBe(
      false,
    );
    expect(rawDocumentRequestSchema.safeParse({ ...request, signal: {} }).success).toBe(false);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        processing: { pageRange: [1, 4], tableStructure: 'disabled' },
      }).success,
    ).toBe(true);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        processing: { pageRange: [4, 1], tableStructure: 'disabled' },
      }).success,
    ).toBe(false);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        processing: { pageRange: [1, 4], tableStructure: 'none' },
      }).success,
    ).toBe(false);
    expect(
      rawDocumentRequestSchema.safeParse({
        ...request,
        processing: { pageRange: [1, 4], unknown: true },
      }).success,
    ).toBe(false);

    const controller = new AbortController();
    controller.abort();
    expect(
      rawDocumentRequestSchema.safeParse({ ...request, signal: controller.signal }).success,
    ).toBe(true);
  });

  it.each([
    ['inline_pdf', 'application/pdf'],
    ['inline_image', 'image/jpeg'],
    ['inline_image', 'image/png'],
  ] as const)('admits the exact %s/%s source pairing', (kind, mimeType) => {
    expect(
      rawDocumentRequestSchema.safeParse({
        source: { kind, bytes: new Uint8Array([1]), mimeType },
        classification: 'synthetic',
        correlationId: 'cor_raw_document_mime',
        timeoutMs: 1,
      }).success,
    ).toBe(true);
  });
});
