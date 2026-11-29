// The two-int key space is independent of the bigint conversation/request locks.
// Shared holders may write different turns concurrently. Device mutations hold
// the exclusive side only for their existing SQL statement in this schema.
const SESSION_LOCK_KEY = '1346455093, pg_catalog.hashtext(pg_catalog.current_schema()::text)';
export const LOCK_WEB_SESSION_FOR_COMMIT = `SELECT pg_catalog.pg_advisory_xact_lock_shared(${SESSION_LOCK_KEY})`;

export function webPasskeyCommand(schema: string, action: string): string {
  const routine = ['recovery', 'recover', 'replacement', 'replaceRecovery'].includes(action)
    ? 'pa_local_pilot_web_recovery'
    : 'pa_local_pilot_web_passkey';
  const query = `SELECT "${schema.replaceAll('"', '""')}".${routine}($1::text,$2::jsonb) AS result`;
  if (['register', 'login', 'rotate', 'logout', 'recover'].includes(action)) {
    // The FROM row is produced by the lock before the mutating target expression runs.
    return `${query} FROM pg_catalog.pg_advisory_xact_lock(${SESSION_LOCK_KEY})`;
  }
  return query;
}
