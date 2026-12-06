// Integration tests for the prerequisite graph: links, the cycle check, the graph view.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { buildApp, studentWithSubject } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

async function setup(name?: string) {
  const s = await studentWithSubject(app, name);
  /** "a needs b" */
  const link = (a: { id: string }, b: { id: string }, body: object = {}) =>
    s.api.post(`/api/v1/topics/${a.id}/prerequisites`, { prerequisiteTopicId: b.id, ...body });
  return { ...s, link };
}

describe('POST /topics/{id}/prerequisites', () => {
  it('adds a link with the documented shape; a repeat is a 409', async () => {
    const { topic, link } = await setup();
    const joins = await topic('Joins');
    const algebra = await topic('Relational algebra');
    const res = await link(joins, algebra, { strength: 'HELPFUL' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      topicId: joins.id,
      prerequisiteTopicId: algebra.id,
      strength: 'HELPFUL',
      source: 'USER',
      createdAt: expect.stringMatching(/Z$/),
    });
    expect((await link(joins, algebra)).status).toBe(409);
  });

  it('refuses a two-topic cycle, showing the loop with titles', async () => {
    const { topic, link } = await setup();
    const a = await topic('Joins');
    const b = await topic('Relational algebra');
    await link(a, b);
    const res = await link(b, a);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe(
      'That would make a loop: Relational algebra → Joins → Relational algebra.',
    );
    expect(res.body.error.details).toEqual({
      rule: 'PREREQUISITE_CYCLE',
      path: [
        { id: b.id, title: 'Relational algebra' },
        { id: a.id, title: 'Joins' },
        { id: b.id, title: 'Relational algebra' },
      ],
    });
  });

  it('refuses a long cycle and a self-link, but allows a diamond', async () => {
    const { topic, link } = await setup();
    const [a, b, c, d] = [await topic('A'), await topic('B'), await topic('C'), await topic('D')];
    await link(a, b);
    await link(b, c);
    await link(c, d);
    const long = await link(d, a);
    expect(long.body.error.details.path.map((p: { title: string }) => p.title)).toEqual([
      'D',
      'A',
      'B',
      'C',
      'D',
    ]);
    expect((await link(a, a)).body.error.details.rule).toBe('PREREQUISITE_CYCLE');
    // a needs b and c needs... a → d directly is a shortcut, not a loop.
    expect((await link(a, d)).status).toBe(201);
  });

  it('counts AI suggestions in the cycle check', async () => {
    const { topic, link, userId } = await setup();
    const a = await topic('A');
    const b = await topic('B');
    await prisma.topicPrerequisite.create({
      data: { userId, topicId: b.id, prerequisiteTopicId: a.id, source: 'AI_SUGGESTED' },
    });
    expect((await link(a, b)).body.error.details.rule).toBe('PREREQUISITE_CYCLE');
  });

  it('refuses a link between a topic and its own subtopic (422)', async () => {
    const { topic, link } = await setup();
    const parent = await topic('Normalization');
    const child = await topic('3NF', { parentTopicId: parent.id });
    for (const [x, y] of [
      [child, parent],
      [parent, child],
    ] as const) {
      const res = await link(x, y);
      expect(res.status).toBe(422);
      expect(res.body.error.details.rule).toBe('PREREQUISITE_ANCESTOR');
    }
  });

  it('allows links across subjects, and finds cycles across them', async () => {
    const { topic, link, addSubject } = await setup();
    const maths = await addSubject('Discrete Maths');
    const sets = await topic('Set theory', {}, maths.id);
    const algebra = await topic('Relational algebra');
    expect((await link(algebra, sets)).status).toBe(201);
    expect((await link(sets, algebra)).body.error.details.rule).toBe('PREREQUISITE_CYCLE');
  });

  it("refuses another student's topic on either side (404)", async () => {
    const asha = await setup('Asha');
    const ravi = await setup('Ravi');
    const mine = await asha.topic('Mine');
    const theirs = await ravi.topic('Theirs');
    expect((await asha.link(mine, theirs)).status).toBe(404);
    expect((await asha.link(theirs, mine)).status).toBe(404);
    expect(await prisma.topicPrerequisite.count()).toBe(0);
  });

  it('never lets two simultaneous opposite links both succeed (structure lock)', async () => {
    const { topic, link } = await setup();
    for (let round = 0; round < 10; round++) {
      const a = await topic(`A${round}`);
      const b = await topic(`B${round}`);
      const results = await Promise.all([link(a, b), link(b, a)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    }
    expect(await prisma.topicPrerequisite.count()).toBe(10);
  });
});

describe('PATCH and DELETE /topics/{id}/prerequisites/{prerequisiteTopicId}', () => {
  it('confirms an AI suggestion and changes strength; a USER link stays USER', async () => {
    const { api, topic, link, userId } = await setup();
    const a = await topic('A');
    const b = await topic('B');
    const c = await topic('C');
    await prisma.topicPrerequisite.create({
      data: { userId, topicId: a.id, prerequisiteTopicId: b.id, source: 'AI_SUGGESTED' },
    });
    const confirmed = await api.patch(`/api/v1/topics/${a.id}/prerequisites/${b.id}`, {
      confirmed: true,
      strength: 'HELPFUL',
    });
    expect(confirmed.body).toMatchObject({ source: 'AI_CONFIRMED', strength: 'HELPFUL' });

    await link(a, c);
    const user = await api.patch(`/api/v1/topics/${a.id}/prerequisites/${c.id}`, {
      confirmed: true,
    });
    expect(user.body.source).toBe('USER');
    expect((await api.patch(`/api/v1/topics/${a.id}/prerequisites/${c.id}`, {})).status).toBe(400);
  });

  it('deletes a link once; another student gets 404', async () => {
    const asha = await setup('Asha');
    const ravi = await setup('Ravi');
    const a = await asha.topic('A');
    const b = await asha.topic('B');
    await asha.link(a, b);
    const path = `/api/v1/topics/${a.id}/prerequisites/${b.id}`;
    expect((await ravi.api.patch(path, { strength: 'HELPFUL' })).status).toBe(404);
    expect((await ravi.api.delete(path)).status).toBe(404);
    expect((await asha.api.delete(path)).status).toBe(204);
    expect((await asha.api.delete(path)).status).toBe(404);
  });
});

describe('GET /subjects/{id}/prerequisite-graph', () => {
  it("lists the subject's topics, its links, and linked topics of other subjects", async () => {
    const { api, topic, link, subject, addSubject } = await setup();
    const maths = await addSubject('Discrete Maths');
    const sets = await topic('Set theory', {}, maths.id);
    const algebra = await topic('Relational algebra');
    const joins = await topic('Joins', { parentTopicId: algebra.id });
    const unrelated = await topic('Graphs', {}, maths.id);
    await link(algebra, sets);
    await link(joins, sets);

    const res = await api.get(`/api/v1/subjects/${subject.id}/prerequisite-graph`);
    expect(res.status).toBe(200);
    expect(res.body.subjectId).toBe(subject.id);
    expect(res.body.nodes).toEqual([
      expect.objectContaining({ id: algebra.id, depth: 0, external: false, subjectName: 'DBMS' }),
      expect.objectContaining({ id: joins.id, parentTopicId: algebra.id, external: false }),
      expect.objectContaining({ id: sets.id, external: true, subjectName: 'Discrete Maths' }),
    ]);
    expect(res.body.nodes.map((n: { id: string }) => n.id)).not.toContain(unrelated.id);
    expect(res.body.edges).toHaveLength(2);
  });

  it("is not found for another student's subject", async () => {
    const asha = await setup('Asha');
    const ravi = await setup('Ravi');
    expect(
      (await ravi.api.get(`/api/v1/subjects/${asha.subject.id}/prerequisite-graph`)).status,
    ).toBe(404);
  });
});
