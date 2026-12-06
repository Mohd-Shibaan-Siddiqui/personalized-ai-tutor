-- CreateEnum
CREATE TYPE "TopicSource" AS ENUM ('EXTRACTED', 'EXTRACTED_EDITED', 'MANUAL');

-- CreateEnum
CREATE TYPE "PrereqStrength" AS ENUM ('REQUIRED', 'HELPFUL');

-- CreateEnum
CREATE TYPE "PrereqSource" AS ENUM ('AI_SUGGESTED', 'AI_CONFIRMED', 'USER');

-- CreateEnum
CREATE TYPE "ExamType" AS ENUM ('END_SEMESTER', 'MID_SEMESTER', 'CLASS_TEST', 'QUIZ', 'PRACTICAL', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('SYLLABUS', 'LECTURE_NOTES', 'TEACHER_MATERIAL', 'TEXTBOOK', 'ASSIGNMENT', 'PYQ_PAPER', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "ExtractionMethod" AS ENUM ('TEXT_LAYER', 'OCR', 'MIXED');

-- CreateEnum
CREATE TYPE "JobType" AS ENUM ('DOCUMENT_INGEST', 'SYLLABUS_EXTRACTION', 'PYQ_EXTRACTION', 'TEACHER_MATERIAL_ANALYSIS', 'ANSWER_EVALUATION', 'MATERIAL_GENERATION');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "semester_number" SMALLINT NOT NULL,
    "academic_year" VARCHAR(9) NOT NULL,
    "starts_on" DATE,
    "ends_on" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subjects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(20),
    "self_rated_familiarity" SMALLINT,
    "color" CHAR(7),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabus_units" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "unit_number" SMALLINT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "source_document_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "syllabus_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "topics" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "unit_id" UUID,
    "parent_topic_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "normalized_title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "learning_objectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "position" INTEGER NOT NULL,
    "depth" SMALLINT NOT NULL,
    "estimated_minutes" SMALLINT,
    "difficulty" SMALLINT,
    "syllabus_weight" DECIMAL(4,3) NOT NULL DEFAULT 1.000,
    "source" "TopicSource" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "topic_prerequisites" (
    "topic_id" UUID NOT NULL,
    "prerequisite_topic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "strength" "PrereqStrength" NOT NULL DEFAULT 'REQUIRED',
    "source" "PrereqSource" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "topic_prerequisites_pkey" PRIMARY KEY ("topic_id","prerequisite_topic_id")
);

-- CreateTable
CREATE TABLE "scheduled_exams" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "exam_type" "ExamType" NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "duration_minutes" SMALLINT,
    "total_marks" DECIMAL(5,2),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "scheduled_exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_exam_units" (
    "scheduled_exam_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,

    CONSTRAINT "scheduled_exam_units_pkey" PRIMARY KEY ("scheduled_exam_id","unit_id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "course_id" UUID,
    "subject_id" UUID,
    "doc_type" "DocumentType" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "original_filename" VARCHAR(255) NOT NULL,
    "storage_key" VARCHAR(300) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "page_count" INTEGER,
    "status" "DocumentStatus" NOT NULL DEFAULT 'QUEUED',
    "extraction_method" "ExtractionMethod",
    "error_message" VARCHAR(500),
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processing_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "job_type" "JobType" NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "document_id" UUID,
    "payload" JSONB NOT NULL,
    "result" JSONB,
    "progress" SMALLINT,
    "error_message" VARCHAR(1000),
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "max_attempts" SMALLINT NOT NULL DEFAULT 3,
    "run_after" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(6),
    "locked_by" VARCHAR(100),
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "finalized_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "processing_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "courses_user_id_idx" ON "courses"("user_id");

-- CreateIndex
CREATE INDEX "subjects_user_id_idx" ON "subjects"("user_id");

-- CreateIndex
CREATE INDEX "syllabus_units_user_id_idx" ON "syllabus_units"("user_id");

-- CreateIndex
CREATE INDEX "syllabus_units_source_document_id_idx" ON "syllabus_units"("source_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "syllabus_units_subject_id_unit_number_key" ON "syllabus_units"("subject_id", "unit_number");

-- CreateIndex
CREATE INDEX "topics_user_id_idx" ON "topics"("user_id");

-- CreateIndex
CREATE INDEX "topics_unit_id_idx" ON "topics"("unit_id");

-- CreateIndex
CREATE INDEX "topics_parent_topic_id_idx" ON "topics"("parent_topic_id");

-- CreateIndex
-- HAND-EDITED: NULLS NOT DISTINCT, so top-level siblings (parent_topic_id NULL) are
-- unique too. Declared in schema.prisma, so Prisma keeps it (prisma-migrations.md § 3).
CREATE UNIQUE INDEX "topics_sibling_title_key" ON "topics"("subject_id", "parent_topic_id", "normalized_title") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "topic_prerequisites_prerequisite_topic_id_idx" ON "topic_prerequisites"("prerequisite_topic_id");

-- CreateIndex
CREATE INDEX "topic_prerequisites_user_id_idx" ON "topic_prerequisites"("user_id");

-- CreateIndex
CREATE INDEX "scheduled_exams_user_id_starts_at_idx" ON "scheduled_exams"("user_id", "starts_at");

-- CreateIndex
CREATE INDEX "scheduled_exams_subject_id_idx" ON "scheduled_exams"("subject_id");

-- CreateIndex
CREATE INDEX "scheduled_exam_units_unit_id_idx" ON "scheduled_exam_units"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_storage_key_key" ON "documents"("storage_key");

-- CreateIndex
CREATE INDEX "documents_user_id_subject_id_idx" ON "documents"("user_id", "subject_id");

-- CreateIndex
CREATE INDEX "documents_course_id_idx" ON "documents"("course_id");

-- CreateIndex
CREATE INDEX "documents_subject_id_idx" ON "documents"("subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_id_user_id_key" ON "documents"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_user_id_sha256_key" ON "documents"("user_id", "sha256");

-- CreateIndex
CREATE INDEX "processing_jobs_user_id_idx" ON "processing_jobs"("user_id");

-- CreateIndex
CREATE INDEX "processing_jobs_document_id_idx" ON "processing_jobs"("document_id");

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_units" ADD CONSTRAINT "syllabus_units_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_units" ADD CONSTRAINT "syllabus_units_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_units" ADD CONSTRAINT "syllabus_units_source_document_id_fkey" FOREIGN KEY ("source_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topics" ADD CONSTRAINT "topics_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topics" ADD CONSTRAINT "topics_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topics" ADD CONSTRAINT "topics_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "syllabus_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topics" ADD CONSTRAINT "topics_parent_topic_id_fkey" FOREIGN KEY ("parent_topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_prerequisites" ADD CONSTRAINT "topic_prerequisites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_prerequisites" ADD CONSTRAINT "topic_prerequisites_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_prerequisites" ADD CONSTRAINT "topic_prerequisites_prerequisite_topic_id_fkey" FOREIGN KEY ("prerequisite_topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_exams" ADD CONSTRAINT "scheduled_exams_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_exams" ADD CONSTRAINT "scheduled_exams_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_exam_units" ADD CONSTRAINT "scheduled_exam_units_scheduled_exam_id_fkey" FOREIGN KEY ("scheduled_exam_id") REFERENCES "scheduled_exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_exam_units" ADD CONSTRAINT "scheduled_exam_units_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "syllabus_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_jobs" ADD CONSTRAINT "processing_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_jobs" ADD CONSTRAINT "processing_jobs_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════════
-- HAND-WRITTEN SQL (not expressible in schema.prisma). Keep this section when editing.
-- ═══════════════════════════════════════════════════════════════════════════════

-- Uniqueness Prisma can't declare (database-schema.md § 5B).
-- At most one active course per student.
CREATE UNIQUE INDEX "courses_one_active_per_user_key" ON "courses" ("user_id") WHERE "is_active";
-- Subject names are unique within a course, ignoring case. Also serves lookups by course_id.
CREATE UNIQUE INDEX "subjects_course_id_lower_name_key" ON "subjects" ("course_id", lower("name"));

-- Job queue (database-schema.md § 5C). The worker polls only PENDING jobs; Node's finalizer
-- (Phase 3) looks only at finished jobs it hasn't applied yet.
CREATE INDEX "processing_jobs_pending_run_after_idx" ON "processing_jobs" ("run_after") WHERE "status" = 'PENDING';
CREATE INDEX "processing_jobs_unfinalized_idx" ON "processing_jobs" ("job_type") WHERE "status" = 'SUCCEEDED' AND "finalized_at" IS NULL;

-- CHECK constraints. Zod validates the same rules in the API; these make the database
-- itself refuse bad data from any code path (including the AI service).
ALTER TABLE "courses"
  ADD CONSTRAINT "courses_name_not_blank_ck" CHECK (length(btrim("name")) > 0),
  ADD CONSTRAINT "courses_semester_number_ck" CHECK ("semester_number" BETWEEN 1 AND 12),
  ADD CONSTRAINT "courses_academic_year_format_ck" CHECK ("academic_year" ~ '^[0-9]{4}-[0-9]{2}$'),
  ADD CONSTRAINT "courses_dates_ck" CHECK ("ends_on" >= "starts_on");

ALTER TABLE "subjects"
  ADD CONSTRAINT "subjects_name_not_blank_ck" CHECK (length(btrim("name")) > 0),
  ADD CONSTRAINT "subjects_familiarity_ck" CHECK ("self_rated_familiarity" BETWEEN 0 AND 4),
  ADD CONSTRAINT "subjects_color_format_ck" CHECK ("color" ~ '^#[0-9A-Fa-f]{6}$');

ALTER TABLE "syllabus_units"
  ADD CONSTRAINT "syllabus_units_unit_number_ck" CHECK ("unit_number" >= 1),
  ADD CONSTRAINT "syllabus_units_title_not_blank_ck" CHECK (length(btrim("title")) > 0);

ALTER TABLE "topics"
  ADD CONSTRAINT "topics_title_not_blank_ck" CHECK (length(btrim("title")) > 0),
  ADD CONSTRAINT "topics_normalized_title_not_blank_ck" CHECK (length("normalized_title") > 0),
  -- Prisma never writes NOT NULL on list columns; a CHECK keeps it out of Prisma's diff.
  ADD CONSTRAINT "topics_learning_objectives_not_null_ck" CHECK ("learning_objectives" IS NOT NULL),
  ADD CONSTRAINT "topics_position_ck" CHECK ("position" >= 0),
  ADD CONSTRAINT "topics_depth_ck" CHECK ("depth" BETWEEN 0 AND 3),
  -- Depth 0 exactly for top-level topics. That depth = parent's depth + 1 is checked in code.
  ADD CONSTRAINT "topics_depth_matches_parent_ck" CHECK (("parent_topic_id" IS NULL) = ("depth" = 0)),
  ADD CONSTRAINT "topics_estimated_minutes_ck" CHECK ("estimated_minutes" > 0),
  ADD CONSTRAINT "topics_difficulty_ck" CHECK ("difficulty" BETWEEN 1 AND 5),
  ADD CONSTRAINT "topics_syllabus_weight_ck" CHECK ("syllabus_weight" > 0);

-- A topic can't be its own prerequisite. Longer cycles are refused in code (a database
-- constraint can't follow a graph).
ALTER TABLE "topic_prerequisites"
  ADD CONSTRAINT "topic_prerequisites_not_self_ck" CHECK ("topic_id" <> "prerequisite_topic_id");

ALTER TABLE "scheduled_exams"
  ADD CONSTRAINT "scheduled_exams_title_not_blank_ck" CHECK (length(btrim("title")) > 0),
  ADD CONSTRAINT "scheduled_exams_duration_ck" CHECK ("duration_minutes" > 0),
  ADD CONSTRAINT "scheduled_exams_total_marks_ck" CHECK ("total_marks" > 0);

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_title_not_blank_ck" CHECK (length(btrim("title")) > 0),
  ADD CONSTRAINT "documents_size_bytes_ck" CHECK ("size_bytes" > 0),
  ADD CONSTRAINT "documents_sha256_format_ck" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "documents_page_count_ck" CHECK ("page_count" >= 1);

ALTER TABLE "processing_jobs"
  ADD CONSTRAINT "processing_jobs_progress_ck" CHECK ("progress" BETWEEN 0 AND 100),
  ADD CONSTRAINT "processing_jobs_attempts_ck" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "processing_jobs_max_attempts_ck" CHECK ("max_attempts" BETWEEN 1 AND 10);

-- tutor_ai: the AI service's role (database-schema.md § 7). It gets ONLY what the job
-- worker needs; every other table (topics, users, profiles, …) stays unreadable to it.
-- Column-level UPDATE grants list exactly the columns the worker writes, so it can't
-- change a job's owner, type or input, or a document's owner, type or file.
-- updated_at is included because Python writes rows with plain SQL (no Prisma @updatedAt).
GRANT SELECT ON "processing_jobs" TO tutor_ai;
GRANT UPDATE ("status", "result", "progress", "error_message", "attempts", "run_after",
              "locked_at", "locked_by", "started_at", "finished_at", "updated_at")
  ON "processing_jobs" TO tutor_ai;
GRANT SELECT ON "documents" TO tutor_ai;
GRANT UPDATE ("status", "page_count", "extraction_method", "error_message", "processed_at", "updated_at")
  ON "documents" TO tutor_ai;
