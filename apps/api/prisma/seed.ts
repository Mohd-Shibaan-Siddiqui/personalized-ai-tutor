// Development seed: `npm run db:seed`. Creates (or resets) one demo student.
// Safe to run repeatedly. Refuses to run in production.
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createPrisma, type PrismaClient } from '../src/lib/prisma.js';
import { hashPassword } from '../src/lib/password.js';

export const DEMO_STUDENT = {
  email: 'demo@student.local',
  /** Development only. Documented in docs/setup-guide.md. */
  password: 'demo-student-2026',
  fullName: 'Demo Student',
  institution: 'Demo Institute of Technology',
  degreeProgram: 'B.Tech CSE',
} as const;

export async function seedDemoStudent(prisma: PrismaClient): Promise<{ userId: string }> {
  const passwordHash = await hashPassword(DEMO_STUDENT.password);
  const profile = {
    fullName: DEMO_STUDENT.fullName,
    institution: DEMO_STUDENT.institution,
    degreeProgram: DEMO_STUDENT.degreeProgram,
  };
  // upsert = insert, or update if the email already exists. Running the seed again
  // resets the demo password and profile but keeps the same user ID.
  const user = await prisma.user.upsert({
    where: { email: DEMO_STUDENT.email },
    create: { email: DEMO_STUDENT.email, passwordHash, profile: { create: profile } },
    update: {
      passwordHash,
      isActive: true,
      profile: { upsert: { create: profile, update: profile } },
    },
  });
  return { userId: user.id };
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo data in production.');
  }
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (run `npm run setup:env` in the repo root).');

  const prisma = createPrisma(url);
  try {
    const { userId } = await seedDemoStudent(prisma);
    console.log(`Seeded demo student ${DEMO_STUDENT.email} (id ${userId})`);
    console.log(`Log in with password: ${DEMO_STUDENT.password}`);
  } finally {
    await prisma.$disconnect();
  }
}

// Run only when executed directly (not when imported by a test).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
