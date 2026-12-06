// Integration tests for migration 20261206000000_identity, run as tutor_app against the
// test database: the constraints and permissions must hold even if application code
// has a bug, so they are tested directly at the database level.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { verifyPassword } from '../../src/lib/password.js';
import { DEMO_COURSE, DEMO_STUDENT, seedDemoCourse, seedDemoStudent } from '../../prisma/seed.js';
import { resetDatabase, testConfig } from '../helpers.js';

const prisma = createPrisma(testConfig().databaseUrl);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

let counter = 0;
function createUser(email = `student${++counter}@example.com`) {
  return prisma.user.create({ data: { email, passwordHash: 'not-a-real-hash' } });
}

function createProfile(userId: string, data: Record<string, unknown> = {}) {
  return prisma.studentProfile.create({ data: { userId, fullName: 'Asha Rao', ...data } });
}

describe('users', () => {
  it('applies the documented defaults', async () => {
    const user = await createUser();
    expect(user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(user.role).toBe('STUDENT');
    expect(user.isActive).toBe(true);
    expect(user.lastLoginAt).toBeNull();
  });

  it('rejects an email that is not lowercase (CHECK constraint)', async () => {
    await expect(createUser('Asha@Example.com')).rejects.toThrow(/users_email_lowercase_ck/);
  });

  it('rejects a duplicate email', async () => {
    await createUser('same@example.com');
    await expect(createUser('same@example.com')).rejects.toMatchObject({ code: 'P2002' });
  });
});

describe('student_profiles', () => {
  it('applies the documented defaults', async () => {
    const user = await createUser();
    const profile = await createProfile(user.id);
    expect(profile).toMatchObject({
      timezone: 'Asia/Kolkata',
      explanationLanguage: 'en',
      defaultExplanationLevel: 'BEGINNER',
      preferredSessionMinutes: 45,
      breakMinutes: 10,
      maxDailyStudyMinutes: 240,
      degreeProgram: null,
      onboardingCompletedAt: null,
    });
  });

  it.each([
    ['preferredSessionMinutes', 15, 180, 'student_profiles_session_minutes_ck'],
    ['breakMinutes', 0, 60, 'student_profiles_break_minutes_ck'],
    ['maxDailyStudyMinutes', 30, 720, 'student_profiles_max_daily_minutes_ck'],
  ] as const)('%s accepts %i–%i and rejects values outside', async (field, min, max, check) => {
    const user = await createUser();
    await createProfile(user.id, { [field]: min });
    await prisma.studentProfile.update({ where: { userId: user.id }, data: { [field]: max } });

    for (const bad of [min - 1, max + 1]) {
      await expect(
        prisma.studentProfile.update({ where: { userId: user.id }, data: { [field]: bad } }),
      ).rejects.toThrow(new RegExp(check));
    }
  });

  it('rejects a blank full name', async () => {
    const user = await createUser();
    await expect(createProfile(user.id, { fullName: '   ' })).rejects.toThrow(
      /student_profiles_full_name_not_blank_ck/,
    );
  });

  it('allows only one profile per user (shared primary key)', async () => {
    const user = await createUser();
    await createProfile(user.id);
    await expect(createProfile(user.id)).rejects.toMatchObject({ code: 'P2002' });
  });
});

describe('refresh_tokens', () => {
  it('rejects a duplicate token hash', async () => {
    const user = await createUser();
    const token = {
      userId: user.id,
      tokenHash: 'a'.repeat(64),
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    await prisma.refreshToken.create({ data: token });
    await expect(prisma.refreshToken.create({ data: token })).rejects.toMatchObject({
      code: 'P2002',
    });
  });
});

describe('deleting a user', () => {
  it('also deletes their profile and refresh tokens (cascade)', async () => {
    const user = await createUser();
    await createProfile(user.id);
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: 'b'.repeat(64),
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await prisma.user.delete({ where: { id: user.id } });

    expect(await prisma.studentProfile.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe('tutor_app permissions', () => {
  it('cannot change the schema', async () => {
    await expect(prisma.$executeRawUnsafe('CREATE TABLE hacked (id int)')).rejects.toThrow(
      /permission denied/,
    );
    await expect(prisma.$executeRawUnsafe('ALTER TABLE users DROP COLUMN email')).rejects.toThrow(
      /must be owner/,
    );
  });

  it('cannot read or edit the migration history', async () => {
    await expect(prisma.$queryRaw`SELECT * FROM _prisma_migrations`).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('seed', () => {
  it('creates the demo student with a working password, and can run twice', async () => {
    const first = await seedDemoStudent(prisma);
    const second = await seedDemoStudent(prisma);
    expect(second.userId).toBe(first.userId);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: DEMO_STUDENT.email },
      include: { profile: true },
    });
    expect(await verifyPassword(DEMO_STUDENT.password, user.passwordHash)).toBe(true);
    expect(user.passwordHash).not.toContain(DEMO_STUDENT.password);
    expect(user.profile).toMatchObject({
      fullName: DEMO_STUDENT.fullName,
      degreeProgram: DEMO_STUDENT.degreeProgram,
    });
  });

  it('gives the demo student a course with two subjects, once, and keeps later edits', async () => {
    const { userId } = await seedDemoStudent(prisma);
    expect(await seedDemoCourse(prisma, userId)).toBe(true);
    const course = await prisma.course.findFirstOrThrow({
      where: { userId },
      include: { subjects: { orderBy: { createdAt: 'asc' } } },
    });
    expect(course).toMatchObject({ name: DEMO_COURSE.name, isActive: true });
    expect(course.subjects.map((s) => s.name)).toEqual(DEMO_COURSE.subjects.map((s) => s.name));

    await prisma.subject.update({
      where: { id: course.subjects[0]!.id },
      data: { name: 'Edited' },
    });
    expect(await seedDemoCourse(prisma, userId)).toBe(false);
    expect(await prisma.subject.count({ where: { name: 'Edited' } })).toBe(1);
    expect(await prisma.course.count()).toBe(1);
  });
});
