#!/usr/bin/env bash
# First-start database setup (docs/database-schema.md section 7).
#
# The official postgres image runs every script in /docker-entrypoint-initdb.d exactly ONCE,
# when the data volume is empty. To run it again: npm run db:reset (this DELETES all data).
#
# What it creates:
#   Roles
#     tutor_migrator  owns the schema; used only by Prisma migrations. CREATEDB lets Prisma
#                     create its temporary "shadow database" during `prisma migrate dev`.
#     tutor_app       Node API at runtime: read/write data in tables, but cannot change the schema.
#     tutor_ai        Python AI service: no table access from this script. Migrations grant it access
#                     to document_chunks / processing_jobs only.
#   Databases
#     ai_tutor        development data
#     ai_tutor_test   integration tests (wiped by the test suite)
#   pgvector is enabled in template1, so every database created later (including Prisma's
#   shadow database) has it without needing superuser rights.
set -euo pipefail

: "${TUTOR_MIGRATOR_PASSWORD:?TUTOR_MIGRATOR_PASSWORD is not set}"
: "${TUTOR_APP_PASSWORD:?TUTOR_APP_PASSWORD is not set}"
: "${TUTOR_AI_PASSWORD:?TUTOR_AI_PASSWORD is not set}"

PSQL=(psql -v ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER")

echo "[ai-tutor init] creating roles"
# Passwords are passed as psql variables and inserted with :'name' (safely quoted literals),
# never pasted into the SQL text by the shell.
"${PSQL[@]}" --dbname postgres \
  -v migrator_pw="$TUTOR_MIGRATOR_PASSWORD" \
  -v app_pw="$TUTOR_APP_PASSWORD" \
  -v ai_pw="$TUTOR_AI_PASSWORD" <<'EOSQL'
CREATE ROLE tutor_migrator LOGIN CREATEDB PASSWORD :'migrator_pw';
CREATE ROLE tutor_app      LOGIN          PASSWORD :'app_pw';
CREATE ROLE tutor_ai       LOGIN          PASSWORD :'ai_pw';
EOSQL

echo "[ai-tutor init] enabling pgvector in template1"
"${PSQL[@]}" --dbname template1 <<'EOSQL'
CREATE EXTENSION IF NOT EXISTS vector;
EOSQL

for db in ai_tutor ai_tutor_test; do
  echo "[ai-tutor init] creating database ${db}"
  "${PSQL[@]}" --dbname postgres -v db="$db" <<'EOSQL'
CREATE DATABASE :"db" OWNER tutor_migrator;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO tutor_app, tutor_ai;
EOSQL

  "${PSQL[@]}" --dbname "$db" <<'EOSQL'
-- The migrator owns the schema, so only migrations can create or alter tables.
ALTER SCHEMA public OWNER TO tutor_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tutor_app, tutor_ai;

-- Every table/sequence the migrator creates in the future is automatically usable by the app.
ALTER DEFAULT PRIVILEGES FOR ROLE tutor_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tutor_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tutor_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO tutor_app;
EOSQL
done

echo "[ai-tutor init] done"
