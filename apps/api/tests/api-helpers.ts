// Helpers for HTTP integration tests of the public API.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { createApp, type AppOptions } from '../src/app.js';
import type { Config } from '../src/config/env.js';
import { REFRESH_COOKIE } from '../src/lib/cookies.js';
import type { PrismaClient } from '../src/lib/prisma.js';
import { silentLogger, stubAiClient } from './helpers.js';

export function buildApp(config: Config, prisma: PrismaClient, options: AppOptions = {}): Express {
  return createApp({ config, logger: silentLogger, prisma, ai: stubAiClient() }, options);
}

/** All Set-Cookie headers of a response. */
export function setCookies(res: Response): string[] {
  const header = res.headers['set-cookie'] as unknown;
  if (Array.isArray(header)) return header as string[];
  return typeof header === 'string' ? [header] : [];
}

/** The raw Set-Cookie line for the refresh cookie, if the response set one. */
export function refreshCookieLine(res: Response): string | undefined {
  return setCookies(res).find((line) => line.startsWith(`${REFRESH_COOKIE}=`));
}

/** The refresh token value the response set (empty string = cookie cleared). */
export function refreshTokenFrom(res: Response): string | undefined {
  const line = refreshCookieLine(res);
  return line?.slice(REFRESH_COOKIE.length + 1).split(';')[0];
}

let counter = 0;
export function uniqueEmail(prefix = 'student'): string {
  counter += 1;
  return `${prefix}${counter}-${Date.now()}@example.com`;
}

export const STRONG_PASSWORD = 'correct-horse-battery';

export async function registerUser(
  app: Express,
  overrides: Partial<{ email: string; password: string; fullName: string }> = {},
) {
  const body = {
    email: overrides.email ?? uniqueEmail(),
    password: overrides.password ?? STRONG_PASSWORD,
    fullName: overrides.fullName ?? 'Asha Rao',
  };
  const res = await request(app).post('/api/v1/auth/register').send(body);
  if (res.status !== 201)
    throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    email: body.email,
    password: body.password,
    userId: res.body.user.id as string,
    accessToken: res.body.accessToken as string,
    refreshToken: refreshTokenFrom(res)!,
    res,
  };
}

/** POST /auth/refresh the way the browser does it (cookie + Origin). */
export function refreshWith(app: Express, token: string | undefined, origin: string | null) {
  const req = request(app).post('/api/v1/auth/refresh');
  if (origin !== null) req.set('Origin', origin);
  if (token !== undefined) req.set('Cookie', `${REFRESH_COOKIE}=${token}`);
  return req;
}

/** Requests sent with a student's access token. */
export function client(app: Express, token: string) {
  const bearer = { type: 'bearer' } as const;
  return {
    get: (path: string) => request(app).get(path).auth(token, bearer),
    post: (path: string, body: object = {}) =>
      request(app).post(path).auth(token, bearer).send(body),
    patch: (path: string, body: object) => request(app).patch(path).auth(token, bearer).send(body),
    delete: (path: string) => request(app).delete(path).auth(token, bearer),
  };
}

/** A registered student with a request client: `const asha = await student(app)`. */
export async function student(app: Express, fullName = 'Asha Rao') {
  const registered = await registerUser(app, { fullName });
  return { ...registered, api: client(app, registered.accessToken) };
}

export const VALID_COURSE = {
  name: 'B.Tech CSE, Semester 5',
  semesterNumber: 5,
  academicYear: '2026-27',
};

/** A student with a course and one subject, plus shortcuts to build its syllabus. */
export async function studentWithSubject(app: Express, name = 'Asha', subjectName = 'DBMS') {
  const s = await student(app, name);
  const course = (await s.api.post('/api/v1/courses', VALID_COURSE)).body as { id: string };
  const subject = (await s.api.post(`/api/v1/courses/${course.id}/subjects`, { name: subjectName }))
    .body as { id: string; name: string };
  const addSubject = async (other: string) =>
    (await s.api.post(`/api/v1/courses/${course.id}/subjects`, { name: other })).body as {
      id: string;
    };
  const unit = async (title: string, body: object = {}, subjectId = subject.id) =>
    (await s.api.post(`/api/v1/subjects/${subjectId}/units`, { title, ...body })).body as {
      id: string;
      unitNumber: number;
    };
  const topic = async (title: string, body: object = {}, subjectId = subject.id) => {
    const res = await s.api.post(`/api/v1/subjects/${subjectId}/topics`, { title, ...body });
    if (res.status !== 201)
      throw new Error(`topic failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as { id: string; title: string; depth: number; unitId: string | null };
  };
  return { ...s, course, subject, addSubject, unit, topic };
}

/** The minimum academic setup onboarding requires: an active course with one subject. */
export async function addCourseWithSubject(app: Express, token: string) {
  const api = client(app, token);
  const course = (await api.post('/api/v1/courses', VALID_COURSE)).body as { id: string };
  await api.post(`/api/v1/courses/${course.id}/subjects`, { name: 'DBMS' });
}
