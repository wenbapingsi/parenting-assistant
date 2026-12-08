import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';

import type { PrincipalTransactionScope, Queryable } from './index.js';
import {
  LocalPilotBookAuthorityError,
  LocalPilotBookCapacityError,
  LocalPilotBookDuplicateConfirmationError,
  LocalPilotBookNotFoundError,
  LocalPilotBookPersistenceError,
  LocalPilotBookProfileRequiredError,
  LocalPilotBookReferencedError,
  LocalPilotBookValidationError,
  LocalPilotBookVersionConflictError,
  LocalPilotPrincipalTransactionPort,
  LocalPilotToyAuthorityError,
  LocalPilotToyCapacityError,
  LocalPilotToyNotFoundError,
  LocalPilotToyPersistenceError,
  LocalPilotToyProfileRequiredError,
  LocalPilotToyReferencedError,
  LocalPilotToyValidationError,
  LocalPilotToyVersionConflictError,
  NodeAes256GcmKeyringFieldProtector,
  PgLocalPilotBookRepository,
  PgLocalPilotToyRepository,
  type LocalPilotBookData,
  type LocalPilotBookGoalData,
  type LocalPilotBookReadingEventData,
  type LocalPilotToyAbilityLinkData,
  type LocalPilotToyChallengeData,
  type LocalPilotToyData,
  type LocalPilotToyPlayEventData,
} from './index.js';

const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000101',
  memberId: '00000000-0000-7000-8000-000000000102',
});
const TOY_ID = '00000000-0000-7000-8000-000000000111';
const ABILITY_ID = '00000000-0000-7000-8000-000000000112';
const CHALLENGE_ID = '00000000-0000-7000-8000-000000000113';
const SECOND_CHALLENGE_ID = '00000000-0000-7000-8000-000000000116';
const PLAY_EVENT_ID = '00000000-0000-7000-8000-000000000114';
const SECOND_PLAY_EVENT_ID = '00000000-0000-7000-8000-000000000117';
const BOOK_ID = '00000000-0000-7000-8000-000000000121';
const GOAL_ID = '00000000-0000-7000-8000-000000000122';
const SECOND_GOAL_ID = '00000000-0000-7000-8000-000000000124';
const READING_EVENT_ID = '00000000-0000-7000-8000-000000000123';
const SECOND_READING_EVENT_ID = '00000000-0000-7000-8000-000000000125';
const IDEMPOTENCY_KEY = 'resource-idempotency-key-001';
const NOW = new Date('2026-09-01T03:00:00.000Z');

const TOY: LocalPilotToyData = Object.freeze({
  name: '彩虹积木',
  brand: null,
  series: null,
  model: null,
  barcode: null,
  manufacturer: null,
  toyType: '积木',
  playDescription: null,
  material: null,
  recommendedAge: Object.freeze({ minimumMonths: 12, maximumMonths: 36 }),
  safetyNotes: null,
  acquiredOn: null,
  acquisitionMethod: null,
  tags: Object.freeze([]),
  notes: null,
  imageUrl: null,
  catalogSource: null,
  fieldSources: Object.freeze([]),
});
const ABILITY: LocalPilotToyAbilityLinkData = Object.freeze({
  dimension: 'fine_motor',
  summary: '抓握和堆叠',
  sourceType: 'professional_standard',
  derivation: 'source_statement',
  evidenceLevel: 'professional',
  sourceUrls: Object.freeze(['https://example.com/standard']),
  notes: null,
});
const CHALLENGE: LocalPilotToyChallengeData = Object.freeze({
  title: '独立堆三块',
  successCriteria: null,
  sortOrder: 1,
});
const PLAY_EVENT: LocalPilotToyPlayEventData = Object.freeze({
  occurredOn: '2026-08-20',
  challengeId: CHALLENGE_ID,
  playMode: 'independent',
  observationStage: 'completed_independently',
  notes: '完成一次',
});
const BOOK: LocalPilotBookData = Object.freeze({
  title: '小熊晚安',
  subtitle: null,
  authors: Object.freeze(['作者']),
  translators: Object.freeze([]),
  illustrators: Object.freeze([]),
  publisher: null,
  publishedOn: null,
  edition: null,
  binding: null,
  pageCount: null,
  language: 'zh-CN',
  isbn10: null,
  isbn13: null,
  series: null,
  volumeNumber: null,
  subjects: Object.freeze([]),
  bookType: '绘本',
  recommendedAge: Object.freeze({ minimumMonths: 12, maximumMonths: 48 }),
  description: null,
  coverUrl: null,
  acquiredOn: null,
  acquisitionMethod: null,
  tags: Object.freeze([]),
  notes: null,
  catalogSource: null,
  fieldSources: Object.freeze([]),
});
const GOAL: LocalPilotBookGoalData = Object.freeze({
  type: 'comprehension',
  title: '说出主角',
  successCriteria: null,
  sortOrder: 1,
});
const READING_EVENT: LocalPilotBookReadingEventData = Object.freeze({
  occurredOn: '2026-08-20',
  goalId: GOAL_ID,
  readingMode: 'co_reading',
  observationStage: 'exploring',
  comprehensionSignals: Object.freeze(['recognition'] as const),
  notes: '能指出小熊',
});

