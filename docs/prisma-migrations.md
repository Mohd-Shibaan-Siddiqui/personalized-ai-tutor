# Prisma migrations with hand-written SQL

**Status:** Tested 2026-12-06 in the Phase 1 step 3 spike (Prisma 7.10.1, PostgreSQL 16, pgvector 0.8.7). The spike code is on branch `spike/prisma-raw-sql`, kept as a record and not merged.
**Read this before writing any migration.** It answers the risk raised in `database-schema.md` § 9: *will Prisma drop SQL objects it can't represent?*

---

## 1. The short version

1. **Every schema change goes through `--create-only`.** Generate the migration, **read the SQL**, add hand-written parts at the end, then apply it.
2. **Declare in `schema.prisma` everything Prisma can express**, even objects whose SQL you then hand-edit (table § 3). Anything left undeclared that Prisma *can* see will be **dropped by the next migration**.
3. **Never edit a migration that has already been applied** anywhere. Prisma stores a checksum and refuses to continue until the database is reset. Fix mistakes with a **new** migration.
4. **Never run `prisma migrate reset`.** To rebuild your local database, use `npm run db:reset` and then `npm run db:migrate` (§ 6).
5. **Run `npm run db:drift`** after migrating. It must say `No difference detected.` CI will enforce this.

---

## 2. The workflow

```powershell
# 1. Edit apps/api/prisma/schema.prisma
# 2. Generate the migration WITHOUT applying it
npm run db:migrate:create -w @ai-tutor/api -- --name add_courses
# 3. Open apps/api/prisma/migrations/<timestamp>_add_courses/migration.sql
#    - Read every line. Look for DROP statements you didn't intend.
#    - Make the hand edits from section 3, and add the hand-written section at the end.
# 4. Apply it (dev database; also replays all migrations in a temporary shadow DB)
npm run db:migrate
# 5. Prisma must now agree with the database
npm run db:drift          # -> "No difference detected."
npm test                  # applies the migration to the test database too
```

⚠️ **`migrate dev` can silently wait for input.** If Prisma finds a difference that no migration covers, plain `npm run db:migrate` asks for a migration name and **waits without printing a prompt you might notice**. That pending migration would *drop* the objects Prisma doesn't know. If the command seems to hang, press Ctrl+C and run `npm run db:drift` to see what Prisma wants to change.

⚠️ **PowerShell 5.1 and file encodings:** `Set-Content -Encoding utf8` writes a byte-order mark, and Prisma then rejects the file ("This line is invalid"). Edit Prisma files in VS Code, or write them with `[IO.File]::WriteAllText(...)`.

---

## 3. What survives, and how to write each object

Tested by creating each object in a migration, then generating a later migration for an unrelated change.

| Object | Example (future table) | Prisma's view | How to write it |
|---|---|---|---|
| `CHECK` constraint | ranges, non-blank names | **Ignored** ✅ | Hand-written section only |
| Partial unique/index | one active course per user | **Ignored** ✅ | Hand-written section only |
| Expression unique/index | `subjects (course_id, lower(name))` | **Ignored** ✅ | Hand-written section only |
| `GRANT`, including column-level | `tutor_ai` grants | **Ignored** ✅ | Hand-written section only |
| `UNIQUE NULLS NOT DISTINCT` | `topics (subject_id, parent_id, name)` | Seen as a plain unique; **dropped if undeclared** ❌ | Declare `@@unique([...], map: "<name>")`, then **edit the generated SQL** to add `NULLS NOT DISTINCT` |
| GIN index | `document_chunks.content_tsv` | **Dropped if undeclared** ❌ | Declare `@@index([contentTsv], map: "<name>", type: Gin)` (works on an `Unsupported` field) |
| Generated column | `content_tsv tsvector GENERATED ALWAYS AS (…) STORED` | Seen as a default; **`DROP DEFAULT` if undeclared** ❌ | Declare `@default(dbgenerated("to_tsvector('english'::regconfig, content)"))` **with exactly the expression PostgreSQL stores**, then **edit the generated SQL**: replace `DEFAULT …` with `GENERATED ALWAYS AS (…) STORED` |
| `vector(384)` column | `document_chunks.embedding` | Fully supported as `Unsupported("vector(384)")` ✅ | Declare it; Prisma writes the column correctly |
| HNSW vector index | only above ~100k chunks | **Cannot be declared** (`Unknown index type: Hnsw`) and **dropped if present** ❌ | Not used in the MVP (exact search, database-schema § 8.2). If ever needed: decide then (§ 7) |

