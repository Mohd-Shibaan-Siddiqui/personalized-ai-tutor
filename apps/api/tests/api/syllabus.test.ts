// Integration tests for the syllabus tree: units, topics, moves and reordering.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { buildApp, studentWithSubject } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

const setup = (name?: string) => studentWithSubject(app, name);
type Node = { id: string; title: string; children: Node[] };
/** The tree as nested titles, easy to compare: ["Normalization", ["1NF", "2NF"]] … */
const titles = (nodes: Node[]): unknown[] =>
  nodes.flatMap((n) => (n.children.length ? [n.title, titles(n.children)] : [n.title]));

describe('units', () => {
  it('numbers new units in turn and refuses a number already used (409)', async () => {
    const { api, unit, subject } = await setup();
    expect((await unit('Introduction')).unitNumber).toBe(1);
    expect((await unit('Relational Model')).unitNumber).toBe(2);
    expect((await unit('Normalization', { unitNumber: 5 })).unitNumber).toBe(5);
    const taken = await api.post(`/api/v1/subjects/${subject.id}/units`, {
      title: 'X',
      unitNumber: 2,
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error.details).toEqual([{ path: 'unitNumber', message: expect.any(String) }]);
  });

  it('PATCH renumbers, but not onto another unit', async () => {
    const { api, unit } = await setup();
    const one = await unit('One');
    await unit('Two');
    expect((await api.patch(`/api/v1/units/${one.id}`, { unitNumber: 2 })).status).toBe(409);
    const res = await api.patch(`/api/v1/units/${one.id}`, { unitNumber: 7, title: 'Seven' });
    expect(res.body).toMatchObject({ unitNumber: 7, title: 'Seven' });
  });

  it('deleting a unit keeps its topics, after the topics already without a unit', async () => {
    const { api, unit, topic, subject } = await setup();
    const u = await unit('Unit I');
    const loose = await topic('Loose topic');
    const er = await topic('ER model', { unitId: u.id });
    await topic('Entities', { parentTopicId: er.id });

    expect((await api.delete(`/api/v1/units/${u.id}`)).status).toBe(204);
    const tree = (await api.get(`/api/v1/subjects/${subject.id}/syllabus`)).body;
    expect(tree.units).toEqual([]);
    expect(titles(tree.topicsWithoutUnit)).toEqual(['Loose topic', 'ER model', ['Entities']]);
    expect(await prisma.topic.count({ where: { unitId: { not: null } } })).toBe(0);
    expect(loose.id).toBeDefined();
  });
});

describe('creating topics', () => {
  it('builds the documented tree shape', async () => {
    const { api, unit, topic, subject } = await setup();
    const u3 = await unit('Relational Database Design', { unitNumber: 3 });
    const norm = await topic('Normalization', {
      unitId: u3.id,
      learningObjectives: ['Explain why normalization is needed'],
      estimatedMinutes: 60,
      difficulty: 3,
    });
    const nf1 = await topic('1NF', { parentTopicId: norm.id });
    expect(nf1).toMatchObject({ depth: 1, unitId: u3.id });

    const tree = (await api.get(`/api/v1/subjects/${subject.id}/syllabus`)).body;
    expect(tree).toEqual({
      subjectId: subject.id,
      units: [
        {
          id: u3.id,
          unitNumber: 3,
          title: 'Relational Database Design',
          description: null,
          topics: [
            {
              id: norm.id,
              title: 'Normalization',
              description: null,
              learningObjectives: ['Explain why normalization is needed'],
              position: 0,
              depth: 0,
              estimatedMinutes: 60,
              difficulty: 3,
              syllabusWeight: 1,
              source: 'MANUAL',
              children: [
                expect.objectContaining({ id: nf1.id, title: '1NF', depth: 1, children: [] }),
              ],
            },
          ],
        },
      ],
      topicsWithoutUnit: [],
    });
  });

  it('refuses a fifth level (422 TOPIC_DEPTH_EXCEEDED)', async () => {
    const { api, topic, subject } = await setup();
    let parent = await topic('Level 0');
    for (const depth of [1, 2, 3])
      parent = await topic(`Level ${depth}`, { parentTopicId: parent.id });
    const res = await api.post(`/api/v1/subjects/${subject.id}/topics`, {
      title: 'Level 4',
      parentTopicId: parent.id,
    });
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual({ rule: 'TOPIC_DEPTH_EXCEEDED', maxDepth: 3 });
  });

  it('refuses duplicate siblings ignoring case and punctuation (422), but not cousins', async () => {
    const { api, topic, unit, subject } = await setup();
    const a = await topic('Normal Forms');
    const b = await topic('Transactions');
    await topic('Examples', { parentTopicId: a.id });
    await topic('Examples', { parentTopicId: b.id });
    const dup = await api.post(`/api/v1/subjects/${subject.id}/topics`, {
      title: 'normal-forms!',
    });
    expect(dup.status).toBe(422);
    expect(dup.body.error.details).toEqual({
      rule: 'DUPLICATE_SIBLING_TITLE',
      existingTopicId: a.id,
    });
    // Top-level titles are unique across the whole subject, also in different units.
    const u = await unit('Unit II');
    const elsewhere = await api.post(`/api/v1/subjects/${subject.id}/topics`, {
      title: 'Transactions',
      unitId: u.id,
    });
    expect(elsewhere.body.error.details.rule).toBe('DUPLICATE_SIBLING_TITLE');
  });

  it("refuses a parent or unit from another subject or another student's", async () => {
    const asha = await setup('Asha');
    const ravi = await setup('Ravi');
    const cn = await asha.addSubject('CN');
    const cnTopic = await asha.topic('TCP', {}, cn.id);
    const cnUnit = await asha.unit('CN Unit', {}, cn.id);
    const raviTopic = await ravi.topic('Ravi topic');
    const post = (body: object) =>
      asha.api.post(`/api/v1/subjects/${asha.subject.id}/topics`, { title: 'X', ...body });

    for (const parentTopicId of [cnTopic.id, raviTopic.id, crypto.randomUUID()]) {
      const res = await post({ parentTopicId });
      expect(res.status).toBe(422);
      expect(res.body.error.details.rule).toBe('PARENT_IN_OTHER_SUBJECT');
    }
    expect((await post({ unitId: cnUnit.id })).body.error.details.rule).toBe('UNIT_NOT_IN_SUBJECT');
  });

  it.each([
    ['a title without letters or digits', { title: '!!!' }, 'title'],
    [
      'unitId on a subtopic',
      { parentTopicId: crypto.randomUUID(), unitId: crypto.randomUUID() },
      'unitId',
    ],
    ['difficulty 6', { difficulty: 6 }, 'difficulty'],
    ['21 learning objectives', { learningObjectives: Array(21).fill('x') }, 'learningObjectives'],
  ])('rejects %s with 400', async (_label, body, path) => {
    const { api, subject } = await setup();
    const res = await api.post(`/api/v1/subjects/${subject.id}/topics`, { title: 'T', ...body });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
  });
});

describe('editing and moving topics', () => {
  it('moves a topic with its subtree: depths shift and the unit follows', async () => {
    const { api, unit, topic, subject } = await setup();
    const u1 = await unit('Unit I');
    const u2 = await unit('Unit II');
    const sql = await topic('SQL', { unitId: u1.id });
    const joins = await topic('Joins', { unitId: u2.id });
    const outer = await topic('Outer joins', { parentTopicId: joins.id });

    const moved = await api.patch(`/api/v1/topics/${joins.id}`, { parentTopicId: sql.id });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ parentTopicId: sql.id, depth: 1, unitId: u1.id });
    expect(await prisma.topic.findUnique({ where: { id: outer.id } })).toMatchObject({
      depth: 2,
      unitId: u1.id,
    });
    const tree = (await api.get(`/api/v1/subjects/${subject.id}/syllabus`)).body;
    expect(titles(tree.units[0].topics)).toEqual(['SQL', ['Joins', ['Outer joins']]]);

    // Back to top level, then to another unit: the subtree follows each time.
    await api.patch(`/api/v1/topics/${joins.id}`, { parentTopicId: null });
    const toU2 = await api.patch(`/api/v1/topics/${joins.id}`, { unitId: u2.id });
    expect(toU2.body).toMatchObject({ parentTopicId: null, depth: 0, unitId: u2.id });
    expect(await prisma.topic.findUnique({ where: { id: outer.id } })).toMatchObject({
      depth: 1,
      unitId: u2.id,
    });
  });

  it('refuses moving a topic under itself or its own subtopic', async () => {
    const { api, topic } = await setup();
    const a = await topic('A');
    const b = await topic('B', { parentTopicId: a.id });
    const c = await topic('C', { parentTopicId: b.id });
    for (const parentTopicId of [a.id, c.id]) {
      const res = await api.patch(`/api/v1/topics/${a.id}`, { parentTopicId });
      expect(res.status).toBe(422);
      expect(res.body.error.details.rule).toBe('PARENT_IS_DESCENDANT');
    }
  });

  it('refuses a move that would push the subtree below level 3', async () => {
    const { api, topic } = await setup();
    const deep = await topic('Deep');
    const d1 = await topic('D1', { parentTopicId: deep.id });
    await topic('D2', { parentTopicId: d1.id });
    const host = await topic('Host');
    const h1 = await topic('H1', { parentTopicId: host.id });
    // Deep (height 2) under H1 (depth 1) would put D2 at depth 4.
    const res = await api.patch(`/api/v1/topics/${deep.id}`, { parentTopicId: h1.id });
    expect(res.body.error.details.rule).toBe('TOPIC_DEPTH_EXCEEDED');
  });

  it("refuses a subtopic's unit that differs from its parent's (400)", async () => {
    const { api, topic, unit } = await setup();
    const u = await unit('Unit I');
    const parent = await topic('Parent');
    const child = await topic('Child', { parentTopicId: parent.id });
    const res = await api.patch(`/api/v1/topics/${child.id}`, { unitId: u.id });
    expect(res.status).toBe(400);
  });

  it('refuses renaming onto a sibling title, and marks edited extracted topics', async () => {
    const { api, topic, subject, userId } = await setup();
    await topic('Indexing');
    const extracted = await prisma.topic.create({
      data: {
        userId,
        subjectId: subject.id,
        title: 'Hashing',
        normalizedTitle: 'hashing',
        position: 5,
        depth: 0,
        source: 'EXTRACTED',
      },
    });
    const clash = await api.patch(`/api/v1/topics/${extracted.id}`, { title: 'INDEXING' });
    expect(clash.body.error.details.rule).toBe('DUPLICATE_SIBLING_TITLE');

    const edited = await api.patch(`/api/v1/topics/${extracted.id}`, { difficulty: 4 });
    expect(edited.body).toMatchObject({ difficulty: 4, source: 'EXTRACTED_EDITED', position: 5 });
  });

  it('DELETE removes the topic with its subtopics', async () => {
    const { api, topic } = await setup();
    const a = await topic('A');
    await topic('B', { parentTopicId: a.id });
    expect((await api.delete(`/api/v1/topics/${a.id}`)).status).toBe(204);
    expect(await prisma.topic.count()).toBe(0);
    expect((await api.delete(`/api/v1/topics/${a.id}`)).status).toBe(404);
  });
});

