// Mock syllabus import (api-documentation § 7.3): extract → job → draft → confirm.
// The job advances each time it is polled and finishes after three polls. Its draft is
// the contract fixture written by the Python service's tests (a real DBMS extraction),
// whatever file was uploaded. A file whose name contains "scan" fails like a scanned
// PDF, to try the failure screen. Confirm follows the real REPLACE/MERGE rules in a
// simplified form (no cycle check against existing links).
import type {
  ConfirmSyllabusRequest,
  ConfirmSyllabusResponse,
  ConfirmTopic,
  DraftTopic,
  SyllabusDraft,
} from '@ai-tutor/contracts';
import { http, HttpResponse } from 'msw';
import fixture from '../../../../../packages/contracts/fixtures/syllabus-draft.json';
import { normalizeTitle } from '../../lib/titles';
import { db, type MockJob, type MockTopic, type MockUser } from '../db';
import { errorResponse, requireUser } from '../http';
import { publicJob } from './documents';
import { buildTree } from './syllabus';

type StoredDraft = Omit<SyllabusDraft, 'jobId' | 'subjectId' | 'documentId'>;
const DRAFT = fixture as StoredDraft;

const notFound = (what: string) => errorResponse(404, 'NOT_FOUND', `${what} not found.`);
const rule = (code: string, message: string, details: Record<string, unknown> = {}) =>
  errorResponse(422, 'BUSINESS_RULE', message, { rule: code, ...details });

/** One poll's worth of progress for a mock extraction job. */
export function advanceMockJob(job: MockJob): void {
  if (job.type !== 'SYLLABUS_EXTRACTION' || !['PENDING', 'RUNNING'].includes(job.status)) return;
  db.update(() => {
    if (job.status === 'PENDING') {
      job.status = 'RUNNING';
      job.progress = 30;
    } else if ((job.progress ?? 0) < 60) {
      job.progress = 60;
    } else if (job.failMessage) {
      job.status = 'FAILED';
      job.errorMessage = job.failMessage;
      job.finishedAt = new Date().toISOString();
    } else {
      job.status = 'SUCCEEDED';
      job.progress = 100;
      job.finishedAt = new Date().toISOString();
    }
  });
}

/** The student's extraction job for this subject, or a response to return. */
function findJob(user: MockUser, subjectId: unknown, jobId: unknown): MockJob | Response {
  const job = db.state.jobs.find(
    (j) =>
      j.id === jobId &&
      j.userId === user.id &&
      j.type === 'SYLLABUS_EXTRACTION' &&
      j.subjectId === subjectId,
  );
  if (!job) return notFound('Extraction job');
  if (job.status !== 'SUCCEEDED') {
    return errorResponse(409, 'INVALID_STATE', 'There is no draft for this job.', {
      status: job.status,
    });
  }
  if (job.finalizedAt) {
    return errorResponse(409, 'INVALID_STATE', 'This draft has already been saved.', {
      status: job.status,
      finalizedAt: job.finalizedAt,
    });
  }
  return job;
}

function draftTopicsById(): Map<string, DraftTopic> {
  const map = new Map<string, DraftTopic>();
  const walk = (nodes: DraftTopic[]) => {
    for (const n of nodes) {
      map.set(n.id, n);
      walk(n.children as DraftTopic[]);
    }
  };
  for (const u of DRAFT.units) walk(u.topics);
  walk(DRAFT.topicsWithoutUnit);
  return map;
}

const ownSubject = (user: MockUser, id: unknown) =>
  db.state.subjects.find((s) => s.id === id && s.userId === user.id);

