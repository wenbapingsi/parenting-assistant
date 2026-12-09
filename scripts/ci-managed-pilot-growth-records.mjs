import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  LocalPilotBookAuthorityError,
  LocalPilotBookDuplicateConfirmationError,
  LocalPilotBookReferencedError,
  LocalPilotPrincipalTransactionPort,
  LocalPilotToyAuthorityError,
  LocalPilotToyReferencedError,
  LocalPilotToyVersionConflictError,
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
  PgLocalPilotBookRepository,
  PgLocalPilotChildGrowthJournalRepository,
  PgLocalPilotChildProfileRepository,
  PgLocalPilotToyRepository,
} from '@parenting-assistant/db';

const common = {
  recommendedAge: { minimumMonths: null, maximumMonths: null },
  acquiredOn: null,
  acquisitionMethod: null,
  tags: [],
  notes: null,
  catalogSource: null,
  fieldSources: [],
};
const toy = {
  ...common,
  name: 'J1 blocks',
  brand: null,
  series: null,
  model: null,
  barcode: null,
  manufacturer: null,
  toyType: null,
  playDescription: null,
  material: null,
  safetyNotes: null,
  imageUrl: null,
};
const book = {
  ...common,
  title: 'J1 book',
  subtitle: null,
  authors: [],
  translators: [],
  illustrators: [],
  publisher: null,
  publishedOn: null,
  edition: null,
  binding: null,
  pageCount: null,
  language: 'zh-CN',
  isbn10: '0306406152',
  isbn13: '9780306406157',
  series: null,
  volumeNumber: null,
  subjects: [],
  bookType: null,
  description: null,
  coverUrl: null,
};
const tables = [
  'local_pilot_child_growth_journals',
  'local_pilot_child_toys',
  'local_pilot_child_toy_ability_links',
  'local_pilot_child_toy_challenges',
  'local_pilot_child_toy_play_events',
  'local_pilot_child_books',
  'local_pilot_child_book_goals',
  'local_pilot_child_book_reading_events',
];