**How to find "exactly the expression PostgreSQL stores":** create the object, then run `npm run db:drift`. If Prisma still reports a difference, copy the expression it shows into `dbgenerated(...)`. PostgreSQL normalizes expressions, for example adding `::regconfig`.

---

## 4. pgvector in Node and Python

- **pgvector is not a "trusted" extension:** only a superuser can `CREATE EXTENSION vector`. Our migrator is deliberately not a superuser, so migrations **must not** contain `CREATE EXTENSION`. The extension comes from `template1` (enabled by `infra/db/init/01-roles.sh`), so every new database, including Prisma's shadow database, already has it.
- **The Prisma client cannot read or write `Unsupported` columns.** Reads work, because the column is simply left out of results. Because `embedding` is required, **the client has no `documentChunk.create()` at all**, and TypeScript reports `TS2339`. That matches the architecture: **Python inserts chunks** (as `tutor_ai`). Node only reads or deletes them.
- **Vectors are sent as ordinary query parameters** in pgvector's text format, cast in SQL. This is safe from SQL injection:
  ```ts
  const vec = `[${values.join(',')}]`;               // '[0.12,-0.03,...]'
  await prisma.$queryRaw`
    SELECT id, content, embedding <=> ${vec}::vector AS distance
    FROM document_chunks
    WHERE user_id = ${userId}::uuid                  -- always filter by owner
    ORDER BY embedding <=> ${vec}::vector LIMIT 20`;
  ```
  Python does the same with psycopg parameters.
- **Verified at runtime:**
  - the user filter returns only that user's chunks;
  - the generated `tsvector` column is filled automatically, and `websearch_to_tsquery` matches against it;
  - `tutor_ai` can update `documents.status` but **not** `documents.title` (column-level grant);
  - `tutor_ai` cannot read ungranted tables, and cannot `UPDATE` chunks.

---

## 5. Applied migrations are immutable

Prisma records a checksum of every applied `migration.sql`. Changing a single character, comments included, makes `migrate dev` stop with *"The migration … was modified after it was applied"* and demand a reset. So:
- Review the SQL **before** `npm run db:migrate` (it applies immediately).
- Once a migration is on `main`, everyone has applied it. Corrections go in a **new** migration.

---

## 6. Resetting a database

| Command | Use? | What it does |
|---|---|---|
| `npm run db:reset` | ✅ local development only | Deletes the Docker volume and recreates the container. The init script runs again **as superuser**: roles, databases, pgvector in `template1`. Then run `npm run db:migrate` and `npm run db:seed`. **Deletes all local data.** |
| `prisma migrate reset` | ❌ never | **Not tested** (the team decided not to run it in the spike). It is expected to drop and recreate the `public` schema. That would remove the pgvector extension (which the migrator can't reinstall) and the grants. Prisma 7 also refuses to run it from an AI agent without explicit user consent |

Migration `20261206000000_identity` repeats the schema grants defensively ("so `prisma migrate reset` can't lose them"). That stays harmless whether or not reset actually behaves that way.

---

## 7. Open item

- **HNSW index** (only needed above ~100k chunks, which is unlikely in this project): Prisma can't declare it and would drop it. If it's ever needed, choose between (a) creating it from an idempotent SQL script run after `prisma migrate deploy` and deleting the `DROP INDEX` line from each new migration, or (b) a Prisma version that supports it. Decide when the need is real.
