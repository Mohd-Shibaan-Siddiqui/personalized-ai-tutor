// Prerequisite links between topics: "topicId needs prerequisiteTopicId". Links may cross
// subjects but never students. Adding a link runs the cycle check (graph.ts) inside the
// student's structure lock, so two requests can't create a cycle together.
import type { TopicPrerequisite } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { lockStudentStructure } from '../../lib/locks.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { descendantIds } from '../syllabus/tree.js';
import type { SubjectService } from '../subjects/subjects.service.js';
import { cycleIfAdded } from './graph.js';
import type {
  AddPrerequisiteBody,
  PrerequisiteGraphResponse,
  PrerequisiteResponse,
  UpdatePrerequisiteBody,
} from './prerequisites.schemas.js';

export type PrerequisiteService = ReturnType<typeof createPrerequisiteService>;

const linkNotFound = () => new AppError('NOT_FOUND', 'Prerequisite link not found.');

export function toPrerequisiteDto(edge: TopicPrerequisite): PrerequisiteResponse {
  return {
    topicId: edge.topicId,
    prerequisiteTopicId: edge.prerequisiteTopicId,
    strength: edge.strength,
    source: edge.source,
    createdAt: edge.createdAt.toISOString(),
  };
}

export function createPrerequisiteService(deps: {
  prisma: PrismaClient;
  subjects: SubjectService;
}) {
  const { prisma, subjects } = deps;

  async function add(userId: string, topicId: string, input: AddPrerequisiteBody) {
    return prisma.$transaction(async (tx) => {
      await lockStudentStructure(tx, userId);
      const topic = await tx.topic.findFirst({ where: { id: topicId, userId } });
      if (!topic) throw new AppError('NOT_FOUND', 'Topic not found.');
      const prerequisite = await tx.topic.findFirst({
        where: { id: input.prerequisiteTopicId, userId },
      });
      if (!prerequisite) throw new AppError('NOT_FOUND', 'Prerequisite topic not found.');

      // A topic and its own subtopic are already linked by the tree; a prerequisite
      // between them would be confusing (and is what syllabus validation drops too).
      if (topic.id !== prerequisite.id && topic.subjectId === prerequisite.subjectId) {
        const subjectTopics = await tx.topic.findMany({
          where: { userId, subjectId: topic.subjectId },
        });
        if (
          descendantIds(subjectTopics, topic.id).has(prerequisite.id) ||
          descendantIds(subjectTopics, prerequisite.id).has(topic.id)
        ) {
          throw new AppError(
            'BUSINESS_RULE',
            'A topic and its own subtopic are already linked by the tree.',
            {
              details: { rule: 'PREREQUISITE_ANCESTOR' },
            },
          );
        }
      }

      const existing = await tx.topicPrerequisite.findUnique({
        where: {
          topicId_prerequisiteTopicId: { topicId, prerequisiteTopicId: prerequisite.id },
        },
      });
      if (existing) throw new AppError('CONFLICT', 'This prerequisite link already exists.');

      // Every link of the student counts, AI suggestions included: confirming one later
      // must not be able to close a cycle.
      const edges = await tx.topicPrerequisite.findMany({
        where: { userId },
        select: { topicId: true, prerequisiteTopicId: true },
      });
      const cycle = cycleIfAdded(edges, topicId, prerequisite.id);
      if (cycle) {
        const titles = await tx.topic.findMany({
          where: { id: { in: cycle }, userId },
          select: { id: true, title: true },
        });
        const titleOf = new Map(titles.map((t) => [t.id, t.title]));
        const path = cycle.map((id) => ({ id, title: titleOf.get(id) ?? '' }));
        throw new AppError(
          'BUSINESS_RULE',
          `That would make a loop: ${path.map((p) => p.title).join(' → ')}.`,
          { details: { rule: 'PREREQUISITE_CYCLE', path } },
        );
      }

      return tx.topicPrerequisite.create({
        data: {
          userId,
          topicId,
          prerequisiteTopicId: prerequisite.id,
          strength: input.strength ?? 'REQUIRED',
          source: 'USER',
        },
      });
    });
  }

  async function update(
    userId: string,
    topicId: string,
    prerequisiteTopicId: string,
    input: UpdatePrerequisiteBody,
  ) {
    const edge = await prisma.topicPrerequisite.findFirst({
      where: { topicId, prerequisiteTopicId, userId },
    });
    if (!edge) throw linkNotFound();
    return prisma.topicPrerequisite.update({
      where: { topicId_prerequisiteTopicId: { topicId, prerequisiteTopicId } },
      data: {
        strength: input.strength,
        source: input.confirmed && edge.source === 'AI_SUGGESTED' ? 'AI_CONFIRMED' : undefined,
      },
    });
  }

  async function remove(userId: string, topicId: string, prerequisiteTopicId: string) {
    const { count } = await prisma.topicPrerequisite.deleteMany({
      where: { topicId, prerequisiteTopicId, userId },
    });
    if (count === 0) throw linkNotFound();
  }

  /**
   * Nodes and edges for the subject's graph view. Links to or from another subject's
   * topic are included, with that topic as an `external` node.
   */
  async function graph(userId: string, subjectId: string): Promise<PrerequisiteGraphResponse> {
    const subject = await subjects.get(userId, subjectId);
    const topics = await prisma.topic.findMany({
      where: { userId, subjectId },
      select: {
        id: true,
        title: true,
        subjectId: true,
        unitId: true,
        parentTopicId: true,
        depth: true,
      },
      orderBy: [{ depth: 'asc' }, { position: 'asc' }],
    });
    const ids = topics.map((t) => t.id);
    const edges = await prisma.topicPrerequisite.findMany({
      where: { userId, OR: [{ topicId: { in: ids } }, { prerequisiteTopicId: { in: ids } }] },
      orderBy: { createdAt: 'asc' },
    });
    const inSubject = new Set(ids);
    const outsideIds = [
      ...new Set(
        edges.flatMap((e) => [e.topicId, e.prerequisiteTopicId]).filter((id) => !inSubject.has(id)),
      ),
    ];
    const outside = await prisma.topic.findMany({
      where: { userId, id: { in: outsideIds } },
      select: {
        id: true,
        title: true,
        subjectId: true,
        unitId: true,
        parentTopicId: true,
        depth: true,
        subject: { select: { name: true } },
      },
    });
    return {
      subjectId,
      nodes: [
        ...topics.map((t) => ({ ...t, subjectName: subject.name, external: false })),
        ...outside.map(({ subject: other, ...t }) => ({
          ...t,
          subjectName: other.name,
          external: true,
        })),
      ],
      edges: edges.map(toPrerequisiteDto),
    };
  }

  return { add, update, remove, graph };
}
