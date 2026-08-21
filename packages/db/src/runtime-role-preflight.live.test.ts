import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  assertDatabaseRuntimeRoleBaseline,
  DatabaseRuntimeRolePreflightError,
} from './runtime-role-preflight.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;

describe.skipIf(liveDatabaseUrl === undefined)('database runtime role PostgreSQL preflight', () => {
  it('executes the complete catalog query and rejects the development database identity', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }

    const pool = new Pool({ connectionString: liveDatabaseUrl, max: 1 });
    try {
      let catalogQueryCompleted = false;
      const observedDatabase = {
        query: async <Row extends Record<string, unknown>>(
          text: string,
          values?: readonly unknown[],
        ) => {
          const result = await pool.query<Row>(text, values as unknown[] | undefined);
          catalogQueryCompleted = true;
          return result;
        },
      };
      await expect(
        assertDatabaseRuntimeRoleBaseline(observedDatabase, {
          expectedRole: 'tenant_runtime',
          schemaName: 'public',
        }),
      ).rejects.toEqual(new DatabaseRuntimeRolePreflightError());
      expect(catalogQueryCompleted).toBe(true);
    } finally {
      await pool.end();
    }
  });
});
