// LA-RH-07: real Chrome, an isolated HTTPS Web process, and a disposable PG17 household.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { withFixtureBrowser } from './ci-report-upload-browser.mjs';

const books = '/v1/books';
const browserBooks = '/pilot/v1/books';
const isbn = '9780306406157';
const oldTitle = '合成验收：已赠出的纸船';
const competingTitle = '合成验收：已售出的纸船';
const draftTitle = '合成验收：新购纸船';
const draftNotes = '合成草稿：打开旧档后应保留此备注';
const historyNote = '合成旧档阅读记录';
const oldBook = {
  title: oldTitle,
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
  isbn10: null,
  isbn13: isbn,
  series: null,
  volumeNumber: null,
  subjects: [],
  bookType: null,
  recommendedAge: { minimumMonths: null, maximumMonths: null },
  description: null,
  coverUrl: null,
  acquiredOn: null,
  acquisitionMethod: null,
  tags: [],
  notes: null,
  catalogSource: null,
  fieldSources: [],
  holdingStatus: 'gifted',
  purchaseChannel: null,
  purchaseAmount: null,
  purchaseCurrency: null,
};

const attemptKey = () => randomBytes(32).toString('base64url');

export async function verifyResourceHoldingsBrowser(context) {
  const { request, wife, husband } = context.family;
  async function json(method, path, member, body, expected = 200) {
    const headers =
      body === undefined
        ? member
        : { ...member, 'content-length': String(Buffer.byteLength(JSON.stringify(body))) };
    const reply = await request(method, path, headers, body);
    assert.equal(reply.status, expected, method + ' ' + path);
    return JSON.parse(reply.body);
  }

  const attemptedPost = (path, member, key, payload, status) =>
    json(
      'POST',
      path,
      { ...member, 'idempotency-key': key },
      { ...payload, idempotencyKey: key },
      status,
    );

  const identity = await json('PUT', '/v1/child-profile/identity-draft', wife, {
    expectedVersion: 0,
    identity: { nickname: '合成验收', birthDate: '2024-05-01' },
  });
  await json('POST', '/v1/child-profile/confirm', wife, { expectedVersion: identity.version });
  const { book: original } = await attemptedPost(books, wife, attemptKey(), { book: oldBook }, 201);
  const originalPath = books + '/' + original.bookId;
  const { goal } = await attemptedPost(
    originalPath + '/goals',
    wife,
    attemptKey(),
    { goal: { type: 'reading', title: '合成旧档阅读目标', successCriteria: null, sortOrder: 1 } },
    201,
  );
  const { readingEvent } = await attemptedPost(
    originalPath + '/reading-events',
    wife,
    attemptKey(),
    {
      event: {
        occurredOn: '2025-06-03',
        goalId: goal.goalId,
        readingMode: 'co_reading',
        observationStage: 'exploring',
        comprehensionSignals: ['recognition'],
        notes: historyNote,
      },
    },
    201,
  );

  async function bookList(query = '') {
    // Chrome restores and rotates the wife's passkey session. Read back from the other member.
    const page = await json('GET', books + query, husband);
    assert.equal(page.nextCursor, null, 'the complete synthetic library fits in a single page');
    return page.items;
  }

  await withFixtureBrowser(
    context,
    async ({ login, wait, change, click, evaluate, node, fixturePostResponse }) => {
      const confirmation = '#book-create-anyway';
      const save = '#book-save-button';
      const candidates = '#book-duplicate-list .resource-duplicate-card';
      const titles = (selector) =>
        'Array.from(document.querySelectorAll(' +
        JSON.stringify(selector) +
        '), (e) => e.textContent).sort()';
      const waitForTitles = (selector, expected, label) =>
        wait(
          'JSON.stringify(' +
            titles(selector) +
            ') === ' +
            JSON.stringify(JSON.stringify([...expected].sort())),
          label,
        );
      const snapshot = () =>
        evaluate(
          '((e)=>({key:e.dataset.resourceAttempt, proof:e.dataset.duplicateConfirmation, checked:e.checked}))(' +
            node(confirmation) +
            ')',
        );
      const draft = () =>
        evaluate(
          '["#book-title","#book-isbn13","#book-notes","#book-holding-status"].map(s=>document.querySelector(s).value)',
        );
      const visibleInView = (view, selector) =>
        node('#book-' + view + '-view-tab[aria-selected="true"]') +
        ' && ' +
        node(selector) +
        '?.offsetWidth > 0';
      const detail = (title, goals, events) =>
        wait(
          visibleInView('library', '#book-detail') +
            ' && ' +
            node('#book-detail-summary') +
            '?.textContent === ' +
            JSON.stringify(title + ' · ' + goals + ' 个目标 · ' + events + ' 条阅读记录'),
          'visible library detail with exact goal and event counts',
        );
      const saveResponse = async (status, { drop = false, captureResponseBody = false } = {}) => {
        const { postData, responseBody } = await fixturePostResponse(
          browserBooks,
          () => click(save),
          {
            status,
            drop,
            capturePostData: true,
            captureResponseBody,
          },
        );
        return {
          posted: JSON.parse(postData),
          response: responseBody === undefined ? undefined : JSON.parse(responseBody),
        };
      };

      await login(wife, '/resources/books');
      assert.equal(await evaluate('isSecureContext'), true);
      await waitForTitles('#book-list .resource-card strong', [oldTitle], 'original gifted book');
      await click('#book-import-view-tab');
      await change('#book-title', draftTitle);
      await change('#book-isbn13', isbn);
      await change('#book-notes', draftNotes);
      await click(save);
      await waitForTitles(candidates + ' strong', [oldTitle], 'initial duplicate result');
      const initial = await snapshot();
      assert.match(initial.key, /^[A-Za-z0-9_-]{43}$/u);
      assert.match(initial.proof, /^[A-Za-z0-9_-]{43}$/u);
      assert.equal(initial.checked, false);
      assert.match(await evaluate(node(candidates) + '.textContent'), /强匹配.*已赠出/u);
      const originalDraft = [draftTitle, isbn, draftNotes, 'held'];
      assert.deepEqual(await draft(), originalDraft);

      await click(candidates + ' button');
      await detail(oldTitle, 1, 1);
      assert.match(
        await evaluate(node('#book-event-list .resource-timeline-item') + '.textContent'),
        /合成旧档阅读记录/u,
      );
      await click('#book-import-view-tab');
      await wait(visibleInView('import', '#book-form'), 'return to the visible import draft');
      assert.deepEqual(await draft(), originalDraft);
      assert.deepEqual(
        await snapshot(),
        initial,
        'opening and returning from the old book preserves the same attempt',
      );
      await click(confirmation);

      // The other member commits a sold copy after Chrome has confirmed the earlier candidate set.
      const competingBook = { ...oldBook, title: competingTitle, holdingStatus: 'sold' };
      const competingKey = attemptKey();
      const competingCheck = await attemptedPost(
        books + '/preflight',
        husband,
        competingKey,
        { book: competingBook },
        200,
      );
      assert.deepEqual(
        competingCheck.matches.map(({ bookId }) => bookId),
        [original.bookId],
      );
      const { book: competing } = await attemptedPost(
        books,
        husband,
        competingKey,
        {
          book: competingBook,
          createAnyway: true,
          duplicateConfirmation: competingCheck.duplicateConfirmation,
        },
        201,
      );
      assert.equal((await bookList()).length, 2);

      const { posted: stale } = await saveResponse(409);
      assert.equal(stale.idempotencyKey, initial.key);
      assert.equal(stale.duplicateConfirmation, initial.proof);
      assert.equal(stale.createAnyway, true);
      await wait(
        node('#book-form-status') + '?.textContent.includes("查重候选已更新")',
        'stale confirmation refreshed',
      );
      await waitForTitles(
        candidates + ' strong',
        [oldTitle, competingTitle],
        'latest two candidate records',
      );
      const refreshed = await snapshot();
      assert.equal(refreshed.key, initial.key);
      assert.match(refreshed.proof, /^[A-Za-z0-9_-]{43}$/u);
      assert.notEqual(refreshed.proof, initial.proof);
      assert.equal(refreshed.checked, false);
      assert.deepEqual(await draft(), originalDraft);
      assert.deepEqual(
        new Set((await bookList()).map(({ bookId }) => bookId)),
        new Set([original.bookId, competing.bookId]),
      );

      await click(confirmation);
      const { posted: committed } = await saveResponse(201, { drop: true });
      assert.equal(committed.idempotencyKey, initial.key);
      assert.equal(committed.duplicateConfirmation, refreshed.proof);
      assert.deepEqual(committed.book, stale.book);
      await wait(
        node('#book-form-status') + '?.textContent.includes("当前表单和候选仍保留")',
        'lost create response leaves a retryable draft',
      );
      assert.deepEqual(await draft(), originalDraft);
      assert.deepEqual(await snapshot(), { ...refreshed, checked: true });
      const heldAfterLoss = await bookList('?holdingStatus=held');
      assert.equal(heldAfterLoss.length, 1);
      const [created] = heldAfterLoss;
      assert.equal(created.book.title, draftTitle);
      assert.equal(created.version, 1);
      assert.notEqual(created.bookId, original.bookId);

      const { posted: retry, response: replay } = await saveResponse(201, {
        captureResponseBody: true,
      });
      assert.deepEqual(retry, committed, 'Chrome retries the exact attempt and post data');
      assert.equal(
        replay.book.bookId,
        created.bookId,
        'the original attempt returns the committed resource',
      );
      assert.equal(replay.book.version, created.version);
      await detail(draftTitle, 0, 0);
      assert.deepEqual(
        new Set((await bookList()).map(({ bookId }) => bookId)),
        new Set([original.bookId, competing.bookId, created.bookId]),
      );
      await change('#book-list-holding-status', 'held');
      await waitForTitles(
        '#book-list .resource-card strong',
        [draftTitle],
        'held filter shows only the new book',
      );
      await click('#book-list .resource-card button:first-child');
      await detail(draftTitle, 0, 0);
      assert.match(await evaluate(node('#book-event-list') + '.textContent'), /尚未记录阅读事件/u);

      await change('#book-list-holding-status', 'gifted');
      await waitForTitles(
        '#book-list .resource-card strong',
        [oldTitle],
        'gifted filter shows only the original book',
      );
      await click('#book-list .resource-card button:first-child');
      await detail(oldTitle, 1, 1);
      assert.match(
        await evaluate(node('#book-event-list .resource-timeline-item') + '.textContent'),
        /合成旧档阅读记录/u,
      );
      const preserved = await json('GET', originalPath, husband);
      assert.deepEqual(
        preserved.goals.map(({ goalId }) => goalId),
        [goal.goalId],
      );
      assert.deepEqual(
        preserved.readingEvents.map(({ eventId }) => eventId),
        [readingEvent.eventId],
      );
      const independent = await json('GET', books + '/' + created.bookId, husband);
      assert.deepEqual(independent.goals, []);
      assert.deepEqual(independent.readingEvents, []);
    },
  );
  process.stdout.write(
    'LA-RH-07 browser PASS: old record round trip, stale confirmation, lost-response retry, held filter and isolated history.\n',
  );
}