describe('local-pilot toy and book repositories', () => {
  it.each(['caregiver', 'co_guardian'] as const)(
    'rechecks the %s role before reading rows for restricted operations',
    async (role) => {
      const harness = resourceHarness(async (sql) => {
        if (sql.includes('FROM local_pilot_households'))
          return rows([{ id: PRINCIPAL.householdId }]);
        if (sql.includes('FROM local_pilot_members'))
          return rows([{ role, system_admin: role === 'co_guardian' }]);
        return failUnexpectedQuery(sql);
      });
      const toy = { principal: PRINCIPAL, toyId: TOY_ID, expectedVersion: 1 };
      const book = { principal: PRINCIPAL, bookId: BOOK_ID, expectedVersion: 1 };
      await expect(harness.toys.archive(toy)).rejects.toBeInstanceOf(LocalPilotToyAuthorityError);
      await expect(harness.books.restore(book)).rejects.toBeInstanceOf(
        LocalPilotBookAuthorityError,
      );
      await expect(
        harness.toys.retireChallenge({ ...toy, challengeId: CHALLENGE_ID }),
      ).rejects.toBeInstanceOf(LocalPilotToyAuthorityError);
      await expect(harness.books.retireGoal({ ...book, goalId: GOAL_ID })).rejects.toBeInstanceOf(
        LocalPilotBookAuthorityError,
      );
      await expect(
        harness.toys.deleteAbilityLink({ ...toy, abilityLinkId: ABILITY_ID }),
      ).rejects.toBeInstanceOf(LocalPilotToyAuthorityError);
      if (role === 'caregiver') {
        await expect(
          harness.toys.deleteToy({ ...toy, confirmCascade: true }),
        ).rejects.toBeInstanceOf(LocalPilotToyAuthorityError);
        await expect(
          harness.books.deleteBook({ ...book, confirmCascade: true }),
        ).rejects.toBeInstanceOf(LocalPilotBookAuthorityError);
        await expect(
          harness.toys.deleteChallenge({ ...toy, challengeId: CHALLENGE_ID }),
        ).rejects.toBeInstanceOf(LocalPilotToyAuthorityError);
        await expect(harness.books.deleteGoal({ ...book, goalId: GOAL_ID })).rejects.toBeInstanceOf(
          LocalPilotBookAuthorityError,
        );
        await expect(
          harness.toys.deletePlayEvent({ ...toy, eventId: PLAY_EVENT_ID }),
        ).rejects.toBeInstanceOf(LocalPilotToyAuthorityError);
        await expect(
          harness.books.deleteReadingEvent({ ...book, eventId: READING_EVENT_ID }),
        ).rejects.toBeInstanceOf(LocalPilotBookAuthorityError);
      }
    },
  );

  it('enforces exact evidence levels and unambiguous catalog provenance before DB access', async () => {
    const harness = resourceHarness(async () => failUnexpectedQuery());
    await expect(
      harness.toys.createAbilityLink({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        abilityLinkId: ABILITY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...ABILITY, evidenceLevel: 'inference_only' },
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy: {
          ...TOY,
          fieldSources: [{ field: 'name', origin: 'catalog', providerId: null, sourceUrl: null }],
        },
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy: { ...TOY, imageUrl: 'https://user:password@example.com/toy.png' },
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy: { ...TOY, imageUrl: `https://example.com/${'中'.repeat(600)}` },
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.books.create({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        book: { ...BOOK, isbn13: '9780306406158' },
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());
    await expect(
      harness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy: {
          ...TOY,
          fieldSources: [
            { field: 'name', origin: 'user', providerId: null, sourceUrl: null },
            { field: 'name', origin: 'user', providerId: null, sourceUrl: null },
          ],
        },
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
  });

  it('replays an existing ability link before checking duplicate dimensions', async () => {
    const protector = protectorForTest();
    const abilityRow = await protectedRow(
      protector,
      'child-toy-ability-link/v1',
      'local-pilot-child-toy-ability-link:v1',
      ABILITY_ID,
      ABILITY,
      { parent_id: TOY_ID },
    );
    const queries: string[] = [];
    const harness = resourceHarness(async (text) => {
      queries.push(text);
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_ability_links') && text.includes('id = $3')) {
        return rows([abilityRow]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      harness.toys.createAbilityLink({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        abilityLinkId: ABILITY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: ABILITY,
      }),
    ).resolves.toMatchObject({ abilityLinkId: ABILITY_ID, link: ABILITY });
    expect(
      queries.filter(
        (text) =>
          text.includes('FROM local_pilot_child_toy_ability_links') &&
          text.includes('ORDER BY created_at'),
      ),
    ).toHaveLength(0);
  });

  it('preserves bounded publication-date source text from catalog records', async () => {
    const protector = protectorForTest();
    const harness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([]);
      if (text.includes('INSERT INTO local_pilot_child_books')) {
        return rows([
          {
            household_id: PRINCIPAL.householdId,
            id: BOOK_ID,
            version: 1,
            status: 'active',
            payload_ciphertext: values?.[2],
            created_at: NOW,
            updated_at: NOW,
            archived_at: null,
          },
        ]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      harness.books.create({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        book: { ...BOOK, publishedOn: '2020年6月' },
      }),
    ).resolves.toMatchObject({ book: { publishedOn: '2020年6月' } });

    await expect(
      harness.books.create({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        book: { ...BOOK, publishedOn: '日期'.repeat(21) },
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());

    const toyHarness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([]);
      if (text.includes('INSERT INTO local_pilot_child_toys')) {
        return rows([
          {
            household_id: PRINCIPAL.householdId,
            id: TOY_ID,
            version: 1,
            status: 'active',
            payload_ciphertext: values?.[2],
            created_at: NOW,
            updated_at: NOW,
            archived_at: null,
          },
        ]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.update({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        expectedVersion: 1,
        toy: TOY,
      }),
    ).rejects.toEqual(new LocalPilotToyNotFoundError());
    await expect(
      toyHarness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy: { ...TOY, material: '木质\n水性漆' },
      }),
    ).resolves.toMatchObject({ toy: { material: '木质\n水性漆' } });
  });

  it('rejects an ability update that duplicates another link dimension while excluding itself', async () => {
    const protector = protectorForTest();
    const otherAbilityId = '00000000-0000-7000-8000-000000000115';
    const current = await protectedRow(
      protector,
      'child-toy-ability-link/v1',
      'local-pilot-child-toy-ability-link:v1',
      ABILITY_ID,
      ABILITY,
      { parent_id: TOY_ID },
    );
    const languageAbility: LocalPilotToyAbilityLinkData = {
      ...ABILITY,
      dimension: 'language_communication',
      summary: '命名和表达',
    };
    const other = await protectedRow(
      protector,
      'child-toy-ability-link/v1',
      'local-pilot-child-toy-ability-link:v1',
      otherAbilityId,
      languageAbility,
      { parent_id: TOY_ID },
    );
    let updateCount = 0;
    const conflictingHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_ability_links') && text.includes('id = $3')) {
        return rows([current]);
      }
      if (
        text.includes('FROM local_pilot_child_toy_ability_links') &&
        text.includes('ORDER BY created_at')
      ) {
        return rows([current, other]);
      }
      if (text.includes('UPDATE local_pilot_child_toy_ability_links')) {
        updateCount += 1;
        return rows([]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      conflictingHarness.toys.updateAbilityLink({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        abilityLinkId: ABILITY_ID,
        expectedVersion: 1,
        data: languageAbility,
      }),
    ).rejects.toEqual(new LocalPilotToyVersionConflictError());
    expect(updateCount).toBe(0);

    const unchangedHarness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_ability_links') && text.includes('id = $3')) {
        return rows([current]);
      }
      if (
        text.includes('FROM local_pilot_child_toy_ability_links') &&
        text.includes('ORDER BY created_at')
      ) {
        return rows([current]);
      }
      if (text.includes('UPDATE local_pilot_child_toy_ability_links')) {
        return rows([{ ...current, version: 2, payload_ciphertext: values?.[4] }]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      unchangedHarness.toys.updateAbilityLink({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        abilityLinkId: ABILITY_ID,
        expectedVersion: 1,
        data: ABILITY,
      }),
    ).resolves.toMatchObject({ version: 2, link: ABILITY });
  });

  it('allows referenced challenges and goals to retire while blocking their rewrite', async () => {
    const protector = protectorForTest();
    const challenge = await protectedRow(
      protector,
      'child-toy-challenge/v1',
      'local-pilot-child-toy-challenge:v1',
      CHALLENGE_ID,
      CHALLENGE,
      { parent_id: TOY_ID, status: 'active' },
    );
    const retiredChallenge = { ...challenge, version: 2, status: 'retired', retired_at: NOW };
    let referenceChecks = 0;
    const retireHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_challenges')) return rows([challenge]);
      if (text.includes('reference_count')) {
        referenceChecks += 1;
        return rows([{ reference_count: 1 }]);
      }
      if (text.includes('UPDATE local_pilot_child_toy_challenges')) return rows([retiredChallenge]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      retireHarness.toys.retireChallenge({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        challengeId: CHALLENGE_ID,
        expectedVersion: 1,
      }),
    ).resolves.toMatchObject({ status: 'retired', version: 2 });
    expect(referenceChecks).toBe(0);

    const updateHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_challenges')) return rows([challenge]);
      if (text.includes('reference_count')) return rows([{ reference_count: 1 }]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      updateHarness.toys.updateChallenge({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        challengeId: CHALLENGE_ID,
        expectedVersion: 1,
        data: { ...CHALLENGE, title: '改写历史目标' },
      }),
    ).rejects.toEqual(new LocalPilotToyReferencedError());
    await expect(
      updateHarness.toys.deleteChallenge({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        challengeId: CHALLENGE_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotToyReferencedError());

    const goal = await protectedRow(
      protector,
      'child-book-goal/v1',
      'local-pilot-child-book-goal:v1',
      GOAL_ID,
      GOAL,
      { parent_id: BOOK_ID, status: 'active' },
    );
    let goalReferenceChecks = 0;
    const goalRetireHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_goals')) return rows([goal]);
      if (text.includes('reference_count')) {
        goalReferenceChecks += 1;
        return rows([{ reference_count: 1 }]);
      }
      if (text.includes('UPDATE local_pilot_child_book_goals')) {
        return rows([{ ...goal, version: 2, status: 'retired', retired_at: NOW }]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      goalRetireHarness.books.retireGoal({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        goalId: GOAL_ID,
        expectedVersion: 1,
      }),
    ).resolves.toMatchObject({ status: 'retired', version: 2 });
    expect(goalReferenceChecks).toBe(0);

    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_goals')) return rows([goal]);
      if (text.includes('reference_count')) return rows([{ reference_count: 1 }]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.updateGoal({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        goalId: GOAL_ID,
        expectedVersion: 1,
        data: { ...GOAL, title: '改写历史目标' },
      }),
    ).rejects.toEqual(new LocalPilotBookReferencedError());
  });

  it('orders challenges and reading goals by their decrypted sort order', async () => {
    const protector = protectorForTest();
    const firstChallenge = await protectedRow(
      protector,
      'child-toy-challenge/v1',
      'local-pilot-child-toy-challenge:v1',
      CHALLENGE_ID,
      CHALLENGE,
      { parent_id: TOY_ID, status: 'active' },
    );
    const secondChallenge = await protectedRow(
      protector,
      'child-toy-challenge/v1',
      'local-pilot-child-toy-challenge:v1',
      SECOND_CHALLENGE_ID,
      { ...CHALLENGE, title: '独立堆五块', sortOrder: 2 },
      { parent_id: TOY_ID, status: 'active' },
    );
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_challenges')) {
        return rows([secondChallenge, firstChallenge]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.listChallenges({ principal: PRINCIPAL, toyId: TOY_ID }),
    ).resolves.toMatchObject([
      { challengeId: CHALLENGE_ID, challenge: { sortOrder: 1 } },
      { challengeId: SECOND_CHALLENGE_ID, challenge: { sortOrder: 2 } },
    ]);

    const firstGoal = await protectedRow(
      protector,
      'child-book-goal/v1',
      'local-pilot-child-book-goal:v1',
      GOAL_ID,
      GOAL,
      { parent_id: BOOK_ID, status: 'active' },
    );
    const secondGoal = await protectedRow(
      protector,
      'child-book-goal/v1',
      'local-pilot-child-book-goal:v1',
      SECOND_GOAL_ID,
      { ...GOAL, title: '复述主要情节', sortOrder: 2 },
      { parent_id: BOOK_ID, status: 'active' },
    );
    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_goals')) {
        return rows([secondGoal, firstGoal]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.listGoals({ principal: PRINCIPAL, bookId: BOOK_ID }),
    ).resolves.toMatchObject([
      { goalId: GOAL_ID, goal: { sortOrder: 1 } },
      { goalId: SECOND_GOAL_ID, goal: { sortOrder: 2 } },
    ]);
  });

  it('rejects nested mutations after their parent resource is archived', async () => {
    const protector = protectorForTest();
    const archivedToy = {
      ...(await toyRow(protector)),
      status: 'archived',
      archived_at: NOW,
    };
    const challenge = await protectedRow(
      protector,
      'child-toy-challenge/v1',
      'local-pilot-child-toy-challenge:v1',
      CHALLENGE_ID,
      CHALLENGE,
      { parent_id: TOY_ID, status: 'active' },
    );
    const toyHarness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([archivedToy]);
      if (text.includes('FROM local_pilot_child_toy_challenges') && text.includes('id = $3')) {
        return values?.[2] === SECOND_CHALLENGE_ID ? rows([]) : rows([challenge]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.update({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        expectedVersion: 1,
        toy: TOY,
      }),
    ).rejects.toEqual(new LocalPilotToyVersionConflictError());
    await expect(
      toyHarness.toys.deleteToy({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        expectedVersion: 1,
        confirmCascade: true,
      }),
    ).rejects.toEqual(new LocalPilotToyVersionConflictError());
    await expect(
      toyHarness.toys.createChallenge({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        challengeId: SECOND_CHALLENGE_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...CHALLENGE, sortOrder: 2 },
      }),
    ).rejects.toEqual(new LocalPilotToyVersionConflictError());
    await expect(
      toyHarness.toys.updateChallenge({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        challengeId: CHALLENGE_ID,
        expectedVersion: 1,
        data: CHALLENGE,
      }),
    ).rejects.toEqual(new LocalPilotToyVersionConflictError());
    await expect(
      toyHarness.toys.retireChallenge({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        challengeId: CHALLENGE_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotToyVersionConflictError());
    await expect(
      toyHarness.toys.deleteChallenge({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        challengeId: CHALLENGE_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotToyVersionConflictError());

    const archivedBook = {
      ...(await bookRow(protector)),
      status: 'archived',
      archived_at: NOW,
    };
    const goal = await protectedRow(
      protector,
      'child-book-goal/v1',
      'local-pilot-child-book-goal:v1',
      GOAL_ID,
      GOAL,
      { parent_id: BOOK_ID, status: 'active' },
    );
    const bookHarness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([archivedBook]);
      if (text.includes('FROM local_pilot_child_book_goals') && text.includes('id = $3')) {
        return values?.[2] === SECOND_GOAL_ID ? rows([]) : rows([goal]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.update({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        expectedVersion: 1,
        book: BOOK,
      }),
    ).rejects.toEqual(new LocalPilotBookVersionConflictError());
    await expect(
      bookHarness.books.deleteBook({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        expectedVersion: 1,
        confirmCascade: true,
      }),
    ).rejects.toEqual(new LocalPilotBookVersionConflictError());
    await expect(
      bookHarness.books.createGoal({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        goalId: SECOND_GOAL_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...GOAL, sortOrder: 2 },
      }),
    ).rejects.toEqual(new LocalPilotBookVersionConflictError());
    await expect(
      bookHarness.books.updateGoal({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        goalId: GOAL_ID,
        expectedVersion: 1,
        data: GOAL,
      }),
    ).rejects.toEqual(new LocalPilotBookVersionConflictError());
    await expect(
      bookHarness.books.retireGoal({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        goalId: GOAL_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotBookVersionConflictError());
    await expect(
      bookHarness.books.deleteGoal({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        goalId: GOAL_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotBookVersionConflictError());
  });

  it('paginates play and reading timelines by occurrence date before creation time', async () => {
    const protector = protectorForTest();
    const newerPlay = await protectedRow(
      protector,
      'child-toy-play-event/v1',
      'local-pilot-child-toy-play-event:v1',
      PLAY_EVENT_ID,
      { ...PLAY_EVENT, occurredOn: '2026-08-20' },
      { parent_id: TOY_ID, occurred_on: new Date(2026, 7, 20) },
    );
    const olderPlay = await protectedRow(
      protector,
      'child-toy-play-event/v1',
      'local-pilot-child-toy-play-event:v1',
      SECOND_PLAY_EVENT_ID,
      { ...PLAY_EVENT, occurredOn: '2026-07-20' },
      { parent_id: TOY_ID, occurred_on: new Date(2026, 6, 20) },
    );
    let toyListSql = '';
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_play_events')) {
        toyListSql = text;
        return rows([newerPlay, olderPlay]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    const toyPage = await toyHarness.toys.listPlayEvents({
      principal: PRINCIPAL,
      toyId: TOY_ID,
      limit: 1,
    });
    expect(toyPage.items).toMatchObject([{ event: { occurredOn: '2026-08-20' } }]);
    expect(decodeTestCursor(toyPage.nextCursor)).toEqual([
      '2026-08-20',
      NOW.toISOString(),
      PLAY_EVENT_ID,
    ]);
    expect(toyListSql).toContain('ORDER BY occurred_on DESC, created_at DESC, id DESC');

    const newerReading = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      READING_EVENT_ID,
      { ...READING_EVENT, occurredOn: '2026-08-20' },
      { parent_id: BOOK_ID, occurred_on: new Date(2026, 7, 20) },
    );
    const olderReading = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      SECOND_READING_EVENT_ID,
      { ...READING_EVENT, occurredOn: '2026-07-20' },
      { parent_id: BOOK_ID, occurred_on: new Date(2026, 6, 20) },
    );
    let bookListSql = '';
    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_reading_events')) {
        bookListSql = text;
        return rows([newerReading, olderReading]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    const bookPage = await bookHarness.books.listReadingEvents({
      principal: PRINCIPAL,
      bookId: BOOK_ID,
      limit: 1,
    });
    expect(bookPage.items).toMatchObject([{ event: { occurredOn: '2026-08-20' } }]);
    expect(decodeTestCursor(bookPage.nextCursor)).toEqual([
      '2026-08-20',
      NOW.toISOString(),
      READING_EVENT_ID,
    ]);
    expect(bookListSql).toContain('ORDER BY occurred_on DESC, created_at DESC, id DESC');
  });

  it('replays dated event creation with the indexed occurrence date intact', async () => {
    const protector = protectorForTest();
    const playEvent = await protectedRow(
      protector,
      'child-toy-play-event/v1',
      'local-pilot-child-toy-play-event:v1',
      PLAY_EVENT_ID,
      PLAY_EVENT,
      { parent_id: TOY_ID, occurred_on: new Date(2026, 7, 20) },
    );
    let toyReplaySql = '';
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_play_events')) {
        toyReplaySql = text;
        return rows([playEvent]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.createPlayEvent({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        eventId: PLAY_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: PLAY_EVENT,
      }),
    ).resolves.toMatchObject({ eventId: PLAY_EVENT_ID, event: PLAY_EVENT });
    expect(toyReplaySql).toContain('occurred_on');

    const readingEvent = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      READING_EVENT_ID,
      READING_EVENT,
      { parent_id: BOOK_ID, occurred_on: new Date(2026, 7, 20) },
    );
    let bookReplaySql = '';
    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_reading_events')) {
        bookReplaySql = text;
        return rows([readingEvent]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.createReadingEvent({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        eventId: READING_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: READING_EVENT,
      }),
    ).resolves.toMatchObject({ eventId: READING_EVENT_ID, event: READING_EVENT });
    expect(bookReplaySql).toContain('occurred_on');
  });

  it('rejects non-midnight Date values that cannot be PostgreSQL date results', async () => {
    const protector = protectorForTest();
    const readingEvent = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      READING_EVENT_ID,
      READING_EVENT,
      { parent_id: BOOK_ID, occurred_on: new Date(2026, 7, 20, 0, 0, 1) },
    );
    const harness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households')) {
        return rows([{ id: PRINCIPAL.householdId }]);
      }
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_reading_events')) {
        return rows([readingEvent]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      harness.books.listReadingEvents({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        limit: 10,
      }),
    ).rejects.toEqual(new LocalPilotBookPersistenceError());
  });

  it('lets a co-guardian validate confirmed-profile dates without requesting a profile row lock', async () => {
    const protector = protectorForTest();
    const profile = await profileCiphertext(protector);
    const playEvent = { ...PLAY_EVENT, challengeId: null };
    const playEventRow = await protectedRow(
      protector,
      'child-toy-play-event/v1',
      'local-pilot-child-toy-play-event:v1',
      PLAY_EVENT_ID,
      playEvent,
      { parent_id: TOY_ID, occurred_on: new Date(2026, 7, 20) },
    );
    let toyProfileSql = '';
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        toyProfileSql = text;
        return rows([
          { household_id: PRINCIPAL.householdId, version: 1, profile_ciphertext: profile },
        ]);
      }
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_play_events') && text.includes('id = $3')) {
        return rows([]);
      }
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('INSERT INTO local_pilot_child_toy_play_events')) {
        return rows([playEventRow]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      toyHarness.toys.createPlayEvent({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        eventId: PLAY_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: playEvent,
      }),
    ).resolves.toMatchObject({ eventId: PLAY_EVENT_ID, event: playEvent });
    expect(toyProfileSql).toContain("status = 'confirmed'");
    expect(toyProfileSql).not.toMatch(/\bFOR (?:SHARE|UPDATE)\b/u);

    const readingEvent = { ...READING_EVENT, goalId: null };
    const readingEventRow = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      READING_EVENT_ID,
      readingEvent,
      { parent_id: BOOK_ID, occurred_on: new Date(2026, 7, 20) },
    );
    let bookProfileSql = '';
    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        bookProfileSql = text;
        return rows([
          { household_id: PRINCIPAL.householdId, version: 1, profile_ciphertext: profile },
        ]);
      }
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_reading_events') && text.includes('id = $3')) {
        return rows([]);
      }
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('INSERT INTO local_pilot_child_book_reading_events')) {
        return rows([readingEventRow]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      bookHarness.books.createReadingEvent({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        eventId: READING_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: readingEvent,
      }),
    ).resolves.toMatchObject({ eventId: READING_EVENT_ID, event: readingEvent });
    expect(bookProfileSql).toContain("status = 'confirmed'");
    expect(bookProfileSql).not.toMatch(/\bFOR (?:SHARE|UPDATE)\b/u);
  });

  it('still requires a confirmed profile for both kinds of dated child-resource event', async () => {
    const protector = protectorForTest();
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) return rows([]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_play_events')) return rows([]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.createPlayEvent({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        eventId: PLAY_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...PLAY_EVENT, challengeId: null },
      }),
    ).rejects.toEqual(new LocalPilotToyProfileRequiredError());

    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) return rows([]);
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_reading_events')) return rows([]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.createReadingEvent({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        eventId: READING_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...READING_EVENT, goalId: null },
      }),
    ).rejects.toEqual(new LocalPilotBookProfileRequiredError());
  });

  it('still rejects child-resource events dated before the confirmed birth date', async () => {
    const protector = protectorForTest();
    const profile = await profileCiphertext(protector);
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          { household_id: PRINCIPAL.householdId, version: 1, profile_ciphertext: profile },
        ]);
      }
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_play_events')) return rows([]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.createPlayEvent({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        eventId: PLAY_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...PLAY_EVENT, occurredOn: '2024-05-19', challengeId: null },
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());

    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          { household_id: PRINCIPAL.householdId, version: 1, profile_ciphertext: profile },
        ]);
      }
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_reading_events')) return rows([]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.createReadingEvent({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        eventId: READING_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...READING_EVENT, occurredOn: '2024-05-19', goalId: null },
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());
  });

  it('edits historical events without requiring an unchanged retired target to be active', async () => {
    const protector = protectorForTest();
    const current = await protectedRow(
      protector,
      'child-toy-play-event/v1',
      'local-pilot-child-toy-play-event:v1',
      PLAY_EVENT_ID,
      PLAY_EVENT,
      { parent_id: TOY_ID, occurred_on: PLAY_EVENT.occurredOn },
    );
    const profile = await profileCiphertext(protector);
    const changed = { ...PLAY_EVENT, notes: '补充观察' };
    const harness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'caregiver', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          { household_id: PRINCIPAL.householdId, version: 1, profile_ciphertext: profile },
        ]);
      }
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_play_events')) return rows([current]);
      if (text.includes('FROM local_pilot_child_toy_challenges')) return failUnexpectedQuery(text);
      if (text.includes('UPDATE local_pilot_child_toy_play_events')) {
        return rows([{ ...current, version: 2, payload_ciphertext: values?.[4] }]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      harness.toys.updatePlayEvent({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        eventId: PLAY_EVENT_ID,
        expectedVersion: 1,
        data: changed,
      }),
    ).resolves.toMatchObject({ version: 2, event: changed });
  });

  it('applies the 5,000 event capacity per household, not per parent', async () => {
    const protector = protectorForTest();
    const profile = await profileCiphertext(protector);
    let toyCountQuery = '';
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          { household_id: PRINCIPAL.householdId, version: 1, profile_ciphertext: profile },
        ]);
      }
      if (text.includes('FROM local_pilot_child_toys')) return rows([await toyRow(protector)]);
      if (text.includes('FROM local_pilot_child_toy_play_events') && text.includes('id = $3'))
        return rows([]);
      if (text.includes('retained_count')) {
        toyCountQuery = text;
        return rows([{ retained_count: 5_000 }]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.createPlayEvent({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        eventId: PLAY_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...PLAY_EVENT, challengeId: null },
      }),
    ).rejects.toEqual(new LocalPilotToyCapacityError());
    expect(toyCountQuery).not.toContain('toy_id = $2');

    let bookCountQuery = '';
    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          { household_id: PRINCIPAL.householdId, version: 1, profile_ciphertext: profile },
        ]);
      }
      if (text.includes('FROM local_pilot_child_books')) return rows([await bookRow(protector)]);
      if (text.includes('FROM local_pilot_child_book_reading_events') && text.includes('id = $3'))
        return rows([]);
      if (text.includes('retained_count')) {
        bookCountQuery = text;
        return rows([{ retained_count: 5_000 }]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.createReadingEvent({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        eventId: READING_EVENT_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        data: { ...READING_EVENT, goalId: null },
      }),
    ).rejects.toEqual(new LocalPilotBookCapacityError());
    expect(bookCountQuery).not.toContain('book_id = $2');
  });

  it('maps only PostgreSQL unique violations to conflicts and preserves infrastructure failures', async () => {
    const protector = protectorForTest();
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([]);
      if (text.includes('INSERT INTO local_pilot_child_toys'))
        throw Object.assign(new Error('down'), { code: '08006' });
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy: TOY,
      }),
    ).rejects.toEqual(new LocalPilotToyPersistenceError());

    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([]);
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('INSERT INTO local_pilot_child_books'))
        throw Object.assign(new Error('down'), { code: '08006' });
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      bookHarness.books.create({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        book: BOOK,
      }),
    ).rejects.toEqual(new LocalPilotBookPersistenceError());
  });

  it('rejects invalid assistant-context selectors and terms before DB access', async () => {
    const harness = resourceHarness(async () => failUnexpectedQuery());

    await expect(
      harness.toys.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.toys.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'recent',
        terms: ['积木'],
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.toys.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: ['Ａ', 'a'],
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.books.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());
    await expect(
      harness.toys.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: ['积木'],
        target: { resourceId: TOY_ID, version: 1 },
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.books.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
        target: { resourceId: BOOK_ID, version: 0 },
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());
    await expect(
      harness.books.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'recent',
        terms: ['小熊'],
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());
    await expect(
      harness.toys.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'inventory',
        terms: ['积木'],
      }),
    ).rejects.toEqual(new LocalPilotToyValidationError());
    await expect(
      harness.books.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'inventory',
        terms: [],
        target: { resourceId: BOOK_ID, version: 1 },
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());
  });

  it('returns active toy and book inventory without requiring or loading events', async () => {
    const protector = protectorForTest();
    const archivedToyId = '00000000-0000-7000-8000-000000000126';
    const archivedBookId = '00000000-0000-7000-8000-000000000127';
    const toyRows = [
      await protectedRow(protector, 'child-toy/v1', 'local-pilot-child-toy:v1', TOY_ID, TOY, {
        status: 'active',
        archived_at: null,
      }),
      await protectedRow(
        protector,
        'child-toy/v1',
        'local-pilot-child-toy:v1',
        archivedToyId,
        { ...TOY, name: '已归档玩具' },
        { status: 'archived', archived_at: NOW },
      ),
    ];
    const bookRows = [
      await protectedRow(protector, 'child-book/v1', 'local-pilot-child-book:v1', BOOK_ID, BOOK, {
        status: 'active',
        archived_at: null,
      }),
      await protectedRow(
        protector,
        'child-book/v1',
        'local-pilot-child-book:v1',
        archivedBookId,
        { ...BOOK, title: '已归档图书' },
        { status: 'archived', archived_at: NOW },
      ),
    ];
    const toyQueries: string[] = [];
    const toyHarness = resourceHarness(async (text, values) => {
      toyQueries.push(text);
      if (text.includes('FROM local_pilot_households')) {
        return rows([{ id: PRINCIPAL.householdId }]);
      }
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_toys')) {
        expect(text).toContain("status = 'active'");
        expect(text).toContain('ORDER BY updated_at DESC, id DESC');
        expect(values).toEqual([PRINCIPAL.householdId, 5]);
        return rows(
          toyRows.filter((row) => (row as Readonly<{ status?: unknown }>).status === 'active'),
        );
      }
      return failUnexpectedQuery(text);
    }, protector);

    const toyContext = await toyHarness.toys.readAssistantContext({
      principal: PRINCIPAL,
      selector: 'inventory',
      terms: [],
    });

    expect(toyQueries).toHaveLength(3);
    expect(toyQueries).not.toEqual(
      expect.arrayContaining([expect.stringContaining('local_pilot_child_toy_play_events')]),
    );
    expect(toyContext).toMatchObject({ selector: 'inventory', events: [] });
    expect(toyContext.resources.map(({ toyId }) => toyId)).toEqual([TOY_ID]);
    expect(toyContext.resources.map(({ toyId }) => toyId)).not.toContain(archivedToyId);
    expect(toyContext.potentialAbilityLinks).toEqual([]);
    expect(toyContext.challenges).toEqual([]);

    const bookQueries: string[] = [];
    const bookHarness = resourceHarness(async (text, values) => {
      bookQueries.push(text);
      if (text.includes('FROM local_pilot_households')) {
        return rows([{ id: PRINCIPAL.householdId }]);
      }
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) {
        expect(text).toContain("status = 'active'");
        expect(text).toContain('ORDER BY updated_at DESC, id DESC');
        expect(values).toEqual([PRINCIPAL.householdId, 5]);
        return rows(
          bookRows.filter((row) => (row as Readonly<{ status?: unknown }>).status === 'active'),
        );
      }
      return failUnexpectedQuery(text);
    }, protector);

    const bookContext = await bookHarness.books.readAssistantContext({
      principal: PRINCIPAL,
      selector: 'inventory',
      terms: [],
    });

    expect(bookQueries).toHaveLength(3);
    expect(bookQueries).not.toEqual(
      expect.arrayContaining([expect.stringContaining('local_pilot_child_book_reading_events')]),
    );
    expect(bookContext).toMatchObject({ selector: 'inventory', events: [] });
    expect(bookContext.resources.map(({ bookId }) => bookId)).toEqual([BOOK_ID]);
    expect(bookContext.resources.map(({ bookId }) => bookId)).not.toContain(archivedBookId);
    expect(bookContext.goals).toEqual([]);
  });

  it('builds a bounded toy assistant projection with deterministic matching and no N+1 queries', async () => {
    const protector = protectorForTest();
    const toyIds = [
      '00000000-0000-7000-8000-000000000131',
      '00000000-0000-7000-8000-000000000132',
      '00000000-0000-7000-8000-000000000133',
      '00000000-0000-7000-8000-000000000134',
      '00000000-0000-7000-8000-000000000135',
      '00000000-0000-7000-8000-000000000136',
    ] as const;
    const names = [
      '彩虹积木套装',
      '儿童彩虹积木',
      '彩虹积木',
      '彩虹积木旅行版',
      '木制彩虹积木',
      '彩虹积木大颗粒版',
    ] as const;
    const candidateRows = await Promise.all(
      toyIds.map(
        async (toyId, index) =>
          await protectedRow(
            protector,
            'child-toy/v1',
            'local-pilot-child-toy:v1',
            toyId,
            { ...TOY, name: names[index] },
            { status: 'active', archived_at: null },
          ),
      ),
    );
    const longNote = '🙂'.repeat(301);
    const eventRow = await protectedRow(
      protector,
      'child-toy-play-event/v1',
      'local-pilot-child-toy-play-event:v1',
      '00000000-0000-7000-8000-000000000137',
      { ...PLAY_EVENT, challengeId: null, notes: longNote },
      {
        parent_id: toyIds[2],
        occurred_on: PLAY_EVENT.occurredOn,
        version: 4,
      },
    );
    const queries: string[] = [];
    let selectedParentIds: readonly unknown[] | undefined;
    const harness = resourceHarness(async (text, values) => {
      queries.push(text);
      if (text.includes('FROM local_pilot_households')) {
        expect(text).toContain('FOR SHARE OF household');
        return rows([{ id: PRINCIPAL.householdId }]);
      }
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_toy_play_events')) {
        selectedParentIds = values?.[1] as readonly unknown[] | undefined;
        return rows([eventRow]);
      }
      if (text.includes('FROM local_pilot_child_toys')) return rows(candidateRows);
      return failUnexpectedQuery(text);
    }, protector);

    const context = await harness.toys.readAssistantContext({
      principal: PRINCIPAL,
      selector: 'specific',
      terms: [' 彩虹积木 '],
    });

    expect(queries).toHaveLength(4);
    expect(context.selector).toBe('specific');
    expect(context.resources).toHaveLength(5);
    expect(context.resources[0]).toMatchObject({
      toyId: toyIds[2],
      version: 1,
      name: '彩虹积木',
      toyType: '积木',
      updatedAt: NOW.toISOString(),
    });
    expect(selectedParentIds).toHaveLength(5);
    expect(selectedParentIds).toContain(toyIds[2]);
    expect(Object.keys(context.resources[0] ?? {}).sort()).toEqual(
      ['name', 'toyId', 'toyType', 'updatedAt', 'version'].sort(),
    );
    expect(context.events).toHaveLength(1);
    expect(context.events[0]).toMatchObject({
      eventId: '00000000-0000-7000-8000-000000000137',
      toyId: toyIds[2],
      version: 4,
      occurredOn: PLAY_EVENT.occurredOn,
      playMode: PLAY_EVENT.playMode,
      observationStage: PLAY_EVENT.observationStage,
      updatedAt: NOW.toISOString(),
    });
    expect(Array.from(context.events[0]?.notes ?? '')).toHaveLength(300);
    expect(Object.keys(context.events[0] ?? {}).sort()).toEqual(
      [
        'eventId',
        'challengeId',
        'notes',
        'observationStage',
        'occurredOn',
        'playMode',
        'toyId',
        'updatedAt',
        'version',
      ].sort(),
    );
    expect(Object.isFrozen(context)).toBe(true);
    expect(Object.isFrozen(context.resources)).toBe(true);
    expect(Object.isFrozen(context.events)).toBe(true);
    expect(context.potentialAbilityLinks).toEqual([]);
    expect(context.challenges).toEqual([]);
  });

  it('builds a globally recent book comprehension projection and batch-loads active books', async () => {
    const protector = protectorForTest();
    const secondBookId = '00000000-0000-7000-8000-000000000141';
    const firstBookRow = await protectedRow(
      protector,
      'child-book/v1',
      'local-pilot-child-book:v1',
      BOOK_ID,
      { ...BOOK, authors: ['作者甲', '作者乙', '作者丙', '作者丁'] },
      { status: 'active', archived_at: null },
    );
    const secondBookRow = await protectedRow(
      protector,
      'child-book/v1',
      'local-pilot-child-book:v1',
      secondBookId,
      { ...BOOK, title: '森林故事', authors: ['作者戊'] },
      { status: 'active', archived_at: null, version: 3 },
    );
    const olderEvent = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      '00000000-0000-7000-8000-000000000142',
      { ...READING_EVENT, goalId: null, notes: '能指出小熊' },
      { parent_id: BOOK_ID, occurred_on: '2026-08-20' },
    );
    const longNote = '阅'.repeat(301);
    const newerEvent = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      '00000000-0000-7000-8000-000000000143',
      {
        ...READING_EVENT,
        occurredOn: '2026-08-21',
        goalId: null,
        comprehensionSignals: ['recognition', 'recall'],
        notes: longNote,
      },
      {
        parent_id: secondBookId,
        occurred_on: '2026-08-21',
        version: 2,
      },
    );
    const queries: string[] = [];
    let selectedBookIds: readonly unknown[] | undefined;
    const harness = resourceHarness(async (text, values) => {
      queries.push(text);
      if (text.includes('FROM local_pilot_households')) {
        expect(text).toContain('FOR SHARE OF household');
        return rows([{ id: PRINCIPAL.householdId }]);
      }
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_book_reading_events AS reading_event')) {
        expect(values?.[1]).toBe(5);
        return rows([olderEvent, newerEvent]);
      }
      if (text.includes('FROM local_pilot_child_books') && text.includes('id = ANY')) {
        selectedBookIds = values?.[1] as readonly unknown[] | undefined;
        return rows([firstBookRow, secondBookRow]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    const context = await harness.books.readAssistantContext({
      principal: PRINCIPAL,
      selector: 'comprehension',
      terms: [],
    });

    expect(queries).toHaveLength(4);
    expect(selectedBookIds).toEqual([secondBookId, BOOK_ID]);
    expect(context.selector).toBe('comprehension');
    expect(context.resources.map(({ bookId }) => bookId)).toEqual([secondBookId, BOOK_ID]);
    expect(context.resources[1]).toMatchObject({
      bookId: BOOK_ID,
      version: 1,
      title: BOOK.title,
      authors: ['作者甲', '作者乙', '作者丙'],
      updatedAt: NOW.toISOString(),
    });
    expect(Object.keys(context.resources[0] ?? {}).sort()).toEqual(
      ['authors', 'bookId', 'title', 'updatedAt', 'version'].sort(),
    );
    expect(context.events.map(({ eventId }) => eventId)).toEqual([
      '00000000-0000-7000-8000-000000000143',
      '00000000-0000-7000-8000-000000000142',
    ]);
    expect(context.events[0]).toMatchObject({
      bookId: secondBookId,
      version: 2,
      occurredOn: '2026-08-21',
      readingMode: READING_EVENT.readingMode,
      observationStage: READING_EVENT.observationStage,
      comprehensionSignals: ['recognition', 'recall'],
      updatedAt: NOW.toISOString(),
    });
    expect(context.events[0]?.notes).toBe('阅'.repeat(300));
    expect(Object.keys(context.events[0] ?? {}).sort()).toEqual(
      [
        'bookId',
        'comprehensionSignals',
        'eventId',
        'goalId',
        'notes',
        'observationStage',
        'occurredOn',
        'readingMode',
        'updatedAt',
        'version',
      ].sort(),
    );
    expect(Object.isFrozen(context.resources[1]?.authors)).toBe(true);
    expect(Object.isFrozen(context.events[0]?.comprehensionSignals)).toBe(true);
    expect(context.goals).toEqual([]);
  });

  it('loads bounded toy design metadata only for an exact active target and prioritizes referenced challenges', async () => {
    const protector = protectorForTest();
    const toyRow = await protectedRow(
      protector,
      'child-toy/v1',
      'local-pilot-child-toy:v1',
      TOY_ID,
      TOY,
      { status: 'active', archived_at: null, version: 3 },
    );
    const abilityRow = await protectedRow(
      protector,
      'child-toy-ability-link/v1',
      'local-pilot-child-toy-ability-link:v1',
      ABILITY_ID,
      ABILITY,
      { parent_id: TOY_ID },
    );
    const eventRow = await protectedRow(
      protector,
      'child-toy-play-event/v1',
      'local-pilot-child-toy-play-event:v1',
      PLAY_EVENT_ID,
      PLAY_EVENT,
      { parent_id: TOY_ID, occurred_on: PLAY_EVENT.occurredOn },
    );
    const referencedRetiredChallenge = await protectedRow(
      protector,
      'child-toy-challenge/v1',
      'local-pilot-child-toy-challenge:v1',
      CHALLENGE_ID,
      { ...CHALLENGE, sortOrder: 99, title: '历史挑战' },
      { parent_id: TOY_ID, status: 'retired', retired_at: NOW },
    );
    const activeChallenges = await Promise.all(
      Array.from({ length: 8 }, async (_, index) => {
        const challengeId = `00000000-0000-7000-8000-00000000020${index + 1}`;
        return await protectedRow(
          protector,
          'child-toy-challenge/v1',
          'local-pilot-child-toy-challenge:v1',
          challengeId,
          { ...CHALLENGE, sortOrder: index, title: `活动挑战${index + 1}` },
          { parent_id: TOY_ID, status: 'active', retired_at: null },
        );
      }),
    );
    const unrelatedRetiredChallenge = await protectedRow(
      protector,
      'child-toy-challenge/v1',
      'local-pilot-child-toy-challenge:v1',
      SECOND_CHALLENGE_ID,
      { ...CHALLENGE, sortOrder: 0, title: '未引用退休挑战' },
      { parent_id: TOY_ID, status: 'retired', retired_at: NOW },
    );
    const queries: string[] = [];
    const harness = resourceHarness(async (text, values) => {
      queries.push(text);
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_toys')) {
        expect(text).toContain("status = 'active'");
        expect(text).toContain('FOR SHARE');
        expect(values).toEqual([PRINCIPAL.householdId, TOY_ID]);
        return rows([toyRow]);
      }
      if (text.includes('FROM local_pilot_child_toy_play_events')) return rows([eventRow]);
      if (text.includes('FROM local_pilot_child_toy_ability_links')) return rows([abilityRow]);
      if (text.includes('FROM local_pilot_child_toy_challenges')) {
        return rows([unrelatedRetiredChallenge, referencedRetiredChallenge, ...activeChallenges]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    const context = await harness.toys.readAssistantContext({
      principal: PRINCIPAL,
      selector: 'specific',
      terms: [],
      target: { resourceId: TOY_ID, version: 3 },
    });

    expect(queries).toHaveLength(6);
    expect(context.resources).toHaveLength(1);
    expect(context.events[0]?.challengeId).toBe(CHALLENGE_ID);
    expect(context.potentialAbilityLinks).toEqual([
      {
        abilityLinkId: ABILITY_ID,
        toyId: TOY_ID,
        version: 1,
        dimension: ABILITY.dimension,
        summary: ABILITY.summary,
        sourceType: ABILITY.sourceType,
        derivation: ABILITY.derivation,
        evidenceLevel: ABILITY.evidenceLevel,
        updatedAt: NOW.toISOString(),
      },
    ]);
    expect(context.potentialAbilityLinks[0]).not.toHaveProperty('sourceUrls');
    expect(context.challenges).toHaveLength(8);
    expect(context.challenges[0]).toMatchObject({
      challengeId: CHALLENGE_ID,
      status: 'retired',
      title: '历史挑战',
    });
    expect(context.challenges).not.toContainEqual(
      expect.objectContaining({ challengeId: SECOND_CHALLENGE_ID }),
    );
    expect(Object.isFrozen(context.potentialAbilityLinks)).toBe(true);
    expect(Object.isFrozen(context.challenges)).toBe(true);
  });

  it('loads bounded book goals only for an exact active target and prioritizes the referenced goal', async () => {
    const protector = protectorForTest();
    const bookRow = await protectedRow(
      protector,
      'child-book/v1',
      'local-pilot-child-book:v1',
      BOOK_ID,
      BOOK,
      { status: 'active', archived_at: null, version: 2 },
    );
    const eventRow = await protectedRow(
      protector,
      'child-book-reading-event/v1',
      'local-pilot-child-book-reading-event:v1',
      READING_EVENT_ID,
      READING_EVENT,
      { parent_id: BOOK_ID, occurred_on: READING_EVENT.occurredOn },
    );
    const referencedRetiredGoal = await protectedRow(
      protector,
      'child-book-goal/v1',
      'local-pilot-child-book-goal:v1',
      GOAL_ID,
      { ...GOAL, sortOrder: 99, title: '历史目标' },
      { parent_id: BOOK_ID, status: 'retired', retired_at: NOW },
    );
    const activeGoals = await Promise.all(
      Array.from({ length: 8 }, async (_, index) => {
        const goalId = `00000000-0000-7000-8000-00000000030${index + 1}`;
        return await protectedRow(
          protector,
          'child-book-goal/v1',
          'local-pilot-child-book-goal:v1',
          goalId,
          { ...GOAL, sortOrder: index, title: `活动目标${index + 1}` },
          { parent_id: BOOK_ID, status: 'active', retired_at: null },
        );
      }),
    );
    const harness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) {
        expect(text).toContain("status = 'active'");
        expect(text).toContain('FOR SHARE');
        expect(values).toEqual([PRINCIPAL.householdId, BOOK_ID]);
        return rows([bookRow]);
      }
      if (text.includes('FROM local_pilot_child_book_reading_events')) return rows([eventRow]);
      if (text.includes('FROM local_pilot_child_book_goals')) {
        return rows([referencedRetiredGoal, ...activeGoals]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    const context = await harness.books.readAssistantContext({
      principal: PRINCIPAL,
      selector: 'comprehension',
      terms: [],
      target: { resourceId: BOOK_ID, version: 2 },
    });

    expect(context.resources).toHaveLength(1);
    expect(context.events[0]?.goalId).toBe(GOAL_ID);
    expect(context.goals).toHaveLength(8);
    expect(context.goals[0]).toEqual({
      goalId: GOAL_ID,
      bookId: BOOK_ID,
      version: 1,
      status: 'retired',
      type: GOAL.type,
      title: '历史目标',
      successCriteria: GOAL.successCriteria,
      sortOrder: 99,
      updatedAt: NOW.toISOString(),
    });
    expect(Object.isFrozen(context.goals)).toBe(true);
  });

  it('distinguishes missing exact assistant targets from stale target versions', async () => {
    const missingHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([]);
      return failUnexpectedQuery(text);
    });
    await expect(
      missingHarness.toys.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
        target: { resourceId: TOY_ID, version: 1 },
      }),
    ).rejects.toEqual(new LocalPilotToyNotFoundError());

    const protector = protectorForTest();
    const currentBookRow = await protectedRow(
      protector,
      'child-book/v1',
      'local-pilot-child-book:v1',
      BOOK_ID,
      BOOK,
      { status: 'active', archived_at: null, version: 3 },
    );
    const staleHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([currentBookRow]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      staleHarness.books.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
        target: { resourceId: BOOK_ID, version: 2 },
      }),
    ).rejects.toEqual(new LocalPilotBookVersionConflictError());

    const missingBookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_books')) return rows([]);
      return failUnexpectedQuery(text);
    });
    await expect(
      missingBookHarness.books.readAssistantContext({
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
        target: { resourceId: BOOK_ID, version: 1 },
      }),
    ).rejects.toEqual(new LocalPilotBookNotFoundError());
  });

  it('upgrades v1 resource payloads and preserves v2 holding fields for legacy updates', async () => {
    const protector = protectorForTest();
    const v1Book = await protectedRow(
      protector,
      'child-book/v1',
      'local-pilot-child-book:v1',
      BOOK_ID,
      BOOK,
      { status: 'active', archived_at: null },
    );
    const listHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      }
      if (text.includes('FROM local_pilot_child_books')) return rows([v1Book]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(listHarness.books.list({ principal: PRINCIPAL })).resolves.toMatchObject({
      items: [
        {
          book: {
            holdingStatus: 'held',
            purchaseChannel: null,
            purchaseAmount: null,
            purchaseCurrency: null,
          },
        },
      ],
    });

    const currentBook = await protectedVersionedRow(
      protector,
      2,
      'child-book/v2',
      'local-pilot-child-book:v1',
      BOOK_ID,
      {
        ...BOOK,
        holdingStatus: 'sold',
        purchaseChannel: '社区书店',
        purchaseAmount: '39.9',
        purchaseCurrency: 'CNY',
      },
      { status: 'active', archived_at: null },
    );
    const updateHarness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      }
      if (text.includes('FROM local_pilot_child_books')) return rows([currentBook]);
      if (text.includes('UPDATE local_pilot_child_books')) {
        return rows([{ ...currentBook, version: 2, payload_ciphertext: values?.[3] }]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      updateHarness.books.update({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        expectedVersion: 1,
        book: { ...BOOK, notes: '旧版客户端修改' },
      }),
    ).resolves.toMatchObject({
      version: 2,
      book: {
        notes: '旧版客户端修改',
        holdingStatus: 'sold',
        purchaseChannel: '社区书店',
        purchaseAmount: '39.9',
        purchaseCurrency: 'CNY',
      },
    });
  });

  it('writes canonical v2 payloads and rejects incomplete purchase pairs before DB access', async () => {
    const protector = protectorForTest();
    let insertedCiphertext: Uint8Array | undefined;
    const harness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'co_guardian', system_admin: true }]);
      }
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('FROM local_pilot_child_toys')) return rows([]);
      if (text.includes('INSERT INTO local_pilot_child_toys')) {
        insertedCiphertext = values?.[2] as Uint8Array;
        return rows([
          {
            household_id: PRINCIPAL.householdId,
            id: TOY_ID,
            version: 1,
            status: 'active',
            payload_ciphertext: insertedCiphertext,
            created_at: NOW,
            updated_at: NOW,
            archived_at: null,
          },
        ]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      harness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy: {
          ...TOY,
          holdingStatus: 'gifted',
          purchaseChannel: '线上',
          purchaseAmount: '12.5',
          purchaseCurrency: 'CNY',
        },
      }),
    ).resolves.toMatchObject({ toy: { holdingStatus: 'gifted', purchaseAmount: '12.5' } });
    expect(insertedCiphertext).toBeDefined();
    const plaintext = await protector.revealString(insertedCiphertext!, {
      purpose: 'local-pilot-child-toy:v1',
      householdId: PRINCIPAL.householdId,
      recordId: TOY_ID,
      fieldName: 'payload',
    });
    expect(JSON.parse(plaintext)).toMatchObject([2, 'child-toy/v2', { purchaseCurrency: 'CNY' }]);

    const noDbHarness = resourceHarness(async () => failUnexpectedQuery(), protector);
    await expect(
      noDbHarness.books.create({
        principal: PRINCIPAL,
        bookId: BOOK_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        book: {
          ...BOOK,
          holdingStatus: 'held',
          purchaseChannel: null,
          purchaseAmount: '10',
          purchaseCurrency: null,
        },
      }),
    ).rejects.toEqual(new LocalPilotBookValidationError());
  });

  it('re-reads the deterministic record when a concurrent same-attempt insert wins', async () => {
    const protector = protectorForTest();
    const toy = {
      ...TOY,
      holdingStatus: 'held' as const,
      purchaseChannel: null,
      purchaseAmount: null,
      purchaseCurrency: null,
    };
    const existing = await protectedVersionedRow(
      protector,
      2,
      'child-toy/v2',
      'local-pilot-child-toy:v1',
      TOY_ID,
      toy,
      { status: 'active', archived_at: null },
    );
    let selects = 0;
    let inserts = 0;
    const harness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'co_guardian', system_admin: true }]);
      }
      if (text.includes('retained_count')) return rows([{ retained_count: 0 }]);
      if (text.includes('FROM local_pilot_child_toys') && text.includes('AND id = $2')) {
        selects += 1;
        return selects === 1 ? rows([]) : rows([existing]);
      }
      if (text.includes('FROM local_pilot_child_toys')) return rows([]);
      if (text.includes('INSERT INTO local_pilot_child_toys')) {
        inserts += 1;
        return rows([]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      harness.toys.create({
        principal: PRINCIPAL,
        toyId: TOY_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        toy,
      }),
    ).resolves.toMatchObject({ toyId: TOY_ID, toy: { holdingStatus: 'held' } });
    expect({ selects, inserts }).toEqual({ selects: 2, inserts: 1 });
  });

  it('rechecks the exact candidate snapshot inside the serialized create transaction', async () => {
    const protector = protectorForTest();
    const existingBook = await protectedVersionedRow(
      protector,
      2,
      'child-book/v2',
      'local-pilot-child-book:v1',
      BOOK_ID,
      {
        ...BOOK,
        isbn13: '9780306406157',
        holdingStatus: 'gifted',
        purchaseChannel: null,
        purchaseAmount: null,
        purchaseCurrency: null,
      },
      { status: 'archived', archived_at: NOW },
    );
    const newBookId = '00000000-0000-7000-8000-000000000129';
    const anotherBookId = '00000000-0000-7000-8000-000000000128';
    const anotherBook = await protectedRow(
      protector,
      'child-book/v1',
      'local-pilot-child-book:v1',
      anotherBookId,
      { ...BOOK, isbn13: '9780306406157' },
      { status: 'active', archived_at: null },
    );
    let candidates = [existingBook];
    let committed: Record<string, unknown> | undefined;
    let inserts = 0;
    const harness = resourceHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households')) {
        return rows([{ id: PRINCIPAL.householdId }]);
      }
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      }
      if (text.includes('FROM local_pilot_child_books') && text.includes('AND id = $2')) {
        return rows(committed === undefined ? [] : [committed]);
      }
      if (text.includes('retained_count')) return rows([{ retained_count: candidates.length }]);
      if (text.includes('FROM local_pilot_child_books')) return rows(candidates);
      if (text.includes('INSERT INTO local_pilot_child_books')) {
        inserts += 1;
        committed = {
          ...existingBook,
          id: newBookId,
          version: 1,
          status: 'active',
          payload_ciphertext: values?.[2],
          archived_at: null,
        };
        return rows([committed]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    const create = {
      principal: PRINCIPAL,
      bookId: newBookId,
      idempotencyKey: IDEMPOTENCY_KEY,
      book: {
        ...BOOK,
        title: '再次购入的同一本书',
        isbn10: '0306406152',
        holdingStatus: 'held' as const,
        purchaseChannel: null,
        purchaseAmount: null,
        purchaseCurrency: null,
      },
    };

    const preflight = { principal: create.principal, bookId: create.bookId, book: create.book };
    const original = await harness.books.preflight(preflight);
    expect(original.duplicateConfirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const staleCreate = {
      ...create,
      createAnyway: true as const,
      duplicateConfirmation: original.duplicateConfirmation!,
    };
    const duplicateError = new LocalPilotBookDuplicateConfirmationError();
    const inheritedConsent = { ...create, duplicateConfirmation: original.duplicateConfirmation! };
    Object.setPrototypeOf(inheritedConsent, { createAnyway: true });
    await expect(harness.books.create(inheritedConsent)).rejects.toEqual(
      new LocalPilotBookValidationError(),
    );
    await expect(harness.books.create(create)).rejects.toEqual(duplicateError);
    await expect(harness.books.create({ ...create, createAnyway: true })).rejects.toEqual(
      duplicateError,
    );
    await expect(
      harness.books.create({ ...staleCreate, book: { ...create.book, title: '换了草稿' } }),
    ).rejects.toEqual(duplicateError);
    const otherAttempt = '00000000-0000-7000-8000-000000000127';
    await expect(
      harness.books.create({
        ...staleCreate,
        bookId: otherAttempt,
        idempotencyKey: 'other-attempt-key',
      }),
    ).rejects.toEqual(duplicateError);

    candidates = [];
    await expect(harness.books.create(staleCreate)).rejects.toEqual(duplicateError);
    candidates = [existingBook, anotherBook];
    await expect(harness.books.create(staleCreate)).rejects.toEqual(duplicateError);
    const expanded = await harness.books.preflight(preflight);
    expect(expanded.matches.map(({ bookId }) => bookId)).toEqual([BOOK_ID, anotherBookId]);
    expect(expanded.duplicateConfirmation).not.toEqual(original.duplicateConfirmation);

    candidates = [{ ...existingBook, version: 2 }, anotherBook];
    await expect(
      harness.books.create({
        ...staleCreate,
        duplicateConfirmation: expanded.duplicateConfirmation!,
      }),
    ).rejects.toEqual(duplicateError);
    expect(inserts).toBe(0);

    const refreshed = await harness.books.preflight(preflight);
    candidates.reverse();
    const created = await harness.books.create({
      ...staleCreate,
      duplicateConfirmation: refreshed.duplicateConfirmation!,
    });
    expect(created).toMatchObject({ bookId: newBookId, book: { holdingStatus: 'held' } });
    await expect(harness.books.create(staleCreate)).resolves.toEqual(created);
    await expect(harness.books.create(create)).resolves.toEqual(created);
    expect(inserts).toBe(1);
  });

  it('finds household duplicates across lifecycle states without treating generic toy names as matches', async () => {
    const protector = protectorForTest();
    const archivedBook = await protectedRow(
      protector,
      'child-book/v1',
      'local-pilot-child-book:v1',
      BOOK_ID,
      { ...BOOK, isbn13: '9780306406157' },
      { status: 'archived', archived_at: NOW },
    );
    const bookHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      }
      if (text.includes('FROM local_pilot_child_books')) return rows([archivedBook]);
      return failUnexpectedQuery(text);
    }, protector);
    const preflight = await bookHarness.books.preflight({
      principal: PRINCIPAL,
      bookId: '00000000-0000-7000-8000-000000000129',
      book: { ...BOOK, title: '另一个标题', isbn10: '0306406152' },
    });
    expect(preflight.matches).toEqual([
      expect.objectContaining({
        bookId: BOOK_ID,
        status: 'archived',
        strength: 'strong',
        reason: 'equivalent_isbn',
      }),
    ]);

    const genericToy = await protectedRow(
      protector,
      'child-toy/v1',
      'local-pilot-child-toy:v1',
      TOY_ID,
      { ...TOY, name: '玩具' },
      { status: 'active', archived_at: null },
    );
    const toyHarness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      }
      if (text.includes('FROM local_pilot_child_toys')) return rows([genericToy]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      toyHarness.toys.preflight({
        principal: PRINCIPAL,
        toyId: '00000000-0000-7000-8000-000000000130',
        toy: { ...TOY, name: '玩具' },
      }),
    ).resolves.toMatchObject({ matches: [] });
  });

  it('searches holdings across lifecycle states beyond the first unfiltered page', async () => {
    const protector = protectorForTest();
    const distractors = await Promise.all(
      Array.from(
        { length: 21 },
        async (_, index) =>
          await protectedRow(
            protector,
            'child-book/v1',
            'local-pilot-child-book:v1',
            `00000000-0000-7000-8000-${String(200 + index).padStart(12, '0')}`,
            { ...BOOK, title: `其他图书 ${index}` },
            { status: 'active', archived_at: null },
          ),
      ),
    );
    const targetId = '00000000-0000-7000-8000-000000000299';
    const target = await protectedVersionedRow(
      protector,
      2,
      'child-book/v2',
      'local-pilot-child-book:v1',
      targetId,
      {
        ...BOOK,
        title: '首屏外的已转赠图书',
        isbn13: '9780306406157',
        holdingStatus: 'gifted',
        purchaseChannel: null,
        purchaseAmount: null,
        purchaseCurrency: null,
      },
      { status: 'archived', archived_at: NOW },
    );
    let listSql = '';
    const harness = resourceHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      }
      if (text.includes('FROM local_pilot_child_books')) {
        listSql = text;
        return rows([...distractors, target]);
      }
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      harness.books.list({
        principal: PRINCIPAL,
        holdingStatus: 'gifted',
        query: '0-306-40615-2',
        limit: 20,
      }),
    ).resolves.toMatchObject({
      items: [
        {
          bookId: targetId,
          status: 'archived',
          book: { holdingStatus: 'gifted', isbn13: '9780306406157' },
        },
      ],
    });
    expect(listSql).not.toContain('LIMIT $5');
  });
});

