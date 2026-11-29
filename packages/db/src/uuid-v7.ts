import { randomBytes } from 'node:crypto';

export function createUuidV7(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff)
    throw new RangeError('UUIDv7 timestamp out of range');
  const timeHex = now.toString(16).padStart(12, '0');
  const randomHex = randomBytes(9).toString('hex');
  const variant = ((Number.parseInt(randomHex[3] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${timeHex.slice(0, 8)}-${timeHex.slice(8)}-7${randomHex.slice(0, 3)}-${variant}${randomHex.slice(3, 6)}-${randomHex.slice(6, 18)}`;
}
