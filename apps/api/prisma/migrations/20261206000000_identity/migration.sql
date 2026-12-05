-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('STUDENT', 'ADMIN');

-- CreateEnum
CREATE TYPE "ExplanationLevel" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(254) NOT NULL,
    "password_hash" VARCHAR(100) NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'STUDENT',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "family_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_profiles" (
    "user_id" UUID NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "institution" VARCHAR(200),
    "degree_program" VARCHAR(120),
    "timezone" VARCHAR(50) NOT NULL DEFAULT 'Asia/Kolkata',
    "explanation_language" VARCHAR(10) NOT NULL DEFAULT 'en',
    "default_explanation_level" "ExplanationLevel" NOT NULL DEFAULT 'BEGINNER',
    "preferred_session_minutes" SMALLINT NOT NULL DEFAULT 45,
    "break_minutes" SMALLINT NOT NULL DEFAULT 10,
    "max_daily_study_minutes" SMALLINT NOT NULL DEFAULT 240,
    "onboarding_completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "student_profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════════
-- HAND-WRITTEN SQL (not expressible in schema.prisma). Keep this section when editing.
-- ═══════════════════════════════════════════════════════════════════════════════

-- CHECK constraints (docs/database-schema.md § 5A). Zod validates the same rules in
-- the API; these make the database itself refuse bad data from any code path.
ALTER TABLE "users"
  ADD CONSTRAINT "users_email_lowercase_ck" CHECK ("email" = lower("email"));

ALTER TABLE "student_profiles"
  ADD CONSTRAINT "student_profiles_full_name_not_blank_ck" CHECK (length(btrim("full_name")) > 0),
  ADD CONSTRAINT "student_profiles_session_minutes_ck" CHECK ("preferred_session_minutes" BETWEEN 15 AND 180),
  ADD CONSTRAINT "student_profiles_break_minutes_ck" CHECK ("break_minutes" BETWEEN 0 AND 60),
  ADD CONSTRAINT "student_profiles_max_daily_minutes_ck" CHECK ("max_daily_study_minutes" BETWEEN 30 AND 720);

-- Role privileges (docs/database-schema.md § 7). infra/db/init sets these up when the
-- container is created; they are repeated here because `prisma migrate reset` drops and
-- recreates the schema, which would silently remove them. Runs as tutor_migrator.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tutor_app, tutor_ai;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tutor_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO tutor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tutor_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tutor_app;

-- Prisma's own bookkeeping table is for migrations only: the app role must not touch it.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public._prisma_migrations FROM tutor_app;
  END IF;
END $$;
