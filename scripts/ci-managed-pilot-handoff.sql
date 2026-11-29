-- One-time platform fixture in the job's disposable PostgreSQL 17 service.
-- The application subprocesses run later, with only ordinary login credentials.
SELECT format(
  'CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION',
  role_name, role_name || '-ci-only'
)
FROM (VALUES ('j1h_migrator'), ('j1h_worker'), ('j1h_runtime'), ('j1h_issuer'), ('j1h_maintenance'),
             ('j1h_linked_runtime'), ('j1h_linked_issuer')) AS roles(role_name)
\gexec

CREATE ROLE j1h_group NOLOGIN NOINHERIT;
GRANT j1h_group TO j1h_linked_runtime WITH INHERIT FALSE, SET FALSE;
GRANT j1h_linked_issuer TO j1h_group WITH INHERIT FALSE, SET FALSE;

CREATE DATABASE j1h_pilot OWNER j1h_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE j1h_pilot FROM PUBLIC;
GRANT CONNECT ON DATABASE j1h_pilot TO j1h_runtime, j1h_issuer, j1h_maintenance;
\connect j1h_pilot
CREATE SCHEMA j1h_schema AUTHORIZATION j1h_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Every expected login can connect here, but the migrator does not own this database.
CREATE DATABASE j1h_wrong_owner OWNER postgres TEMPLATE template0;
REVOKE ALL ON DATABASE j1h_wrong_owner FROM PUBLIC;
GRANT CONNECT ON DATABASE j1h_wrong_owner TO j1h_migrator, j1h_runtime, j1h_issuer, j1h_maintenance;
\connect j1h_wrong_owner
CREATE SCHEMA j1h_schema AUTHORIZATION j1h_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- The real purge procedure requires a dedicated database with exactly one household.
CREATE DATABASE j1h_objects OWNER j1h_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE j1h_objects FROM PUBLIC;
GRANT CONNECT ON DATABASE j1h_objects TO j1h_runtime, j1h_issuer, j1h_maintenance;
\connect j1h_objects
CREATE SCHEMA j1h_schema AUTHORIZATION j1h_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Knowledge import and rollback have a separate database and catalog namespace.
CREATE DATABASE j1h_knowledge OWNER j1h_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE j1h_knowledge FROM PUBLIC;
GRANT CONNECT ON DATABASE j1h_knowledge TO j1h_runtime, j1h_issuer, j1h_maintenance;
\connect j1h_knowledge
CREATE SCHEMA j1h_schema AUTHORIZATION j1h_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Dedicated empty household for replacing successive HTTPS application processes.
CREATE DATABASE j1h_redeploy OWNER j1h_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE j1h_redeploy FROM PUBLIC;
GRANT CONNECT ON DATABASE j1h_redeploy TO j1h_runtime, j1h_issuer, j1h_maintenance;
\connect j1h_redeploy
CREATE SCHEMA j1h_schema AUTHORIZATION j1h_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Matching provisioned but empty database for a misplaced Web connection.
CREATE DATABASE j1h_redeploy_empty OWNER j1h_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE j1h_redeploy_empty FROM PUBLIC;
GRANT CONNECT ON DATABASE j1h_redeploy_empty TO j1h_runtime, j1h_issuer, j1h_maintenance;
\connect j1h_redeploy_empty
CREATE SCHEMA j1h_schema AUTHORIZATION j1h_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Exercise enabling the worker on an installation previously run with four logins.
CREATE DATABASE j1h_jobs OWNER j1h_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE j1h_jobs FROM PUBLIC;
GRANT CONNECT ON DATABASE j1h_jobs TO j1h_runtime, j1h_issuer, j1h_maintenance;
\connect j1h_jobs
CREATE SCHEMA j1h_schema AUTHORIZATION j1h_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
