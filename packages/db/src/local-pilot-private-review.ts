import type { FieldProtector } from './field-protection.js';
import type { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';
import {
  decodePrivateReviewTurn,
  type LocalPilotConversation,
  type LocalPilotTurn,
  type LocalPilotTurnPrincipal,
} from './local-pilot-turns.js';

export type PrivateReviewInput = Readonly<{
  action: 'list' | 'search' | 'detail';
  targetMemberId: string | null;
  conversationId: string | null;
  cursor: string | null;
}>;
type Row = Readonly<{
  turn: LocalPilotTurn;
  firstRequest: string;
  binding: Pick<LocalPilotConversation, 'providerId' | 'model'>;
}>;
type Page = Readonly<{ rows: readonly Row[]; nextCursor: string | null }>;
export class LocalPilotPrivateReviewError extends Error {
  constructor(readonly reason: 'denied' | 'not_found' | 'invalid' | 'unavailable') {
    super('Private review ' + reason);
  }
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

/** Only the human admin composition receives this reader. The ordinary turn store stays owner-only. */
export class PgLocalPilotPrivateReviewRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;

  constructor(transactions: LocalPilotPrincipalTransactionPort, protector: FieldProtector) {
    this.#transactions = transactions;
    this.#protector = protector;
    Object.freeze(this);
  }

  async read(
    principal: LocalPilotTurnPrincipal,
    input: PrivateReviewInput,
    signal: AbortSignal,
  ): Promise<Page> {
    if (
      !['list', 'search', 'detail'].includes(input.action) ||
      [input.targetMemberId, input.conversationId, input.cursor].some(
        (id) => id !== null && !uuid.test(id),
      ) ||
      (input.action === 'detail') !== (input.conversationId !== null) ||
      (input.action === 'detail' && input.targetMemberId === null)
    )
      throw new LocalPilotPrivateReviewError('invalid');
    try {
      const page = await this.#transactions.withPrincipalTransaction(
        principal,
        async (tx) => {
          const result = await tx.query<{
            page: {
              status: string;
              more: boolean;
              rows: {
                id: string;
                turn: Record<string, unknown>;
                first_turn: Record<string, unknown> | null;
                provider_id: LocalPilotConversation['providerId'];
                model: string;
              }[];
            };
          }>(
            'SELECT pa_local_pilot_admin_conversation_review($1,$2::uuid,$3::uuid,$4::uuid) AS page',
            [input.action, input.targetMemberId, input.conversationId, input.cursor],
          );
          const data = result.rows[0]?.page;
          if (
            !data ||
            !Array.isArray(data.rows) ||
            data.rows.length > 12 ||
            typeof data.more !== 'boolean'
          )
            throw new LocalPilotPrivateReviewError('unavailable');
          if (data.status === 'denied' || data.status === 'not_found') return data.status;
          if (data.status !== 'ok') throw new LocalPilotPrivateReviewError('unavailable');
          const rows: Row[] = [];
          for (const record of data.rows) {
            const id = record.turn['member_id'];
            if (
              typeof id !== 'string' ||
              !uuid.test(id) ||
              id === principal.memberId ||
              (input.targetMemberId !== null && id !== input.targetMemberId)
            )
              throw new LocalPilotPrivateReviewError('unavailable');
            const target = { householdId: principal.householdId, memberId: id };
            const turn = await decodePrivateReviewTurn(
              this.#protector,
              record.turn,
              target,
              input.conversationId ?? undefined,
              signal,
            );
            const first =
              record.first_turn === null
                ? turn
                : await decodePrivateReviewTurn(
                    this.#protector,
                    record.first_turn,
                    target,
                    turn.conversationId,
                    signal,
                  );
            rows.push({
              turn,
              firstRequest: first.request,
              binding: { providerId: record.provider_id, model: record.model },
            });
          }
          return { rows, nextCursor: data.more ? rows.at(-1)!.turn.turnId : null };
        },
        { signal },
      );
      // Return fixed denials after commit so the minimal access audit survives.
      if (typeof page === 'string') throw new LocalPilotPrivateReviewError(page);
      return page;
    } catch (error) {
      if (error instanceof LocalPilotPrivateReviewError) throw error;
      throw new LocalPilotPrivateReviewError('unavailable');
    }
  }
}
