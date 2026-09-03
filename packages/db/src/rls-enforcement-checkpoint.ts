const CANONICAL_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const EXPECTED_COORDINATE_KEYS = [
  'helperName',
  'policyName',
  'runtimeRole',
  'schemaName',
  'tableName',
] as const;

/**
 * Exact privileges used by the isolated FORCE-RLS proof. This is deliberately
 * narrower than a production role bootstrap: it proves one canonical direct
 * household_id CRUD boundary without granting ownership, schema mutation, DDL,
 * or role powers.
 */
export const RLS_ENFORCEMENT_CHECKPOINT_CONTRACT = Object.freeze({
  activation: Object.freeze({ enable: true, force: true }),
  context: Object.freeze({
    setting: 'app.household_id',
    transactionLocal: true,
    absentOrInvalidBehavior: 'deny',
  }),
  grants: Object.freeze({
    function: Object.freeze(['EXECUTE'] as const),
    schema: Object.freeze(['USAGE'] as const),
    table: Object.freeze(['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const),
  }),
  role: Object.freeze({
    bypassRls: false,
    createDatabase: false,
    createRole: false,
    inherit: false,
    login: false,
    ownsSchema: false,
    ownsTable: false,
    replication: false,
    superuser: false,
  }),
});

export type RlsEnforcementCheckpointCoordinates = Readonly<{
  helperName: string;
  policyName: string;
  runtimeRole: string;
  schemaName: string;
  tableName: string;
}>;

/**
 * Renders only the isolated proof contract. It must never be used as a generic
 * production migration: the application-wide role/grant matrix and all
 * service-wide lookup paths require a separate reviewed activation step.
 */
export function renderTestOnlyRlsEnforcementCheckpoint(
  coordinates: RlsEnforcementCheckpointCoordinates,
): readonly string[] {
  const normalized = normalizeCoordinates(coordinates);
  const { helperName, policyName, runtimeRole, schemaName, tableName } = normalized;
  const relation = `${schemaName}.${tableName}`;
  const helper = `${schemaName}.${helperName}()`;

  return Object.freeze([
    `CREATE ROLE ${runtimeRole} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`,
    `REVOKE ALL ON SCHEMA ${schemaName} FROM PUBLIC`,
    `REVOKE ALL ON TABLE ${relation} FROM PUBLIC`,
    `REVOKE ALL ON FUNCTION ${helper} FROM PUBLIC`,
    `GRANT USAGE ON SCHEMA ${schemaName} TO ${runtimeRole}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${relation} TO ${runtimeRole}`,
    `GRANT EXECUTE ON FUNCTION ${helper} TO ${runtimeRole}`,
    `CREATE POLICY ${policyName} ON ${relation} FOR ALL TO ${runtimeRole} USING (household_id = ${helper}) WITH CHECK (household_id = ${helper})`,
    `ALTER TABLE ${relation} ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE ${relation} FORCE ROW LEVEL SECURITY`,
  ]);
}

function normalizeCoordinates(
  coordinates: RlsEnforcementCheckpointCoordinates,
): RlsEnforcementCheckpointCoordinates {
  if (!isExactRecord(coordinates, EXPECTED_COORDINATE_KEYS)) {
    throw new TypeError('Invalid RLS enforcement checkpoint coordinates');
  }
  const { helperName, policyName, runtimeRole, schemaName, tableName } = coordinates;
  for (const identifier of [helperName, policyName, runtimeRole, schemaName, tableName]) {
    if (!CANONICAL_IDENTIFIER.test(identifier) || identifier.startsWith('pg_')) {
      throw new TypeError('Invalid RLS enforcement checkpoint coordinates');
    }
  }
  return Object.freeze({ helperName, policyName, runtimeRole, schemaName, tableName });
}

function isExactRecord(
  value: unknown,
  expectedKeys: readonly (string | symbol)[],
): value is Record<PropertyKey, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value).toSorted(comparePropertyKeys);
  return (
    keys.length === expectedKeys.length && keys.every((key, index) => key === expectedKeys[index])
  );
}

function comparePropertyKeys(left: string | symbol, right: string | symbol): number {
  return String(left).localeCompare(String(right), 'en');
}
