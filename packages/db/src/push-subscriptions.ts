import { randomUUID } from 'node:crypto';
import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import type { FieldProtectionContext, FieldProtector } from './field-protection.js';
import type { PrincipalTransactionPort, PrincipalTransactionScope } from './index.js';
import { isPaf2Envelope } from './node-field-protector.js';

/** Supplied by the trusted installation authenticator, never parsed from a public request. */
export interface PushInstallation extends PrincipalTransactionScope {
  readonly accountId: string;
  readonly installationId: string;
}

export interface PushChannel {
  readonly environment: 'sandbox' | 'production';
  readonly topic: string;
}

export interface PushBinding {
  readonly generation: string;
  readonly active: boolean;
}

interface Registration {
  readonly consent: true;
  readonly expectedGeneration: string | null;
  readonly deviceToken: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const statements = {
  binding: 'SELECT pa_push_binding($1,$2,$3,$4,$5,$6) AS binding',
  register: 'SELECT pa_push_register($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS binding',
  withdraw: 'SELECT pa_push_revoke($1,$2,$3,$4,$5,$6,$7) AS binding',
};

export function parsePushInstallation(value: unknown): PushInstallation {
  if (!value || typeof value !== 'object') throw new Error('PUSH_INSTALLATION_INVALID');
  const installation = value as Record<string, unknown>;
  const { householdId, memberId, accountId, installationId } = installation;
  if (
    typeof householdId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(householdId) ||
    typeof memberId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(memberId) ||
    typeof accountId !== 'string' ||
    !uuid.test(accountId) ||
    typeof installationId !== 'string' ||
    !uuid.test(installationId)
  )
    throw new Error('PUSH_INSTALLATION_INVALID');
  return { householdId, memberId, accountId, installationId };
}

export function parsePushChannel(environment: unknown, topic: unknown): PushChannel {
  if (
    (environment !== 'sandbox' && environment !== 'production') ||
    typeof topic !== 'string' ||
    topic.length > 255 ||
    !/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u.test(topic)
  )
    throw new Error('PUSH_CHANNEL_INVALID');
  return { environment, topic };
}

// A delivery resolves a generation to this exact context inside the key-holding service.
export function pushTokenContext(
  installation: PushInstallation,
  channel: PushChannel,
  generation: string,
): FieldProtectionContext {
  return {
    purpose: 'local-pilot-push-token:v1',
    householdId: installation.householdId,
    memberId: installation.memberId,
    channel: 'apns:' + channel.environment,
    recordId: generation,
    fieldName: 'device-token',
    relatedRecordIds: [installation.accountId, installation.installationId, channel.topic],
  };
}

/** Internal owner-connection service; enrollment is composed only in synthetic fixtures. */
export class PushSubscriptions {
  readonly #channel: PushChannel;

  constructor(
    private readonly transactions: PrincipalTransactionPort,
    private readonly protector: FieldProtector,
    channel: PushChannel,
  ) {
    this.#channel = parsePushChannel(channel.environment, channel.topic);
  }

  async binding(installation: PushInstallation): Promise<PushBinding | null> {
    return this.#query(parsePushInstallation(installation), statements.binding, []);
  }

  async register(installation: PushInstallation, input: Registration): Promise<PushBinding> {
    const owner = parsePushInstallation(installation);
    const { expectedGeneration, deviceToken, consent } = input;
    if (
      consent !== true ||
      (expectedGeneration !== null && !uuid.test(expectedGeneration)) ||
      typeof deviceToken !== 'string' ||
      deviceToken.length > 2048 ||
      !/^(?:[0-9A-Fa-f]{2})+$/u.test(deviceToken)
    )
      throw new Error('PUSH_REGISTRATION_INVALID');

    const generation = randomUUID();
    const token = deviceToken.toLowerCase();
    const { environment, topic } = this.#channel;
    // Equality is needed across owners in the same APNs environment and app, including concurrent registrations.
    const fingerprint = await this.protector.keyedFingerprint(
      JSON.stringify([environment, topic, token]),
      'local-pilot-push-address:v1',
    );
    const ciphertext = Buffer.from(
      await this.protector.protectString(token, pushTokenContext(owner, this.#channel, generation)),
    );
    if (!isPaf2Envelope(ciphertext) || !/^[a-f0-9]{64}$/u.test(fingerprint))
      throw new Error('PUSH_TOKEN_PROTECTION_INVALID');

    const receipt = await this.#query(owner, statements.register, [
      expectedGeneration,
      generation,
      Buffer.from(fingerprint, 'hex'),
      ciphertext,
    ]);
    if (!receipt?.active) throw new Error('PUSH_SUBSCRIPTION_UNAVAILABLE');
    return receipt;
  }

  async withdraw(installation: PushInstallation, expectedGeneration: string): Promise<PushBinding> {
    if (!uuid.test(expectedGeneration)) throw new Error('PUSH_GENERATION_INVALID');
    const receipt = await this.#query(parsePushInstallation(installation), statements.withdraw, [
      expectedGeneration,
    ]);
    if (!receipt || receipt.active) throw new Error('PUSH_SUBSCRIPTION_UNAVAILABLE');
    return receipt;
  }

  async #query(
    owner: PushInstallation,
    statement: string,
    args: readonly unknown[],
  ): Promise<PushBinding | null> {
    const { householdId, memberId, accountId, installationId } = owner;
    const { environment, topic } = this.#channel;
    return this.transactions.withPrincipalTransaction({ householdId, memberId }, async (tx) => {
      const { rows } = await tx.query<{ binding: PushBinding | null }>(statement, [
        householdId,
        memberId,
        accountId,
        installationId,
        environment,
        topic,
        ...args,
      ]);
      const receipt = rows[0]?.binding;
      if (receipt === null) return null;
      if (!receipt || !uuid.test(receipt.generation) || typeof receipt.active !== 'boolean')
        throw new Error('PUSH_BINDING_INVALID');
      return { generation: receipt.generation, active: receipt.active };
    });
  }
}
