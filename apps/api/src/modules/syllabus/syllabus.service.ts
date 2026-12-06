// Units and the topic tree of a subject. Every query filters by the current user.
// Structural changes run inside one transaction holding the student's structure lock
// (lib/locks.ts), so the rules checked in code can't be broken by two requests at once.
import type { Prisma, Topic } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { lockStudentStructure } from '../../lib/locks.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { SubjectService } from '../subjects/subjects.service.js';
import {
  MAX_TOPIC_DEPTH,
  type CreateTopicBody,
  type CreateUnitBody,
  type ReorderTopicsBody,
  type UpdateTopicBody,
  type UpdateUnitBody,
} from './syllabus.schemas.js';
import { normalizeTitle } from './titles.js';
import { buildSyllabus, bySiblingOrder, descendantIds, subtreeHeight } from './tree.js';

export type SyllabusService = ReturnType<typeof createSyllabusService>;

type Tx = Prisma.TransactionClient;

const unitNotFound = () => new AppError('NOT_FOUND', 'Unit not found.');
const topicNotFound = () => new AppError('NOT_FOUND', 'Topic not found.');

const rule = (rule: string, message: string, details: Record<string, unknown> = {}) =>
  new AppError('BUSINESS_RULE', message, { details: { rule, ...details } });

const unitNumberTaken = () =>
  new AppError('CONFLICT', 'This subject already has a unit with that number.', {
    details: [{ path: 'unitNumber', message: 'Unit number already used' }],
  });

/**
 * Siblings share a parent; top-level topics are grouped by unit for ordering. (Title
 * uniqueness is wider for top-level topics: the whole subject, like the database index.)
 */
function sameSiblingGroup(
  a: Pick<Topic, 'parentTopicId' | 'unitId'>,
  b: Pick<Topic, 'parentTopicId' | 'unitId'>,
) {
  return a.parentTopicId === b.parentTopicId && (a.parentTopicId !== null || a.unitId === b.unitId);
}

/** The next free position at the end of a sibling group. */
function nextPosition(all: Topic[], group: Pick<Topic, 'parentTopicId' | 'unitId'>): number {
  const positions = all.filter((t) => sameSiblingGroup(t, group)).map((t) => t.position);
  return positions.length === 0 ? 0 : Math.max(...positions) + 1;
}

