import { basename, isAbsolute, normalize } from 'node:path';
import { URL } from 'node:url';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

export const LOCAL_PILOT_RECOVERY_RUNNER_OK = 'LOCAL_PILOT_RECOVERY_RUNNER_OK' as const;
export const LOCAL_PILOT_RECOVERY_RUNNER_FAILED = 'LOCAL_PILOT_RECOVERY_RUNNER_FAILED' as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const INPUT_KEYS = ['databaseUrl', 'socketDirectory'] as const;
const PASSWORD_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');

export class LocalPilotRecoveryRunnerError extends Error {
  readonly code = LOCAL_PILOT_RECOVERY_RUNNER_FAILED;

  constructor() {
    super(LOCAL_PILOT_RECOVERY_RUNNER_FAILED);
    this.name = 'LocalPilotRecoveryRunnerError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{
    name: string;
    code: typeof LOCAL_PILOT_RECOVERY_RUNNER_FAILED;
  }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

/**
 * Exact bridge export. The current bridge supplies only the maintenance DSN and socket coordinate;
 * it does not yet supply authenticated archive, watermark, quarantine identity, lifecycle, catalog,
 * or receipt inputs. Returning success from those two values would create a false recovery marker,
 * so this checkpoint intentionally fails closed until the infrastructure composes the reviewed
 * `completeLocalPilotOfflineQuarantineRestore` flow.
 */
export async function runLocalPilotRecovery(
  value: unknown,
): Promise<typeof LOCAL_PILOT_RECOVERY_RUNNER_OK> {
  try {
    const input = exactInput(value);
    assertExactMaintenanceUrl(input.databaseUrl, input.socketDirectory);
    return runnerFail();
  } catch {
    throw new LocalPilotRecoveryRunnerError();
  }
}

function exactInput(value: unknown): Readonly<{ databaseUrl: string; socketDirectory: string }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return runnerFail();
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return runnerFail();
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== INPUT_KEYS.length || keys.some((key, index) => key !== INPUT_KEYS[index])) {
    return runnerFail();
  }
  const databaseUrl = exactString(record['databaseUrl']);
  const socketDirectory = exactString(record['socketDirectory']);
  if (
    !isAbsolute(socketDirectory) ||
    normalize(socketDirectory) !== socketDirectory ||
    basename(socketDirectory) !== 'postgresql'
  ) {
    return runnerFail();
  }
  return Object.freeze({ databaseUrl, socketDirectory });
}

function assertExactMaintenanceUrl(value: string, socketDirectory: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return runnerFail();
  }
  if (
    url.toString() !== value ||
    url.protocol !== 'postgresql:' ||
    url.username !== PROFILE.coordinates.maintenanceRole ||
    !matchesEntire(PASSWORD_PATTERN, url.password) ||
    url.hostname !== 'localhost' ||
    url.port !== '' ||
    url.pathname !== `/${PROFILE.deployment.databaseName}` ||
    url.hash !== '' ||
    url.searchParams.size !== 1 ||
    url.searchParams.get('host') !== socketDirectory
  ) {
    url.password = '';
    return runnerFail();
  }
  url.password = '';
}

function exactString(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 2_048 ||
    value.includes('\0') ||
    value.includes('\r') ||
    value.includes('\n')
  ) {
    return runnerFail();
  }
  return value;
}

function matchesEntire(pattern: RegExp, value: string): boolean {
  const match = pattern.exec(value);
  return match?.[0] === value;
}

function runnerFail(): never {
  throw new LocalPilotRecoveryRunnerError();
}
