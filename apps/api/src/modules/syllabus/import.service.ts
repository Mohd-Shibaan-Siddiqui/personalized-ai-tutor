// Syllabus import (phase-2-plan § 6): start an extraction job, read its draft, and save
// the reviewed tree with REPLACE or MERGE.
//
// MERGE, the part that protects the student's data:
//   - Units match by unit number. A matched unit keeps its ID and title; new numbers are
//     added. No unit is deleted.
//   - Topics match by normalized title under the same parent (top-level topics: anywhere
//     in the subject, like the unique index). A matched topic keeps its ID, so mastery,
//     chunks and questions attached later stay attached, and stays where it is. Its
//     fields are refreshed from the tree only while it is still EXTRACTED: topics the
//     student created (MANUAL) or changed (EXTRACTED_EDITED) are never overwritten.
//   - Unmatched tree topics are added after the existing ones of their group.
//   - Existing topics the tree doesn't contain are kept and listed in the answer
//     (`notInNewSyllabus`) for the student to decide.
// REPLACE is MERGE into an empty subject, and is refused otherwise: nothing a student
// built can be deleted by an import.
//
// Everything runs in one transaction holding the student's structure lock (lib/locks.ts),
// which also sets the job's finalized_at: the same draft can't be saved twice.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Prisma, ProcessingJob } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { lockStudentStructure } from '../../lib/locks.js';
import type { Logger } from '../../lib/logger.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { cycleIfAdded, type Edge } from '../prerequisites/graph.js';
import type { SubjectService } from '../subjects/subjects.service.js';
import {
  syllabusDraft,
  type ConfirmSyllabusBody,
  type ConfirmSyllabusResponse,
  type ConfirmTopic,
  type DraftTopic,
  type ExtractSyllabusBody,
  type SyllabusDraft,
  type SyllabusDraftResponse,
} from './import.schemas.js';
import { checkTree, flattenTopics } from './importTree.js';
import type { SyllabusService } from './syllabus.service.js';
import { normalizeTitle } from './titles.js';
import { bySiblingOrder } from './tree.js';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

const JOB_TYPE = 'SYLLABUS_EXTRACTION';
/** Topic titles sent to the worker, so live mode can reuse the student's names. */
const MAX_EXISTING_TITLES = 2000;

/** The job payload Node writes (Python's SyllabusExtractionPayload). */
const jobPayload = z.object({ documentId: z.uuid(), subjectId: z.uuid() });

const jobNotFound = () => new AppError('NOT_FOUND', 'Extraction job not found.');

const rule = (name: string, message: string, details: Record<string, unknown> = {}) =>
  new AppError('BUSINESS_RULE', message, { details: { rule: name, ...details } });

const NOT_READY: Record<string, string> = {
  PENDING: 'The syllabus is still waiting to be read.',
  RUNNING: 'The syllabus is still being read.',
  FAILED: 'Reading the syllabus failed, so there is no draft.',
  CANCELLED: 'The extraction was cancelled, so there is no draft.',
};