describe('POST /topics/reorder', () => {
  it('sets positions 0..n-1 in the given order', async () => {
    const { api, topic, subject } = await setup();
    const [a, b, c] = [await topic('A'), await topic('B'), await topic('C')];
    const res = await api.post('/api/v1/topics/reorder', { orderedIds: [c.id, a.id, b.id] });
    expect(res.status).toBe(200);
    expect(
      res.body.items.map((t: { title: string; position: number }) => [t.title, t.position]),
    ).toEqual([
      ['C', 0],
      ['A', 1],
      ['B', 2],
    ]);
    const tree = (await api.get(`/api/v1/subjects/${subject.id}/syllabus`)).body;
    expect(titles(tree.topicsWithoutUnit)).toEqual(['C', 'A', 'B']);
  });

  it('refuses an incomplete or mixed group (422), naming the problem IDs', async () => {
    const { api, topic } = await setup();
    const [a, b] = [await topic('A'), await topic('B')];
    const child = await topic('Child', { parentTopicId: a.id });

    const incomplete = await api.post('/api/v1/topics/reorder', { orderedIds: [b.id] });
    expect(incomplete.status).toBe(422);
    expect(incomplete.body.error.details).toEqual({
      rule: 'NOT_ONE_SIBLING_GROUP',
      unexpected: [],
      missing: [a.id],
    });
    const mixed = await api.post('/api/v1/topics/reorder', { orderedIds: [a.id, b.id, child.id] });
    expect(mixed.body.error.details).toMatchObject({ unexpected: [child.id], missing: [] });
    const twice = await api.post('/api/v1/topics/reorder', { orderedIds: [a.id, a.id] });
    expect(twice.status).toBe(400);
  });
});