export const syllabusImportHandlers = [
  http.post('/api/v1/subjects/:id/syllabus/extract', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!ownSubject(user, params.id)) return notFound('Subject');
    const { documentId } = (await request.json()) as { documentId: string };
    const doc = db.state.documents.find((d) => d.id === documentId && d.userId === user.id);
    if (!doc) return notFound('Document');
    if (doc.docType !== 'SYLLABUS') {
      return rule('NOT_A_SYLLABUS', 'Only a syllabus document can be turned into topics.');
    }
    if (doc.subjectId !== params.id) {
      return rule('DOCUMENT_IN_OTHER_SUBJECT', 'This syllabus was uploaded for another subject.');
    }
    let job = db.state.jobs.find(
      (j) => j.documentId === doc.id && (j.status === 'PENDING' || j.status === 'RUNNING'),
    );
    if (!job) {
      const id = crypto.randomUUID();
      const created: MockJob = {
        id,
        userId: user.id,
        documentId: doc.id,
        subjectId: doc.subjectId,
        finalizedAt: null,
        failMessage: /scan/i.test(doc.originalFilename)
          ? 'This PDF looks scanned (it has no text layer). Reading scanned syllabi arrives ' +
            'later; until then, add the topics by hand.'
          : null,
        type: 'SYLLABUS_EXTRACTION',
        status: 'PENDING',
        progress: 0,
        errorMessage: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
        links: { resource: `/api/v1/subjects/${doc.subjectId}/syllabus/draft?jobId=${id}` },
      };
      db.update((s) => {
        s.jobs.push(created);
      });
      job = created;
    }
    return HttpResponse.json(publicJob(job), {
      status: 202,
      headers: { Location: `/api/v1/jobs/${job.id}` },
    });
  }),

  http.get('/api/v1/subjects/:id/syllabus/draft', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!ownSubject(user, params.id)) return notFound('Subject');
    const job = findJob(user, params.id, new URL(request.url).searchParams.get('jobId'));
    if (job instanceof Response) return job;
    const body: SyllabusDraft = {
      jobId: job.id,
      subjectId: params.id as string,
      documentId: job.documentId,
      ...structuredClone(DRAFT),
    };
    return HttpResponse.json(body);
  }),

  http.post('/api/v1/subjects/:id/syllabus/confirm', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const subjectId = params.id as string;
    if (!ownSubject(user, subjectId)) return notFound('Subject');
    const body = (await request.json()) as ConfirmSyllabusRequest;
    const job = findJob(user, subjectId, body.jobId);
    if (job instanceof Response) return job;

    const units = db.state.units.filter((u) => u.subjectId === subjectId);
    const topics = db.state.topics.filter((t) => t.subjectId === subjectId);
    if (body.mode === 'REPLACE' && (units.length > 0 || topics.length > 0)) {
      return rule(
        'SYLLABUS_NOT_EMPTY',
        'This subject already has units or topics. Use MERGE, which keeps them.',
        { units: units.length, topics: topics.length },
      );
    }

    const fromDraft = draftTopicsById();
    const realId = new Map<string, string>();
    const matched = new Set<string>();
    const summary = { unitsAdded: 0, topicsAdded: 0, topicsMatched: 0, prerequisitesAdded: 0 };
    const newTopics: MockTopic[] = [];
    const all = () => [...topics, ...newTopics];

    const place = (
      nodes: ConfirmTopic[],
      parentId: string | null,
      unitId: string | null,
      depth: number,
    ) => {
      for (const node of nodes) {
        const normalized = normalizeTitle(node.title);
        const match = topics.find(
          (t) => t.parentTopicId === parentId && t.normalizedTitle === normalized,
        );
        if (match) {
          matched.add(match.id);
          realId.set(node.id, match.id);
          summary.topicsMatched++;
          place(node.children as ConfirmTopic[], match.id, match.unitId, depth + 1);
          continue;
        }
        const id = crypto.randomUUID();
        const group = all().filter(
          (t) => t.parentTopicId === parentId && (parentId !== null || t.unitId === unitId),
        );
        const draft = fromDraft.get(node.id);
        newTopics.push({
          id,
          userId: user.id,
          subjectId,
          unitId,
          parentTopicId: parentId,
          title: node.title,
          normalizedTitle: normalized,
          description: node.description ?? null,
          learningObjectives: node.learningObjectives ?? [],
          position: Math.max(-1, ...group.map((t) => t.position)) + 1,
          depth,
          estimatedMinutes: node.estimatedMinutes ?? null,
          difficulty: node.difficulty ?? null,
          syllabusWeight: node.syllabusWeight ?? 1,
          source: !draft ? 'MANUAL' : draft.title === node.title ? 'EXTRACTED' : 'EXTRACTED_EDITED',
        });
        realId.set(node.id, id);
        summary.topicsAdded++;
        place(node.children as ConfirmTopic[], id, unitId, depth + 1);
      }
    };

    db.update((s) => {
      for (const unit of body.tree.units) {
        let real = units.find((u) => u.unitNumber === unit.unitNumber);
        if (!real) {
          real = {
            id: crypto.randomUUID(),
            userId: user.id,
            subjectId,
            unitNumber: unit.unitNumber,
            title: unit.title,
            description: null,
          };
          s.units.push(real);
          summary.unitsAdded++;
        }
        place(unit.topics, null, real.id, 0);
      }
      place(body.tree.topicsWithoutUnit, null, null, 0);
      s.topics.push(...newTopics);
      for (const p of body.tree.suggestedPrerequisites) {
        const topicId = realId.get(p.toTempId);
        const prerequisiteTopicId = realId.get(p.fromTempId);
        if (!topicId || !prerequisiteTopicId) continue;
        if (
          s.prerequisites.some(
            (e) => e.topicId === topicId && e.prerequisiteTopicId === prerequisiteTopicId,
          )
        ) {
          continue;
        }
        s.prerequisites.push({
          userId: user.id,
          topicId,
          prerequisiteTopicId,
          strength: p.strength,
          source: 'AI_SUGGESTED',
          createdAt: new Date().toISOString(),
        });
        summary.prerequisitesAdded++;
      }
      job.finalizedAt = new Date().toISOString();
    });

    const response: ConfirmSyllabusResponse = {
      syllabus: buildTree(subjectId),
      notInNewSyllabus: topics
        .filter(
          (t) => !matched.has(t.id) && (t.parentTopicId === null || matched.has(t.parentTopicId)),
        )
        .map((t) => ({ id: t.id, title: t.title })),
      summary,
    };
    return HttpResponse.json(response);
  }),
];