function sameList(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** The values a reviewed topic will be stored with (omitted = empty / default). */
function contentOf(node: ConfirmTopic) {
  return {
    title: node.title,
    description: node.description ?? null,
    learningObjectives: node.learningObjectives ?? [],
    estimatedMinutes: node.estimatedMinutes ?? null,
    difficulty: node.difficulty ?? null,
    syllabusWeight: node.syllabusWeight ?? 1,
  };
}

/** Did the student change anything the extraction produced? */
function changedFromDraft(node: ConfirmTopic, draft: DraftTopic): boolean {
  const content = contentOf(node);
  return (
    content.title !== draft.title ||
    content.description !== null ||
    !sameList(content.learningObjectives, draft.learningObjectives) ||
    content.estimatedMinutes !== draft.estimatedMinutes ||
    content.difficulty !== draft.difficulty ||
    content.syllabusWeight !== draft.syllabusWeight
  );
}

export type SyllabusImportService = ReturnType<typeof createSyllabusImportService>;

export function createSyllabusImportService(deps: {
  prisma: PrismaClient;
  subjects: SubjectService;
  syllabus: SyllabusService;
  logger?: Logger;
  now?: () => Date;
}) {
  const { prisma, subjects, syllabus, logger, now = () => new Date() } = deps;

  // ── Extract ────────────────────────────────────────────────────────────────

  /**
   * Queues a SYLLABUS_EXTRACTION job for an uploaded syllabus of this subject. If one is
   * already waiting or running for that document, that job is returned instead (a
   * double click doesn't read the file twice).
   */
  async function extract(userId: string, subjectId: string, input: ExtractSyllabusBody) {
    await subjects.get(userId, subjectId);
    const document = await prisma.document.findFirst({
      where: { id: input.documentId, userId },
    });
    if (!document) throw new AppError('NOT_FOUND', 'Document not found.');
    if (document.docType !== 'SYLLABUS') {
      throw rule('NOT_A_SYLLABUS', 'Only a syllabus document can be turned into topics.');
    }
    if (document.subjectId !== subjectId) {
      throw rule('DOCUMENT_IN_OTHER_SUBJECT', 'This syllabus was uploaded for another subject.');
    }
    return prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      const running = await tx.processingJob.findFirst({
        where: {
          userId,
          documentId: document.id,
          jobType: JOB_TYPE,
          status: { in: ['PENDING', 'RUNNING'] },
        },
      });
      if (running) return running;
      const existing = await tx.topic.findMany({
        where: { userId, subjectId },
        select: { title: true },
        orderBy: [{ depth: 'asc' }, { position: 'asc' }],
        take: MAX_EXISTING_TITLES,
      });
      return tx.processingJob.create({
        data: {
          userId,
          jobType: JOB_TYPE,
          documentId: document.id,
          // Everything the worker needs: it can't read business tables (AD-4).
          payload: { documentId: document.id, subjectId, existingTopics: existing },
        },
      });
    });
  }

  // ── Draft ──────────────────────────────────────────────────────────────────

  /** The student's extraction job for this subject; any other job is "not found". */
  async function findJob(db: Db, userId: string, subjectId: string, jobId: string) {
    const job = await db.processingJob.findFirst({
      where: { id: jobId, userId, jobType: JOB_TYPE },
    });
    const payload = jobPayload.safeParse(job?.payload);
    if (!job || !payload.success || payload.data.subjectId !== subjectId) throw jobNotFound();
    return job;
  }

  /** The job's draft, if it can still be reviewed; validated, never trusted. */
  function readyDraft(job: ProcessingJob): SyllabusDraft {
    if (job.status !== 'SUCCEEDED') {
      throw new AppError('INVALID_STATE', NOT_READY[job.status] ?? 'There is no draft.', {
        details: { status: job.status },
      });
    }
    if (job.finalizedAt) {
      throw new AppError('INVALID_STATE', 'This draft has already been saved.', {
        details: { status: job.status, finalizedAt: job.finalizedAt.toISOString() },
      });
    }
    const parsed = syllabusDraft.safeParse(job.result);
    let problem: unknown = parsed.error?.issues.slice(0, 5);
    if (parsed.success) {
      try {
        // The same structural rules a confirmed tree must meet.
        checkTree(parsed.data);
        return parsed.data;
      } catch (error) {
        problem = error instanceof AppError ? error.details : String(error);
      }
    }
    logger?.error({ jobId: job.id, problem }, 'syllabus draft failed validation');
    throw new AppError(
      'JOB_RESULT_INVALID',
      'The extracted draft could not be used. Try the extraction again, or build the tree by hand.',
    );
  }

  async function draft(
    userId: string,
    subjectId: string,
    jobId: string,
  ): Promise<SyllabusDraftResponse> {
    await subjects.get(userId, subjectId);
    const job = await findJob(prisma, userId, subjectId, jobId);
    return { jobId: job.id, subjectId, documentId: job.documentId, ...readyDraft(job) };
  }

  // ── Confirm ────────────────────────────────────────────────────────────────

  async function confirm(
    userId: string,
    subjectId: string,
    input: ConfirmSyllabusBody,
  ): Promise<ConfirmSyllabusResponse> {
    const checked = checkTree(input.tree); // before any query: cheap, and needs no lock
    await subjects.get(userId, subjectId);

    const outcome = await prisma.$transaction(
      async (tx) => {
        await lockStudentStructure(tx, userId);
        const job = await findJob(tx, userId, subjectId, input.jobId);
        const stored = readyDraft(job);
        const draftTopics = new Map(
          flattenTopics(stored).map((t) => [t.node.id, t.node as unknown as DraftTopic]),
        );

        const [units, topics] = await Promise.all([
          tx.syllabusUnit.findMany({ where: { userId, subjectId } }),
          tx.topic.findMany({ where: { userId, subjectId } }),
        ]);
        if (input.mode === 'REPLACE' && (units.length > 0 || topics.length > 0)) {
          throw rule(
            'SYLLABUS_NOT_EMPTY',
            'This subject already has units or topics. Use MERGE, which keeps them.',
            { units: units.length, topics: topics.length },
          );
        }

        // ── Match and plan ──
        const realId = new Map<string, string>(); // temporary ID → database ID
        const titleOf = new Map<string, string>(topics.map((t) => [t.id, t.title]));
        const unitByNumber = new Map(units.map((u) => [u.unitNumber, u]));
        const key = (parentId: string | null, normalized: string) =>
          `${parentId ?? ''}|${normalized}`;
        const existing = new Map(topics.map((t) => [key(t.parentTopicId, t.normalizedTitle), t]));
        const group = (parentId: string | null, unitId: string | null) =>
          parentId ?? `unit:${unitId ?? ''}`;
        const nextPosition = new Map<string, number>();
        for (const t of topics) {
          const g = group(t.parentTopicId, t.unitId);
          nextPosition.set(g, Math.max(nextPosition.get(g) ?? 0, t.position + 1));
        }

        const newUnits: Prisma.SyllabusUnitCreateManyInput[] = [];
        const newTopics: Prisma.TopicCreateManyInput[] = [];
        const refreshed: { id: string; data: Prisma.TopicUpdateInput }[] = [];
        const matched = new Set<string>();

        type Parent = { id: string; depth: number; isNew: boolean } | null;
        const place = (nodes: ConfirmTopic[], parent: Parent, unitId: string | null) => {
          for (const node of nodes) {
            const normalized = normalizeTitle(node.title);
            const fromDraft = draftTopics.get(node.id);
            const edited = !fromDraft || changedFromDraft(node, fromDraft);
            const parentId = parent?.id ?? null;
            // Children of a topic added just now can't match anything.
            const match = parent?.isNew ? undefined : existing.get(key(parentId, normalized));
            if (match) {
              matched.add(match.id);
              realId.set(node.id, match.id);
              if (match.source === 'EXTRACTED') {
                refreshed.push({
                  id: match.id,
                  data: { ...contentOf(node), source: edited ? 'EXTRACTED_EDITED' : 'EXTRACTED' },
                });
              }
              place(
                node.children,
                { id: match.id, depth: match.depth, isNew: false },
                match.unitId,
              );
              continue;
            }
            const id = randomUUID();
            const g = group(parentId, unitId);
            const position = nextPosition.get(g) ?? 0;
            nextPosition.set(g, position + 1);
            const depth = parent ? parent.depth + 1 : 0;
            newTopics.push({
              id,
              userId,
              subjectId,
              unitId,
              parentTopicId: parentId,
              normalizedTitle: normalized,
              position,
              depth,
              ...contentOf(node),
              source: !fromDraft ? 'MANUAL' : edited ? 'EXTRACTED_EDITED' : 'EXTRACTED',
            });
            realId.set(node.id, id);
            titleOf.set(id, node.title);
            place(node.children, { id, depth, isNew: true }, unitId);
          }
        };

        for (const unit of input.tree.units) {
          let unitId = unitByNumber.get(unit.unitNumber)?.id;
          if (!unitId) {
            unitId = randomUUID();
            newUnits.push({
              id: unitId,
              userId,
              subjectId,
              unitNumber: unit.unitNumber,
              title: unit.title,
              sourceDocumentId: job.documentId,
            });
          }
          realId.set(unit.id, unitId);
          place(unit.topics, null, unitId);
        }
        place(input.tree.topicsWithoutUnit, null, null);

        // ── Prerequisites: every link of the student counts for the cycle check ──
        const edges: Edge[] = await tx.topicPrerequisite.findMany({
          where: { userId },
          select: { topicId: true, prerequisiteTopicId: true },
        });
        const linked = new Set(edges.map((e) => `${e.topicId}>${e.prerequisiteTopicId}`));
        const newLinks: Prisma.TopicPrerequisiteCreateManyInput[] = [];
        for (const s of checked.suggestions) {
          const topicId = realId.get(s.toTempId)!;
          const prerequisiteTopicId = realId.get(s.fromTempId)!;
          if (linked.has(`${topicId}>${prerequisiteTopicId}`)) continue; // keep the existing link
          const cycle = cycleIfAdded(edges, topicId, prerequisiteTopicId);
          if (cycle) throw await cycleError(tx, userId, cycle, titleOf, realId);
          edges.push({ topicId, prerequisiteTopicId });
          linked.add(`${topicId}>${prerequisiteTopicId}`);
          newLinks.push({
            userId,
            topicId,
            prerequisiteTopicId,
            strength: s.strength,
            source: 'AI_SUGGESTED',
          });
        }

        // ── Write ──
        await tx.syllabusUnit.createMany({ data: newUnits });
        // Tree order: every parent is inserted before its subtopics.
        await tx.topic.createMany({ data: newTopics });
        for (const { id, data } of refreshed) await tx.topic.update({ where: { id }, data });
        await tx.topicPrerequisite.createMany({ data: newLinks });
        const { count } = await tx.processingJob.updateMany({
          where: { id: job.id, finalizedAt: null },
          data: { finalizedAt: now() },
        });
        if (count === 0) throw new AppError('INVALID_STATE', 'This draft has already been saved.');

        const notInNewSyllabus = topics
          .filter(
            (t) => !matched.has(t.id) && (t.parentTopicId === null || matched.has(t.parentTopicId)),
          )
          .sort((a, b) => a.depth - b.depth || bySiblingOrder(a, b))
          .map((t) => ({ id: t.id, title: t.title }));
        return {
          notInNewSyllabus,
          summary: {
            unitsAdded: newUnits.length,
            topicsAdded: newTopics.length,
            topicsMatched: matched.size,
            prerequisitesAdded: newLinks.length,
          },
        };
      },
      // A 500-topic syllabus is a few thousand rows' worth of work.
      { timeout: 30_000 },
    );
    return { syllabus: await syllabus.getTree(userId, subjectId), ...outcome };
  }

  /** PREREQUISITE_CYCLE, with the loop spelled out ("A → B → A"). */
  async function cycleError(
    tx: Tx,
    userId: string,
    cycle: string[],
    titleOf: Map<string, string>,
    realId: Map<string, string>,
  ) {
    const unknown = cycle.filter((id) => !titleOf.has(id));
    if (unknown.length > 0) {
      // A topic of another subject (links may cross subjects).
      const others = await tx.topic.findMany({
        where: { id: { in: unknown }, userId },
        select: { id: true, title: true },
      });
      for (const t of others) titleOf.set(t.id, t.title);
    }
    const tempOf = new Map([...realId].map(([temp, real]) => [real, temp]));
    const path = cycle.map((id) => ({ id: tempOf.get(id) ?? id, title: titleOf.get(id) ?? '' }));
    return rule(
      'PREREQUISITE_CYCLE',
      `These prerequisites would make a loop: ${path.map((p) => p.title).join(' → ')}. ` +
        'Remove one of the suggestions.',
      { path },
    );
  }

  return { extract, draft, confirm };
}
