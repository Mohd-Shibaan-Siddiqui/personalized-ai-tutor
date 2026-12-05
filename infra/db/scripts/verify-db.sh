#!/usr/bin/env bash
# Verifies the database setup (npm run db:verify). Runs inside the db container.
#  1. Each role can log in over TCP with its password (the same way the apps will connect).
#  2. Privileges are correct in both databases (verify-roles.sql).
set -euo pipefail

check_login() {
  local role="$1" password="$2" db="$3"
  local who
  who=$(PGPASSWORD="$password" psql -h 127.0.0.1 -U "$role" -d "$db" --no-psqlrc -tAc 'SELECT current_user')
  if [[ "$who" != "$role" ]]; then
    echo "FAIL: login as $role to $db returned '$who'" >&2
    exit 1
  fi
  echo "OK: $role can log in to $db"
}

echo "== password logins over TCP"
for db in ai_tutor ai_tutor_test; do
  check_login tutor_migrator "$TUTOR_MIGRATOR_PASSWORD" "$db"
  check_login tutor_app "$TUTOR_APP_PASSWORD" "$db"
  check_login tutor_ai "$TUTOR_AI_PASSWORD" "$db"
done

for db in ai_tutor ai_tutor_test; do
  echo
  echo "== privileges in $db"
  psql -U "${POSTGRES_USER:-postgres}" -d "$db" --no-psqlrc -q -f /scripts/verify-roles.sql
done

echo
echo "All database checks passed."
