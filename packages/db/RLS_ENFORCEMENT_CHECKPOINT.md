# RLS enforcement checkpoint

This checkpoint proves a narrow PostgreSQL primitive without activating RLS in any current
application composition.

The test-only contract creates one random, non-login duty role with exactly these attributes:

- `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT`, and
  `NOREPLICATION`;
- no schema or table ownership;
- schema `USAGE`, helper-function `EXECUTE`, and table `SELECT`, `INSERT`, `UPDATE`, and `DELETE`;
- no schema `CREATE` and no table `TRUNCATE`, `REFERENCES`, or `TRIGGER`.

The live test creates only a random schema, one canonical direct-`household_id` table, a
two-household synthetic fixture, and a random temporary role. The isolated test administrator uses
`SET SESSION AUTHORIZATION` so both `session_user` and `current_user` are the non-owner role; it does
not rely on an owner session with only `SET ROLE`. It enables and forces RLS on that fixture, proves
default denial without transaction context, proves cross-household denial for all four CRUD
operations, proves `WITH CHECK` prevents moving a row between households, and proves the minimum
same-household CRUD path. The fixture schema and role are removed after the test.

Run the proof against an isolated PostgreSQL test database whose test administrator may create
temporary roles and use `SET SESSION AUTHORIZATION` for those roles (normally a test-only
superuser-equivalent capability that must never be granted to an application runtime):

```sh
PA_DB_MIGRATION_TEST_URL='postgresql://…/isolated-test' \
  npm test --workspace @parenting-assistant/db -- \
  src/rls-enforcement-checkpoint.test.ts \
  src/rls-enforcement-checkpoint.live.test.ts
```

## Why this is not an enforce migration

Migration `0010_runtime_roles_and_rls_expand` intentionally installs policies without enabling or
forcing RLS. A generic activation remains unsafe until all of the following are reviewed and proven:

- production API, ingress, worker, security-recorder, and operator identities use separate pools and
  exact table/command grants;
- every household-known repository enters a transaction-local `app.household_id` scope before SQL;
- global service paths such as callback dedupe, unbound onboarding, address lookup, token lookup,
  queue discovery, and operator repair have narrower service-specific policies or stored procedures;
- user/first-membership bootstrap avoids the circular membership visibility boundary;
- the membership-revocation trigger succeeds under the final role policies;
- all active policies pass the same non-owner, non-superuser, non-`BYPASSRLS` negative matrix on the
  real schema.

Until those conditions are met, no script or application entrypoint in this checkpoint activates the
inactive application policies, and its result does not permit real family data.

This one-table proof is not an application-wide grant matrix and must not be reported as the
`active_rls_roles` release gate. It proves only the canonical direct-tenant policy and role mechanics
that the later full-schema gate must reuse.
