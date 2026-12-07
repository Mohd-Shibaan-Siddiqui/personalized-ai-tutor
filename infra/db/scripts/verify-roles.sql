-- Checks that the three roles have exactly the privileges they should.
-- Run as the postgres superuser against one database. Everything happens inside a
-- transaction that is rolled back, so nothing is left behind.
-- Invoked by infra/db/scripts/verify-db.sh (npm run db:verify).
\set ON_ERROR_STOP on
\pset footer off

\echo '-- roles'
SELECT rolname, rolcanlogin AS can_login, rolcreatedb AS can_create_db, rolsuper AS superuser
FROM pg_roles WHERE rolname LIKE 'tutor\_%' ORDER BY rolname;

\echo '-- pgvector'
SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';

BEGIN;

-- 1. The migrator can create tables and sequences.
SET ROLE tutor_migrator;
CREATE TABLE verify_roles_tmp (id int PRIMARY KEY, note text);
CREATE SEQUENCE verify_roles_seq;
RESET ROLE;

-- 2. The app can read/write data (granted automatically by default privileges)...
SET ROLE tutor_app;
INSERT INTO verify_roles_tmp VALUES (1, 'written by tutor_app');
UPDATE verify_roles_tmp SET note = note || ' and updated' WHERE id = 1;
SELECT nextval('verify_roles_seq') > 0 AS app_can_use_sequences;
SELECT ('[1,2,3]'::vector <=> '[1,2,4]'::vector) < 1 AS app_can_use_vector_type;
DELETE FROM verify_roles_tmp WHERE id = 1;

-- ...but cannot change the schema.
DO $$
BEGIN
  CREATE TABLE verify_roles_forbidden (id int);
  RAISE EXCEPTION 'FAIL: tutor_app was able to create a table';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'OK: tutor_app cannot create tables';
END $$;
RESET ROLE;

-- 3. New tables are never readable by the AI role: migrations grant it access table by table
--    (database-schema.md § 7), and default privileges give it nothing.
SET ROLE tutor_ai;
DO $$
BEGIN
  PERFORM 1 FROM verify_roles_tmp;
  RAISE EXCEPTION 'FAIL: tutor_ai could read a table without a grant';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'OK: tutor_ai cannot read tables it was not granted';
END $$;
DO $$
BEGIN
  CREATE TABLE verify_roles_forbidden (id int);
  RAISE EXCEPTION 'FAIL: tutor_ai was able to create a table';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'OK: tutor_ai cannot create tables';
END $$;
RESET ROLE;

ROLLBACK;
\echo '-- privilege checks passed'
