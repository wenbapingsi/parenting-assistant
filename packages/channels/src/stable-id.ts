import { createHash } from 'node:crypto';

/** Length-prefix values so distinct component boundaries cannot hash to the same input. */
export function stableDigest(namespace: string, ...values: readonly string[]): string {
  const hash = createHash('sha256');
  hash.update(`${namespace.length}:${namespace}`);
  for (const value of values) {
    hash.update(`${value.length}:${value}`);
  }
  return hash.digest('hex');
}

export function stableId(prefix: string, namespace: string, ...values: readonly string[]): string {
  return `${prefix}_${stableDigest(namespace, ...values).slice(0, 32)}`;
}