describe("another student's syllabus", () => {
  it('is not found anywhere, and stays unchanged', async () => {
    const asha = await setup('Asha');
    const ravi = await setup('Ravi');
    const u = await asha.unit('Unit I');
    const t = await asha.topic('ER model');

    expect((await ravi.api.get(`/api/v1/subjects/${asha.subject.id}/syllabus`)).status).toBe(404);
    expect(
      (await ravi.api.post(`/api/v1/subjects/${asha.subject.id}/units`, { title: 'X' })).status,
    ).toBe(404);
    expect(
      (await ravi.api.post(`/api/v1/subjects/${asha.subject.id}/topics`, { title: 'X' })).status,
    ).toBe(404);
    expect((await ravi.api.patch(`/api/v1/units/${u.id}`, { title: 'X' })).status).toBe(404);
    expect((await ravi.api.delete(`/api/v1/units/${u.id}`)).status).toBe(404);
    expect((await ravi.api.patch(`/api/v1/topics/${t.id}`, { title: 'X' })).status).toBe(404);
    expect((await ravi.api.delete(`/api/v1/topics/${t.id}`)).status).toBe(404);
    expect((await ravi.api.post('/api/v1/topics/reorder', { orderedIds: [t.id] })).status).toBe(
      404,
    );

    const tree = (await asha.api.get(`/api/v1/subjects/${asha.subject.id}/syllabus`)).body;
    expect(tree.units[0].title).toBe('Unit I');
    expect(tree.topicsWithoutUnit[0].title).toBe('ER model');
  });
});