type QueryHandler = (
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResult<QueryResultRow>>;

function resourceHarness(handler: QueryHandler, protector = protectorForTest()) {
  const database: Queryable = {
    query: async <R extends QueryResultRow = QueryResultRow>(
      text: string,
      values?: readonly unknown[],
    ): Promise<QueryResult<R>> => (await handler(text, values)) as QueryResult<R>,
  };
  const transactionPort = Object.create(
    LocalPilotPrincipalTransactionPort.prototype,
  ) as LocalPilotPrincipalTransactionPort;
  Object.defineProperty(transactionPort, 'withPrincipalTransaction', {
    value: async <T>(
      _principal: PrincipalTransactionScope,
      operation: (queryable: Queryable) => Promise<T>,
    ): Promise<T> => await operation(database),
  });
  return {
    toys: new PgLocalPilotToyRepository({ transactionPort, fieldProtector: protector }),
    books: new PgLocalPilotBookRepository({ transactionPort, fieldProtector: protector }),
  };
}

function protectorForTest(): NodeAes256GcmKeyringFieldProtector {
  return new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'resource-key-1',
    fingerprintKeyId: 'resource-key-1',
    keys: [{ keyId: 'resource-key-1', masterKey: Buffer.alloc(32, 41) }],
  });
}

async function protectedRow(
  protector: NodeAes256GcmKeyringFieldProtector,
  schemaId: string,
  purpose: string,
  id: string,
  payload: unknown,
  extra: Readonly<Record<string, unknown>> = {},
) {
  return await protectedVersionedRow(protector, 1, schemaId, purpose, id, payload, extra);
}