export function createSyllabusService(deps: { prisma: PrismaClient; subjects: SubjectService }) {
  const { prisma, subjects } = deps;

  async function getTree(userId: string, subjectId: string) {
    await subjects.get(userId, subjectId);
    const [units, topics] = await Promise.all([
      prisma.syllabusUnit.findMany({ where: { userId, subjectId } }),
      prisma.topic.findMany({ where: { userId, subjectId } }),
    ]);
    return buildSyllabus(subjectId, units, topics);
  }

  async function checkUnitInSubject(tx: Tx, userId: string, subjectId: string, unitId: string) {
    const unit = await tx.syllabusUnit.findFirst({ where: { id: unitId, subjectId, userId } });
    if (!unit) {
      throw rule('UNIT_NOT_IN_SUBJECT', 'That unit is not in this subject.', { unitIds: [unitId] });
    }
  }

  // ── Units ──────────────────────────────────────────────────────────────────

  async function createUnit(userId: string, subjectId: string, input: CreateUnitBody) {
    await subjects.get(userId, subjectId);
    return prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      let unitNumber = input.unitNumber;
      if (unitNumber === undefined) {
        const { _max } = await tx.syllabusUnit.aggregate({
          where: { subjectId },
          _max: { unitNumber: true },
        });
        unitNumber = (_max.unitNumber ?? 0) + 1;
      } else if (await tx.syllabusUnit.findFirst({ where: { subjectId, unitNumber } })) {
        throw unitNumberTaken();
      }
      return tx.syllabusUnit.create({
        data: {
          userId,
          subjectId,
          unitNumber,
          title: input.title,
          description: input.description ?? null,
        },
      });
    });
  }

  async function updateUnit(userId: string, id: string, input: UpdateUnitBody) {
    return prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      const unit = await tx.syllabusUnit.findFirst({ where: { id, userId } });
      if (!unit) throw unitNotFound();
      if (
        input.unitNumber !== undefined &&
        input.unitNumber !== unit.unitNumber &&
        (await tx.syllabusUnit.findFirst({
          where: { subjectId: unit.subjectId, unitNumber: input.unitNumber },
        }))
      ) {
        throw unitNumberTaken();
      }
      return tx.syllabusUnit.update({
        where: { id },
        data: { unitNumber: input.unitNumber, title: input.title, description: input.description },
      });
    });
  }

  /**
   * The unit's topics are kept (api-documentation § 7.3): they move to "without unit",
   * placed after the topics already there, in their current order. The database then
   * clears unit_id on the whole subtree (ON DELETE SET NULL).
   */
  async function deleteUnit(userId: string, id: string) {
    await prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      const unit = await tx.syllabusUnit.findFirst({ where: { id, userId } });
      if (!unit) throw unitNotFound();
      const all = await tx.topic.findMany({ where: { subjectId: unit.subjectId } });
      let position = nextPosition(all, { parentTopicId: null, unitId: null });
      const moving = all
        .filter((t) => t.parentTopicId === null && t.unitId === id)
        .sort(bySiblingOrder);
      for (const topic of moving) {
        await tx.topic.update({ where: { id: topic.id }, data: { position: position++ } });
      }
      await tx.syllabusUnit.delete({ where: { id } });
    });
  }

  // ── Topics ─────────────────────────────────────────────────────────────────

  function checkSiblingTitle(
    all: Topic[],
    parentTopicId: string | null,
    normalized: string,
    exceptId?: string,
  ) {
    const clash = all.find(
      (t) =>
        t.id !== exceptId && t.parentTopicId === parentTopicId && t.normalizedTitle === normalized,
    );
    if (clash) {
      throw rule(
        'DUPLICATE_SIBLING_TITLE',
        parentTopicId === null
          ? `This subject already has a top-level topic "${clash.title}".`
          : `This topic already has a subtopic "${clash.title}".`,
        { existingTopicId: clash.id },
      );
    }
  }

  const depthExceeded = () =>
    rule('TOPIC_DEPTH_EXCEEDED', `Topics can be nested at most ${MAX_TOPIC_DEPTH} levels deep.`, {
      maxDepth: MAX_TOPIC_DEPTH,
    });

  /** The parent, which must be a topic of the same subject (and so of this student). */
  function findParent(all: Topic[], parentTopicId: string) {
    const parent = all.find((t) => t.id === parentTopicId);
    if (!parent) {
      throw rule('PARENT_IN_OTHER_SUBJECT', 'The parent topic must be in the same subject.');
    }
    return parent;
  }

  async function createTopic(userId: string, subjectId: string, input: CreateTopicBody) {
    await subjects.get(userId, subjectId);
    return prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      const all = await tx.topic.findMany({ where: { userId, subjectId } });
      const parentTopicId = input.parentTopicId ?? null;
      let depth = 0;
      let unitId = input.unitId ?? null;
      if (parentTopicId) {
        const parent = findParent(all, parentTopicId);
        depth = parent.depth + 1;
        unitId = parent.unitId;
        if (depth > MAX_TOPIC_DEPTH) throw depthExceeded();
      } else if (unitId) {
        await checkUnitInSubject(tx, userId, subjectId, unitId);
      }
      const normalizedTitle = normalizeTitle(input.title);
      checkSiblingTitle(all, parentTopicId, normalizedTitle);

      return tx.topic.create({
        data: {
          userId,
          subjectId,
          unitId,
          parentTopicId,
          title: input.title,
          normalizedTitle,
          description: input.description ?? null,
          learningObjectives: input.learningObjectives ?? [],
          position: nextPosition(all, { parentTopicId, unitId }),
          depth,
          estimatedMinutes: input.estimatedMinutes ?? null,
          difficulty: input.difficulty ?? null,
          syllabusWeight: input.syllabusWeight ?? 1,
          source: 'MANUAL',
        },
      });
    });
  }

  /**
   * Edits a topic and, if parentTopicId/unitId say so, moves it with its whole subtree:
   * every subtopic follows to the new unit and shifts depth by the same amount. Moving
   * under its own subtopic, or deeper than 3 levels in total, is refused.
   */
  async function updateTopic(userId: string, id: string, input: UpdateTopicBody) {
    return prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      const topic = await tx.topic.findFirst({ where: { id, userId } });
      if (!topic) throw topicNotFound();
      const all = await tx.topic.findMany({ where: { userId, subjectId: topic.subjectId } });

      const parentTopicId =
        input.parentTopicId !== undefined ? input.parentTopicId : topic.parentTopicId;
      let depth = 0;
      let unitId: string | null;
      if (parentTopicId) {
        if (parentTopicId === id || descendantIds(all, id).has(parentTopicId)) {
          throw rule(
            'PARENT_IS_DESCENDANT',
            "A topic can't be moved under itself or its own subtopic.",
          );
        }
        const parent = findParent(all, parentTopicId);
        if (input.unitId !== undefined && input.unitId !== parent.unitId) {
          throw new AppError('VALIDATION_FAILED', 'Request body is invalid.', {
            details: [{ path: 'unitId', message: "A subtopic is always in its parent's unit" }],
          });
        }
        depth = parent.depth + 1;
        unitId = parent.unitId;
      } else {
        unitId = input.unitId !== undefined ? input.unitId : topic.unitId;
        if (unitId && unitId !== topic.unitId) {
          await checkUnitInSubject(tx, userId, topic.subjectId, unitId);
        }
      }
      if (depth + subtreeHeight(all, id) > MAX_TOPIC_DEPTH) throw depthExceeded();

      const normalizedTitle = input.title ? normalizeTitle(input.title) : topic.normalizedTitle;
      checkSiblingTitle(all, parentTopicId, normalizedTitle, id);

      const groupChanged = !sameSiblingGroup(topic, { parentTopicId, unitId });
      const below = [...descendantIds(all, id)];
      if (below.length > 0 && (depth !== topic.depth || unitId !== topic.unitId)) {
        await tx.topic.updateMany({
          where: { id: { in: below } },
          data: { depth: { increment: depth - topic.depth }, unitId },
        });
      }
      return tx.topic.update({
        where: { id },
        data: {
          parentTopicId,
          unitId,
          depth,
          position: groupChanged ? nextPosition(all, { parentTopicId, unitId }) : undefined,
          title: input.title,
          normalizedTitle,
          description: input.description,
          learningObjectives: input.learningObjectives,
          estimatedMinutes: input.estimatedMinutes,
          difficulty: input.difficulty,
          syllabusWeight: input.syllabusWeight,
          // Provenance: once the student changes an extracted topic, a later syllabus
          // MERGE must not overwrite it (phase-2-plan § 6).
          source: topic.source === 'EXTRACTED' ? 'EXTRACTED_EDITED' : undefined,
        },
      });
    });
  }

  /** Deletes the topic with its subtopics and their prerequisite links (cascade). */
  async function deleteTopic(userId: string, id: string) {
    const { count } = await prisma.topic.deleteMany({ where: { id, userId } });
    if (count === 0) throw topicNotFound();
  }

  /**
   * Sets positions 0, 1, 2, … in the order given. The IDs must be exactly one complete
   * sibling group, so a stale list from another browser tab can't scramble the order.
   */
  async function reorderTopics(userId: string, input: ReorderTopicsBody) {
    return prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      const first = await tx.topic.findFirst({ where: { id: input.orderedIds[0], userId } });
      if (!first) throw topicNotFound();
      const group = await tx.topic.findMany({
        where: {
          userId,
          subjectId: first.subjectId,
          parentTopicId: first.parentTopicId,
          ...(first.parentTopicId === null && { unitId: first.unitId }),
        },
      });
      const groupIds = new Set(group.map((t) => t.id));
      const listed = new Set(input.orderedIds);
      const unexpected = input.orderedIds.filter((tid) => !groupIds.has(tid));
      const missing = group.filter((t) => !listed.has(t.id)).map((t) => t.id);
      if (unexpected.length > 0 || missing.length > 0) {
        throw rule(
          'NOT_ONE_SIBLING_GROUP',
          'Send every topic of one sibling group, in the new order.',
          {
            unexpected,
            missing,
          },
        );
      }
      const reordered = [];
      for (const [position, topicId] of input.orderedIds.entries()) {
        reordered.push(await tx.topic.update({ where: { id: topicId }, data: { position } }));
      }
      return reordered;
    });
  }

  return {
    getTree,
    createUnit,
    updateUnit,
    deleteUnit,
    createTopic,
    updateTopic,
    deleteTopic,
    reorderTopics,
  };
}
