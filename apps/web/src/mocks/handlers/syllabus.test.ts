// The mock syllabus/prerequisite API follows the real API's rules that the UI shows.
import { describe, expect, it } from 'vitest';
import { api, unwrap } from '../../lib/apiClient';
import { setAccessToken } from '../../lib/authSession';
import { ApiError } from '../../lib/errors';
import { db, DEMO_STUDENT } from '../db';

async function demoSubject() {
  const session = await unwrap(api.POST('/api/v1/auth/login', { body: DEMO_STUDENT }));
  setAccessToken(session.accessToken);
  const id = db.state.subjects[0]!.id;
  const topic = (title: string, extra: { parentTopicId?: string; unitId?: string } = {}) =>
    unwrap(
      api.POST('/api/v1/subjects/{id}/topics', {
        params: { path: { id } },
        body: { title, ...extra },
      }),
    );
  const link = (topicId: string, prerequisiteTopicId: string) =>
    unwrap(
      api.POST('/api/v1/topics/{id}/prerequisites', {
        params: { path: { id: topicId } },
        body: { prerequisiteTopicId },
      }),
    );
  return { id, topic, link };
}

async function failure(call: Promise<unknown>): Promise<ApiError> {
  const error = await call.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe('mock syllabus API', () => {
  it('builds the tree with units, subtopics and unit-less topics', async () => {
    const { id, topic } = await demoSubject();
    const unit = await unwrap(
      api.POST('/api/v1/subjects/{id}/units', {
        params: { path: { id } },
        body: { title: 'Unit I' },
      }),
    );
    const norm = await topic('Normalization', { unitId: unit.id });
    await topic('3NF', { parentTopicId: norm.id });
    await topic('Loose');
    const tree = await unwrap(
      api.GET('/api/v1/subjects/{id}/syllabus', { params: { path: { id } } }),
    );
    expect(tree.units[0]!.topics[0]!.children[0]).toMatchObject({ title: '3NF', depth: 1 });
    expect(tree.topicsWithoutUnit.map((t) => t.title)).toEqual(['Loose']);
  });

  it('refuses duplicates, a fifth level and prerequisite cycles with the same rule codes', async () => {
    const { topic, link } = await demoSubject();
    let parent = await topic('L0');
    for (const level of [1, 2, 3]) parent = await topic(`L${level}`, { parentTopicId: parent.id });
    expect((await failure(topic('L4', { parentTopicId: parent.id }))).details).toMatchObject({
      rule: 'TOPIC_DEPTH_EXCEEDED',
    });
    expect((await failure(topic('l0!'))).details).toMatchObject({
      rule: 'DUPLICATE_SIBLING_TITLE',
    });

    const a = await topic('Joins');
    const b = await topic('Algebra');
    await link(a.id, b.id);
    const cycle = await failure(link(b.id, a.id));
    expect(cycle.status).toBe(422);
    expect(cycle.details).toEqual({
      rule: 'PREREQUISITE_CYCLE',
      path: [
        { id: b.id, title: 'Algebra' },
        { id: a.id, title: 'Joins' },
        { id: b.id, title: 'Algebra' },
      ],
    });
  });

  it('moves a subtree and reports the graph with its links', async () => {
    const { id, topic, link } = await demoSubject();
    const sql = await topic('SQL');
    const joins = await topic('Joins');
    const outer = await topic('Outer', { parentTopicId: joins.id });
    await unwrap(
      api.PATCH('/api/v1/topics/{id}', {
        params: { path: { id: joins.id } },
        body: { parentTopicId: sql.id },
      }),
    );
    expect(db.state.topics.find((t) => t.id === outer.id)?.depth).toBe(2);

    const sets = await topic('Sets');
    await link(sql.id, sets.id);
    const graph = await unwrap(
      api.GET('/api/v1/subjects/{id}/prerequisite-graph', { params: { path: { id } } }),
    );
    expect(graph.nodes.map((n) => n.title)).toEqual(['SQL', 'Sets', 'Joins', 'Outer']);
    expect(graph.edges).toHaveLength(1);
  });
});