async function protectedVersionedRow(
  protector: NodeAes256GcmKeyringFieldProtector,
  envelopeVersion: number,
  schemaId: string,
  purpose: string,
  id: string,
  payload: unknown,
  extra: Readonly<Record<string, unknown>> = {},
) {
  const ciphertext = await protector.protectString(
    JSON.stringify([envelopeVersion, schemaId, payload]),
    {
      purpose,
      householdId: PRINCIPAL.householdId,
      recordId: id,
      fieldName: 'payload',
    },
  );
  return {
    household_id: PRINCIPAL.householdId,
    id,
    version: 1,
    payload_ciphertext: Buffer.from(ciphertext),
    created_at: new Date(NOW),
    updated_at: new Date(NOW),
    ...extra,
  };
}

async function toyRow(protector: NodeAes256GcmKeyringFieldProtector) {
  return await protectedRow(protector, 'child-toy/v1', 'local-pilot-child-toy:v1', TOY_ID, TOY, {
    status: 'active',
    archived_at: null,
  });
}

async function bookRow(protector: NodeAes256GcmKeyringFieldProtector) {
  return await protectedRow(
    protector,
    'child-book/v1',
    'local-pilot-child-book:v1',
    BOOK_ID,
    BOOK,
    { status: 'active', archived_at: null },
  );
}

async function profileCiphertext(protector: NodeAes256GcmKeyringFieldProtector) {
  return Buffer.from(
    await protector.protectString(
      JSON.stringify([
        3,
        {
          birthDate: '2024-05-20',
          nickname: '小满',
        },
      ]),
      {
        purpose: 'local-pilot-child-profile:v1',
        householdId: PRINCIPAL.householdId,
        recordId: `${PRINCIPAL.householdId}:1`,
        fieldName: 'profile',
      },
    ),
  );
}

function rows<R extends QueryResultRow>(value: R[]): QueryResult<R> {
  return {
    command: 'SELECT',
    rowCount: value.length,
    oid: 0,
    fields: [],
    rows: value,
  };
}

function decodeTestCursor(value: string | undefined): unknown {
  if (value === undefined) throw new Error('expected pagination cursor');
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
}

function failUnexpectedQuery(text = 'no DB query expected'): never {
  throw new Error(`unexpected query: ${text}`);
}
