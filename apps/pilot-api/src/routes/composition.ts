import type { WebRateLimitCounter } from '../http/shared-rate-limit.js';
import type { WebAuthDeployment } from '@parenting-assistant/config/web-auth-deployment';
import type {
  LocalPilotRuntimeDatabaseBundle,
  FindExactLocalPilotTurnInput,
  LocalPilotTurn,
  StoredLocalPilotTurn,
  StoreLocalPilotTurnInput,
} from '@parenting-assistant/db';
import type { LocalPilotRequestIdDeriver } from '../request-id-deriver.js';
import type { DbBackedLocalPilotProofConsumer } from '../login-proof.js';
import type { HmacLocalPilotSessionCodec } from '../session-codec.js';

export interface LocalPilotTurnRepositoryPort {
  store(input: StoreLocalPilotTurnInput, signal?: AbortSignal): Promise<StoredLocalPilotTurn>;
  findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined>;
}

export type BuildLocalPilotAppOptions = Readonly<{
  audience: string;
  webAuthDeployment?: WebAuthDeployment;
  conversationStreamingEnabled?: boolean;
  webRateLimitCounter?: WebRateLimitCounter;
  proofConsumer: DbBackedLocalPilotProofConsumer;
  sessionCodec: HmacLocalPilotSessionCodec;
  requestIdDeriver: LocalPilotRequestIdDeriver;
  runtimeDatabase: LocalPilotRuntimeDatabaseBundle;
}>;

export type ValidLocalPilotAppComposition = BuildLocalPilotAppOptions &
  Readonly<{ turns: LocalPilotTurnRepositoryPort }>;
