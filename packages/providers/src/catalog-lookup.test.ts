import { describe, expect, it } from 'vitest';

import {
  MAX_BOOK_CATALOG_CANDIDATES,
  MAX_TOY_CATALOG_CANDIDATES,
  bookCatalogCandidateSchema,
  bookCatalogLookupRequestSchema,
  isValidToyProductCode,
  normalizeIsbn,
  toyAbilityCandidateSchema,
  toyCatalogCandidateSchema,
  toyCatalogLookupRequestSchema,
  truncateUtf8Text,
  validateBookCatalogCandidateReferences,
  validateToyCatalogCandidateReferences,
} from './catalog-lookup.js';

describe('catalog lookup contracts', () => {
  it('only accepts the minimum public toy query and bounds its candidates', () => {
    const valid = {
      query: {
        name: '磁力片',
        brand: '测试品牌',
        model: 'T-12',
        barcode: '6901234567892',
        locale: 'zh-CN',
        region: 'CN',
      },
      limit: MAX_TOY_CATALOG_CANDIDATES,
      correlationId: 'catalog-1',
      timeoutMs: 1_000,
    };
    expect(toyCatalogLookupRequestSchema.safeParse(valid).success).toBe(true);
    expect(
      toyCatalogLookupRequestSchema.safeParse({
        ...valid,
        query: { barcode: '6901234567892', locale: 'zh-CN', region: 'CN' },
      }).success,
    ).toBe(true);
    expect(
      toyCatalogLookupRequestSchema.safeParse({
        ...valid,
        query: { brand: '测试品牌', model: 'T-12', locale: 'zh-CN', region: 'CN' },
      }).success,
    ).toBe(false);
    expect(
      toyCatalogLookupRequestSchema.safeParse({
        ...valid,
        query: { ...valid.query, childNickname: '不得发送' },
      }).success,
    ).toBe(false);
    expect(
      toyCatalogLookupRequestSchema.safeParse({
        ...valid,
        query: { ...valid.query, barcode: 'A_1-' },
      }).success,
    ).toBe(true);
    expect(
      toyCatalogLookupRequestSchema.safeParse({
        ...valid,
        query: { ...valid.query, barcode: '6901234567890' },
      }).success,
    ).toBe(false);
    expect(
      toyCatalogLookupRequestSchema.safeParse({
        ...valid,
        query: { ...valid.query, barcode: 'A.1234' },
      }).success,
    ).toBe(false);
    expect(
      toyCatalogLookupRequestSchema.safeParse({
        ...valid,
        limit: MAX_TOY_CATALOG_CANDIDATES + 1,
      }).success,
    ).toBe(false);
  });

  it('validates check digits only for numeric GTIN lengths and preserves bounded non-GTIN codes', () => {
    for (const value of ['96385074', '036000291452', '6901234567892', '10012345000017']) {
      expect(isValidToyProductCode(value)).toBe(true);
    }
    for (const value of ['96385075', '036000291453', '6901234567890', '10012345000018']) {
      expect(isValidToyProductCode(value)).toBe(false);
    }

    // Manufacturer SKUs and other non-GTIN product codes keep the existing
    // bounded ASCII syntax; they do not have a GS1 check digit to validate.
    expect(isValidToyProductCode('A_1-')).toBe(true);
    expect(isValidToyProductCode('1234567')).toBe(true);
  });

  it('requires ISBN or title, checks ISBN checksums, and bounds book candidates', () => {
    const base = {
      query: { isbn: '978-0-306-40615-7', locale: 'zh-CN' },
      limit: MAX_BOOK_CATALOG_CANDIDATES,
      correlationId: 'catalog-2',
      timeoutMs: 1_000,
    };
    expect(bookCatalogLookupRequestSchema.safeParse(base).success).toBe(true);
    expect(normalizeIsbn('978-0-306-40615-7')).toBe('9780306406157');
    expect(normalizeIsbn('0-306-40615-2')).toBe('0306406152');
    expect(normalizeIsbn('9780306406158')).toBeNull();
    expect(
      bookCatalogLookupRequestSchema.safeParse({ ...base, query: { locale: 'zh-CN' } }).success,
    ).toBe(false);
    expect(
      bookCatalogLookupRequestSchema.safeParse({
        ...base,
        query: { ...base.query, familyNote: '不得发送' },
      }).success,
    ).toBe(false);
  });

  it('keeps sourced statements and model inferences distinguishable', () => {
    expect(
      toyAbilityCandidateSchema.safeParse({
        dimension: 'fine_motor',
        mechanism: '抓取和拼接部件',
        applicableActivity: null,
        generation: 'source_statement',
        evidenceLevel: 'manufacturer',
        sourceIds: ['source:1'],
      }).success,
    ).toBe(true);
    expect(
      toyAbilityCandidateSchema.safeParse({
        dimension: 'fine_motor',
        mechanism: '抓取和拼接部件',
        applicableActivity: null,
        generation: 'source_statement',
        evidenceLevel: 'manufacturer',
        sourceIds: [],
      }).success,
    ).toBe(false);
    expect(
      toyAbilityCandidateSchema.safeParse({
        dimension: 'fine_motor',
        mechanism: '模型依据玩法推断',
        applicableActivity: null,
        generation: 'model_inference',
        evidenceLevel: 'manufacturer',
        sourceIds: ['source:1'],
      }).success,
    ).toBe(false);
  });

  it('accepts at most one candidate ability per controlled dimension', () => {
    const source = {
      sourceId: 'source:1',
      sourceType: 'manufacturer' as const,
      title: '厂商说明',
      url: 'https://example.com/toy',
      summary: null,
    };
    const ability = {
      dimension: 'fine_motor' as const,
      mechanism: '抓取和拼接部件',
      applicableActivity: null,
      generation: 'source_statement' as const,
      evidenceLevel: 'manufacturer' as const,
      sourceIds: ['source:1'],
    };
    const candidate = {
      externalId: 'toy:unique-abilities',
      name: '示例玩具',
      brand: null,
      series: null,
      model: null,
      barcode: null,
      manufacturer: null,
      toyTypes: [],
      playSummary: null,
      materialsSummary: null,
      advertisedAge: null,
      safetyNotice: null,
      imageUrl: null,
      sources: [source],
      fieldProvenance: [],
      abilities: [ability, { ...ability, mechanism: '重复维度说明' }],
    };

    expect(toyCatalogCandidateSchema.safeParse(candidate).success).toBe(false);
    const oneAbility = { ...candidate, abilities: [ability] };
    expect(
      toyCatalogCandidateSchema.safeParse({ ...oneAbility, name: '育'.repeat(66) }).success,
    ).toBe(true);
    expect(
      toyCatalogCandidateSchema.safeParse({ ...oneAbility, name: '育'.repeat(67) }).success,
    ).toBe(false);
    expect(
      toyCatalogCandidateSchema.safeParse({ ...oneAbility, brand: '牌'.repeat(41) }).success,
    ).toBe(false);
    const urlPrefix = 'https://example.com/';
    const boundaryUrl = `${urlPrefix}${'a'.repeat(2_048 - urlPrefix.length)}`;
    expect(
      toyCatalogCandidateSchema.safeParse({
        ...oneAbility,
        sources: [{ ...source, url: boundaryUrl }],
      }).success,
    ).toBe(true);
    const oversizedUrl = `${boundaryUrl}a`;
    expect(
      toyCatalogCandidateSchema.safeParse({
        ...oneAbility,
        sources: [{ ...source, url: oversizedUrl }],
      }).success,
    ).toBe(false);
  });

  it('canonicalizes only bounded credential-free HTTPS URLs without throwing on malformed input', () => {
    const baseSource = {
      sourceId: 'source:1',
      sourceType: 'manufacturer' as const,
      title: '厂商说明',
      url: 'https://EXAMPLE.com:443/a/../toy',
      summary: null,
    };
    const candidate = {
      externalId: 'toy:url-contract',
      name: '示例玩具',
      brand: null,
      series: null,
      model: null,
      barcode: 'A_1-',
      manufacturer: null,
      toyTypes: [],
      playSummary: null,
      materialsSummary: null,
      advertisedAge: null,
      safetyNotice: null,
      imageUrl: null,
      sources: [baseSource],
      fieldProvenance: [],
      abilities: [],
    };

    const parsed = toyCatalogCandidateSchema.safeParse(candidate);
    expect(parsed.success && parsed.data.sources[0]?.url).toBe('https://example.com/toy');
    expect(
      toyCatalogCandidateSchema.safeParse({ ...candidate, barcode: '6901234567890' }).success,
    ).toBe(false);
    expect(() =>
      toyCatalogCandidateSchema.safeParse({
        ...candidate,
        sources: [{ ...baseSource, url: 'not a URL %%%' }],
      }),
    ).not.toThrow();
    expect(
      toyCatalogCandidateSchema.safeParse({
        ...candidate,
        sources: [{ ...baseSource, url: 'not a URL %%%' }],
      }).success,
    ).toBe(false);
    expect(
      toyCatalogCandidateSchema.safeParse({
        ...candidate,
        sources: [{ ...baseSource, url: 'https://user:secret@example.com/toy' }],
      }).success,
    ).toBe(false);
    expect(
      toyCatalogCandidateSchema.safeParse({
        ...candidate,
        fieldProvenance: [{ field: 'publishedDate', sourceIds: ['source:1'] }],
      }).success,
    ).toBe(false);
    expect(
      toyCatalogCandidateSchema.safeParse({
        ...candidate,
        fieldProvenance: [
          { field: 'name', sourceIds: ['source:1'] },
          { field: 'name', sourceIds: ['source:1'] },
        ],
      }).success,
    ).toBe(false);
  });

  it('restricts provenance to unique domain fields', () => {
    const source = {
      sourceId: 'source:1',
      sourceType: 'bibliographic_database' as const,
      title: '书目来源',
      url: 'https://example.com/book',
      summary: null,
    };
    const book = {
      externalId: 'book:provenance',
      workId: null,
      editionId: null,
      title: '示例图书',
      subtitle: null,
      authors: [],
      translators: [],
      illustrators: [],
      publishers: [],
      publishedDate: null,
      editionStatement: null,
      binding: null,
      pageCount: null,
      languages: [],
      isbn10: null,
      isbn13: null,
      series: null,
      volume: null,
      subjects: [],
      audienceAge: null,
      summary: null,
      coverUrl: null,
      sources: [source],
      fieldProvenance: [{ field: 'title', sourceIds: ['source:1'] }],
    };

    expect(bookCatalogCandidateSchema.safeParse(book).success).toBe(true);
    expect(bookCatalogCandidateSchema.safeParse({ ...book, isbn13: '9780306406158' }).success).toBe(
      false,
    );
    expect(
      bookCatalogCandidateSchema.safeParse({
        ...book,
        fieldProvenance: [{ field: 'manufacturer', sourceIds: ['source:1'] }],
      }).success,
    ).toBe(false);
    expect(
      bookCatalogCandidateSchema.safeParse({
        ...book,
        fieldProvenance: [
          { field: 'title', sourceIds: ['source:1'] },
          { field: 'title', sourceIds: ['source:1'] },
        ],
      }).success,
    ).toBe(false);
  });

  it('requires source-backed provenance for every populated adoptable catalog field', () => {
    const source = {
      sourceId: 'source:1',
      sourceType: 'manufacturer' as const,
      title: '来源',
      url: 'https://example.com/item',
      summary: null,
    };
    const toy = toyCatalogCandidateSchema.parse({
      externalId: 'toy:provenance-complete',
      name: '示例玩具',
      brand: '示例品牌',
      series: null,
      model: null,
      barcode: null,
      manufacturer: null,
      toyTypes: [],
      playSummary: null,
      materialsSummary: null,
      advertisedAge: null,
      safetyNotice: null,
      imageUrl: null,
      sources: [source],
      fieldProvenance: [
        { field: 'name', sourceIds: ['source:1'] },
        { field: 'brand', sourceIds: ['source:1'] },
      ],
      abilities: [],
    });
    expect(validateToyCatalogCandidateReferences(toy)).toBe(true);
    expect(
      validateToyCatalogCandidateReferences({
        ...toy,
        fieldProvenance: [{ field: 'name', sourceIds: ['source:1'] }],
      }),
    ).toBe(false);

    const book = bookCatalogCandidateSchema.parse({
      externalId: 'book:provenance-complete',
      workId: null,
      editionId: null,
      title: '示例图书',
      subtitle: '副标题',
      authors: [],
      translators: [],
      illustrators: [],
      publishers: [],
      publishedDate: null,
      editionStatement: null,
      binding: null,
      pageCount: null,
      languages: [],
      isbn10: null,
      isbn13: null,
      series: null,
      volume: null,
      subjects: [],
      audienceAge: null,
      summary: null,
      coverUrl: null,
      sources: [{ ...source, sourceType: 'bibliographic_database' as const }],
      fieldProvenance: [
        { field: 'title', sourceIds: ['source:1'] },
        { field: 'subtitle', sourceIds: ['source:1'] },
      ],
    });
    expect(validateBookCatalogCandidateReferences(book)).toBe(true);
    expect(
      validateBookCatalogCandidateReferences({
        ...book,
        fieldProvenance: [{ field: 'title', sourceIds: ['source:1'] }],
      }),
    ).toBe(false);
  });

  it('truncates Chinese and emoji text on UTF-8 boundaries', () => {
    const truncated = truncateUtf8Text(`简介${'😀'.repeat(1_500)}结尾`, 4_000);
    expect(new TextEncoder().encode(truncated).byteLength).toBeLessThanOrEqual(4_000);
    expect(truncated.endsWith('\ud83d')).toBe(false);
    expect(truncated).toMatch(/^简介/u);
  });
});
