export type WebAuthDeployment = Readonly<{ origin: string; rpId: string }>;

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

/** The configured browser origin is independent of the loopback TLS listener. */
export function parseWebAuthDeployment(
  origin: string | undefined,
  rpId: string | undefined,
): WebAuthDeployment | undefined {
  if (origin === undefined && rpId === undefined) return undefined;
  const message = 'Web authentication requires a canonical HTTPS origin and its exact DNS hostname';
  if (typeof origin !== 'string' || origin.length > 270 || typeof rpId !== 'string') {
    throw new TypeError(message);
  }
  const address = URL.parse(origin);
  const labels = rpId.split('.');
  if (
    !address ||
    address.protocol !== 'https:' ||
    origin !== address.origin ||
    address.hostname !== rpId ||
    rpId.length > 253 ||
    labels.length < 2 ||
    labels.some((label) => !dnsLabel.test(label)) ||
    /^\d+$/u.test(labels.at(-1)!) ||
    rpId.endsWith('.localhost') ||
    address.port === '0'
  ) {
    throw new TypeError(message);
  }
  return Object.freeze({ origin, rpId });
}
