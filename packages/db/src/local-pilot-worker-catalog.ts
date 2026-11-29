export const INVALID_WORKER_PRIVILEGES = `NOT w.rolcanlogin OR w.rolinherit OR w.rolsuper OR w.rolbypassrls
          OR w.rolcreatedb OR w.rolcreaterole OR w.rolreplication
          OR EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE w.oid IN (roleid,member))
          OR EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=w.oid)
          OR NOT EXISTS (SELECT FROM pg_catalog.aclexplode(d.datacl) a WHERE a.grantee=w.oid AND a.privilege_type='CONNECT')
          OR EXISTS (SELECT FROM pg_catalog.aclexplode(d.datacl) a WHERE a.grantee=w.oid
                     AND (a.privilege_type<>'CONNECT' OR a.is_grantable))
          OR EXISTS (SELECT FROM pg_catalog.pg_shdepend x WHERE x.refclassid='pg_catalog.pg_authid'::regclass
                     AND x.refobjid=w.oid AND x.dbid IN (0,d.oid) AND x.deptype='o')
          OR EXISTS (SELECT FROM pg_catalog.pg_parameter_acl WHERE
                     pg_catalog.has_parameter_privilege(w.oid,parname,'SET') OR
                     pg_catalog.has_parameter_privilege(w.oid,parname,'ALTER SYSTEM'))
          OR EXISTS (SELECT FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) a
                     WHERE a.grantee=w.oid AND (n.oid<>s.oid OR a.privilege_type<>'USAGE' OR a.is_grantable))
          OR EXISTS (SELECT FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a WHERE a.grantee=w.oid)
          OR EXISTS (SELECT FROM pg_catalog.pg_attribute c CROSS JOIN LATERAL pg_catalog.aclexplode(c.attacl) a WHERE a.grantee=w.oid)
          OR EXISTS (SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
                     WHERE a.grantee=w.oid AND (p.pronamespace<>s.oid OR a.is_grantable OR a.privilege_type<>'EXECUTE'
                       OR p.proname NOT IN ('pa_job_claim','pa_job_recover','pa_job_renew','pa_job_intent',
                                             'pa_job_finish','pa_job_fail','pa_job_reconcile')))
          OR (SELECT count(*) FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
              WHERE p.pronamespace=s.oid AND a.grantee=w.oid)
             <> CASE WHEN pg_catalog.has_schema_privilege(w.oid,s.oid,'USAGE') THEN 7 ELSE 0 END`;

// An installed database identifies its worker by its claim grant. Before installation,
// the managed migration connection names the platform-delivered login explicitly.
export const WORKER_ROLE_CTES = `
  worker_role AS (
    SELECT w.* FROM pg_catalog.pg_roles w
    WHERE w.rolname = NULLIF(pg_catalog.current_setting('app.local_pilot_worker_role',true),'')
       OR w.oid IN (
         SELECT a.grantee FROM pg_catalog.pg_proc p JOIN target_schema s ON s.oid=p.pronamespace
         CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
         WHERE p.proname='pa_job_claim' AND a.grantee<>p.proowner AND a.privilege_type='EXECUTE')
  ),
  worker_boundary AS (
    SELECT (SELECT count(*) FROM worker_role) <= 1
      AND (NULLIF(pg_catalog.current_setting('app.local_pilot_worker_role',true),'') IS NULL OR EXISTS (
        SELECT FROM worker_role WHERE rolname=pg_catalog.current_setting('app.local_pilot_worker_role',true)))
      AND NOT EXISTS (
        SELECT FROM worker_role w CROSS JOIN target_database d CROSS JOIN target_schema s
        WHERE w.oid IN (d.datdba,s.nspowner,(SELECT oid FROM runtime_role),
                        (SELECT oid FROM issuer_role),(SELECT oid FROM maintenance_role))
          OR ${INVALID_WORKER_PRIVILEGES}
      ) AS ok
  )`;