// Populate the disposable J1 V20 database through the repositories, then run the migration
// against the ciphertext, dates, immutable creator IDs and references that existed at V20.
export async function verifyGrowthUpgrade({ owner, runtimePool, active, coordinates, upgrade }) {
  const primary = { householdId: active.household, memberId: active.wife };
  const co = { householdId: active.household, memberId: active.husband };
  const caregiver = {
    householdId: active.household,
    memberId: '00000000-0000-7000-8000-000000000051',
  };
  const transactionPort = new LocalPilotPrincipalTransactionPort(
    new PgIsolatedPrincipalTransactionPort(runtimePool),
    coordinates,
  );
  const options = {
    transactionPort,
    fieldProtector: new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'j1-growth',
      fingerprintKeyId: 'j1-growth',
      keys: [{ keyId: 'j1-growth', masterKey: Buffer.alloc(32, 49) }],
    }),
  };
  const raw = (actor, sql, values = []) =>
    transactionPort.withPrincipalTransaction(actor, (tx) => tx.query(sql, values));
  const snapshot = () =>
    transactionPort.withPrincipalTransaction(primary, async (tx) => {
      const result = [];
      for (const table of tables) {
        result.push(
          (await tx.query(`SELECT to_jsonb(r) AS record FROM ${table} r ORDER BY id`)).rows.map(
            (row) => row.record,
          ),
        );
      }
      return result;
    });
  const toys = new PgLocalPilotToyRepository(options);
  const books = new PgLocalPilotBookRepository(options);
  const journals = new PgLocalPilotChildGrowthJournalRepository(options);
  const profile = new PgLocalPilotChildProfileRepository(options);
  await profile.saveDraft({
    principal: primary,
    expectedVersion: 0,
    profile: { nickname: 'J1', birthDate: '2024-01-01' },
  });
  await profile.confirmDraft({ principal: co, expectedVersion: 1 });

  const id = (suffix) => '00000000-0000-7000-8000-000000000' + suffix;
  const create = { principal: primary, idempotencyKey: 'synthetic-growth-001' };
  const toyKey = { toyId: id('081') },
    bookKey = { bookId: id('082') },
    journalKey = { journalId: id('083') };
  const challengeKey = { ...toyKey, challengeId: id('084') },
    abilityKey = { ...toyKey, abilityLinkId: id('085') };
  const playKey = { ...toyKey, eventId: id('086') },
    goalKey = { ...bookKey, goalId: id('087') },
    readingKey = { ...bookKey, eventId: id('088') };
  const journal = { observedAt: '2025-01-02', interests: ['blocks'], routineNotes: '' };
  const goal = { title: 'J1 goal', successCriteria: null, sortOrder: 1 };
  const play = {
    occurredOn: journal.observedAt,
    challengeId: challengeKey.challengeId,
    playMode: 'independent',
    observationStage: 'completed_independently',
    notes: null,
  };
  const reading = {
    occurredOn: journal.observedAt,
    goalId: goalKey.goalId,
    readingMode: 'co_reading',
    observationStage: 'exploring',
    comprehensionSignals: [],
    notes: null,
  };
  await journals.create({ ...create, ...journalKey, journal });
  await toys.create({ ...create, ...toyKey, toy });
  await toys.createAbilityLink({
    ...create,
    ...abilityKey,
    data: {
      dimension: 'fine_motor',
      summary: 'synthetic observation',
      sourceType: 'model_inference',
      derivation: 'model_inference',
      evidenceLevel: 'inference_only',
      sourceUrls: [],
      notes: null,
    },
  });
  await toys.createChallenge({ ...create, ...challengeKey, data: goal });
  await toys.createPlayEvent({ ...create, ...playKey, data: play });
  await books.create({ ...create, ...bookKey, book });
  await books.createGoal({ ...create, ...goalKey, data: { ...goal, type: 'reading' } });
  await books.createReadingEvent({ ...create, ...readingKey, data: reading });

  const old = await snapshot();
  assert.ok(
    old.every(
      (records) =>
        records.length === 1 &&
        records[0].version === 1 &&
        records[0].created_by_member_id === primary.memberId,
    ),
  );
  upgrade();
  assert.deepEqual(await snapshot(), old);

  const upgradedLegacyBook = await books.get({ principal: primary, ...bookKey });
  assert.equal(upgradedLegacyBook.book.holdingStatus, 'held');
  assert.equal(upgradedLegacyBook.book.purchaseChannel, null);
  const giftedBook = await books.update({
    principal: caregiver,
    ...bookKey,
    expectedVersion: 1,
    book: {
      ...book,
      holdingStatus: 'gifted',
      purchaseChannel: 'synthetic bookstore',
      purchaseAmount: '39.9',
      purchaseCurrency: 'CNY',
    },
  });
  assert.equal(giftedBook.version, 2);
  const legacyEditedBook = await books.update({
    principal: caregiver,
    ...bookKey,
    expectedVersion: giftedBook.version,
    book: { ...book, title: 'J1 legacy edit' },
  });
  assert.deepEqual(
    {
      version: legacyEditedBook.version,
      holdingStatus: legacyEditedBook.book.holdingStatus,
      purchaseChannel: legacyEditedBook.book.purchaseChannel,
      purchaseAmount: legacyEditedBook.book.purchaseAmount,
      purchaseCurrency: legacyEditedBook.book.purchaseCurrency,
    },
    {
      version: 3,
      holdingStatus: 'gifted',
      purchaseChannel: 'synthetic bookstore',
      purchaseAmount: '39.9',
      purchaseCurrency: 'CNY',
    },
  );

  const concurrentBook = {
    ...book,
    title: 'Synthetic concurrent duplicate gate',
    isbn10: null,
    isbn13: null,
  };
  const concurrentBookKeys = [{ bookId: id('222') }, { bookId: id('223') }];
  const concurrentCreates = await Promise.allSettled(
    concurrentBookKeys.map((key, index) =>
      books.create({
        principal: index === 0 ? primary : co,
        ...key,
        idempotencyKey: `synthetic-concurrent-book-${index}`,
        book: concurrentBook,
      }),
    ),
  );
  const concurrentWinner = concurrentCreates.find((result) => result.status === 'fulfilled');
  const concurrentBlocked = concurrentCreates.find((result) => result.status === 'rejected');
  assert.equal(concurrentCreates.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(concurrentCreates.filter((result) => result.status === 'rejected').length, 1);
  assert.ok(concurrentWinner?.status === 'fulfilled');
  assert.ok(
    concurrentBlocked?.status === 'rejected' &&
      concurrentBlocked.reason instanceof LocalPilotBookDuplicateConfirmationError,
  );
  await books.deleteBook({
    principal: co,
    bookId: concurrentWinner.value.bookId,
    expectedVersion: concurrentWinner.value.version,
    confirmCascade: true,
  });

  const edit = { principal: caregiver, expectedVersion: 1 };
  assert.equal(
    (
      await journals.update({
        ...edit,
        ...journalKey,
        journal: { ...journal, routineNotes: 'edited' },
      })
    ).version,
    2,
  );
  assert.equal(
    (await toys.update({ ...edit, ...toyKey, toy: { ...toy, name: 'J1 edited' } })).version,
    2,
  );
  await assert.rejects(toys.update({ ...edit, ...toyKey, toy }), LocalPilotToyVersionConflictError);
  assert.equal(
    (await toys.updatePlayEvent({ ...edit, ...playKey, data: { ...play, notes: 'edited' } }))
      .version,
    2,
  );
  assert.equal(
    (
      await books.updateReadingEvent({
        ...edit,
        ...readingKey,
        data: { ...reading, notes: 'edited' },
      })
    ).version,
    2,
  );
  assert.ok(
    (await snapshot()).every((records) => records[0].created_by_member_id === primary.memberId),
  );

  const guardian = { principal: co, expectedVersion: 1 };
  await assert.rejects(
    toys.deleteChallenge({ ...guardian, ...challengeKey }),
    LocalPilotToyReferencedError,
  );
  await assert.rejects(
    books.deleteGoal({ ...guardian, ...goalKey }),
    LocalPilotBookReferencedError,
  );
  await assert.rejects(
    toys.deleteAbilityLink({ ...guardian, ...abilityKey }),
    LocalPilotToyAuthorityError,
  );
  assert.equal(
    (
      await raw(co, 'DELETE FROM local_pilot_child_toy_ability_links WHERE id=$1', [
        abilityKey.abilityLinkId,
      ])
    ).rowCount,
    0,
  );
  assert.equal(
    (
      await raw(caregiver, 'DELETE FROM local_pilot_child_toy_play_events WHERE id=$1', [
        playKey.eventId,
      ])
    ).rowCount,
    0,
  );
  await assert.rejects(
    raw(
      co,
      "UPDATE local_pilot_child_books SET status='archived', archived_at=now(), version=version+1 WHERE id=$1",
      [bookKey.bookId],
    ),
    { code: '42501' },
  );

  const archivedToy = await toys.archive({ principal: primary, ...toyKey, expectedVersion: 2 });
  let archivedBook = await books.archive({
    principal: primary,
    ...bookKey,
    expectedVersion: legacyEditedBook.version,
  });

  // A transferred copy remains an independent historical object when the same ISBN is acquired
  // again. Enough unrelated records are inserted after A to keep it beyond the first normal page.
  const distractorBookKeys = [];
  for (let index = 0; index < 21; index += 1) {
    const distractor = { bookId: id(String(200 + index).padStart(3, '0')) };
    distractorBookKeys.push(distractor);
    await books.create({
      principal: primary,
      ...distractor,
      idempotencyKey: `synthetic-sold-book-${String(index).padStart(3, '0')}`,
      book: {
        ...book,
        title: `Synthetic unrelated book ${index}`,
        isbn10: null,
        isbn13: null,
        holdingStatus: 'sold',
        purchaseChannel: null,
        purchaseAmount: null,
        purchaseCurrency: null,
      },
    });
  }
  const copyBookKey = { bookId: id('221') };
  const copyBook = {
    ...book,
    title: 'J1 acquired again',
    holdingStatus: 'held',
    purchaseChannel: null,
    purchaseAmount: null,
    purchaseCurrency: null,
  };
  const copyDraft = { principal: co, ...copyBookKey, book: copyBook };
  const copyCreate = { ...copyDraft, idempotencyKey: 'synthetic-copy-book-001' };
  const initialCopyPreflight = await books.preflight(copyDraft);
  assert.ok(initialCopyPreflight.duplicateConfirmation);
  const temporarilyRestored = await books.restore({
    principal: primary,
    ...bookKey,
    expectedVersion: archivedBook.version,
  });
  archivedBook = await books.archive({
    principal: primary,
    ...bookKey,
    expectedVersion: temporarilyRestored.version,
  });
  await assert.rejects(
    books.create({
      ...copyCreate,
      createAnyway: true,
      duplicateConfirmation: initialCopyPreflight.duplicateConfirmation,
    }),
    LocalPilotBookDuplicateConfirmationError,
  );
  const currentCopyPreflight = await books.preflight(copyDraft);
  assert.equal(currentCopyPreflight.existingAttempt, undefined);
  assert.ok(currentCopyPreflight.duplicateConfirmation);
  const confirmedCopy = {
    ...copyCreate,
    createAnyway: true,
    duplicateConfirmation: currentCopyPreflight.duplicateConfirmation,
  };
  const [createdCopy, replayedCopy] = await Promise.all([
    books.create(confirmedCopy),
    books.create(confirmedCopy),
  ]);
  assert.deepEqual(replayedCopy, createdCopy);
  assert.deepEqual(await books.create(copyCreate), createdCopy);
  assert.equal(
    (
      await raw(
        primary,
        'SELECT count(*)::integer AS count FROM local_pilot_child_books WHERE household_id=$1',
        [active.household],
      )
    ).rows[0].count,
    23,
  );

  const copyPreflight = await books.preflight(copyDraft);
  assert.equal(copyPreflight.existingAttempt.bookId, copyBookKey.bookId);
  assert.ok(
    copyPreflight.matches.some(
      (match) =>
        match.bookId === bookKey.bookId &&
        match.status === 'archived' &&
        match.holdingStatus === 'gifted' &&
        match.strength === 'strong' &&
        match.reason === 'equivalent_isbn',
    ),
  );
  assert.deepEqual(
    (await books.list({ principal: primary, holdingStatus: 'held', limit: 50 })).items.map(
      ({ bookId }) => bookId,
    ),
    [copyBookKey.bookId],
  );
  assert.deepEqual(
    new Set(
      (await books.list({ principal: primary, query: '0-306-40615-2', limit: 20 })).items.map(
        ({ bookId }) => bookId,
      ),
    ),
    new Set([bookKey.bookId, copyBookKey.bookId]),
  );
  assert.deepEqual(
    (await books.listReadingEvents({ principal: primary, ...bookKey })).items.map(
      ({ eventId }) => eventId,
    ),
    [readingKey.eventId],
  );
  assert.deepEqual(
    (await books.listReadingEvents({ principal: primary, ...copyBookKey })).items,
    [],
  );
  await books.deleteBook({
    principal: co,
    ...copyBookKey,
    expectedVersion: createdCopy.version,
    confirmCascade: true,
  });
  for (const distractor of distractorBookKeys) {
    await books.deleteBook({
      principal: co,
      ...distractor,
      expectedVersion: 1,
      confirmCascade: true,
    });
  }
  for (const actor of [primary, co]) {
    for (const table of tables.filter((name) => name !== 'local_pilot_child_growth_journals')) {
      const deletion = await raw(actor, `DELETE FROM ${table} WHERE household_id = $1`, [
        active.household,
      ]);
      assert.equal(deletion.rowCount, 0, table);
    }
  }
  const restoredToy = await toys.restore({
    principal: primary,
    ...toyKey,
    expectedVersion: archivedToy.version,
  });
  const restoredBook = await books.restore({
    principal: primary,
    ...bookKey,
    expectedVersion: archivedBook.version,
  });

  await toys.deletePlayEvent({ ...guardian, ...playKey, expectedVersion: 2 });
  await books.deleteReadingEvent({ ...guardian, ...readingKey, expectedVersion: 2 });
  await books.deleteGoal({ ...guardian, ...goalKey });
  await toys.deleteToy({
    ...guardian,
    ...toyKey,
    expectedVersion: restoredToy.version,
    confirmCascade: true,
  });
  // Deleting the entire toy removes its remaining challenge and ability link.
  const afterDelete = await snapshot();
  assert.deepEqual(
    afterDelete.map((records) => records.length),
    [1, 0, 0, 0, 0, 1, 0, 0],
  );
  const archived = await journals.archive({
    principal: primary,
    ...journalKey,
    expectedVersion: 2,
  });
  await journals.deleteJournal({
    ...guardian,
    ...journalKey,
    expectedVersion: archived.version,
    confirmPermanentDeletion: true,
  });

  // Simulate an authorized role handoff committing between two requests by the same principal.
  const deleteBook = () =>
    books.deleteBook({
      principal: caregiver,
      ...bookKey,
      expectedVersion: restoredBook.version,
      confirmCascade: true,
    });
  await assert.rejects(deleteBook(), LocalPilotBookAuthorityError);
  await owner.query('BEGIN');
  try {
    await owner.query('ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY');
    const changed = await owner.query(
      "UPDATE local_pilot_members SET role='co_guardian' WHERE household_id=$1 AND id=$2 AND role='caregiver'",
      [caregiver.householdId, caregiver.memberId],
    );
    assert.equal(changed.rowCount, 1);
    await owner.query('ALTER TABLE local_pilot_members FORCE ROW LEVEL SECURITY');
    await owner.query('COMMIT');
  } catch (error) {
    await owner.query('ROLLBACK');
    throw error;
  }
  await deleteBook();
  assert.ok((await snapshot()).every((records) => records.length === 0));
}
