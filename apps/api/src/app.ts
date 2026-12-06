// Builds the Express application. Dependencies (config, logger, database) are passed
// in rather than imported, so tests can build an app with a test database and a
// silent logger.
import express, { type Express, Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Config } from './config/env.js';
import type { AiClient } from './integrations/ai/aiClient.js';
import { createLocalStorage } from './integrations/storage/localStorage.js';
import type { Logger } from './lib/logger.js';
import type { PrismaClient } from './lib/prisma.js';
import { authenticate } from './middleware/authenticate.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import {
  createRateLimiters,
  DEFAULT_RATE_LIMITS,
  type RateLimitSettings,
} from './middleware/rateLimits.js';
import { requestId } from './middleware/requestId.js';
import { protectedAuthRouter, publicAuthRouter } from './modules/auth/auth.routes.js';
import { createAuthService, type PasswordHasher } from './modules/auth/auth.service.js';
import { createTokenService } from './modules/auth/token.service.js';
import { courseRouter } from './modules/courses/courses.routes.js';
import { createCourseService } from './modules/courses/courses.service.js';
import { documentRouter } from './modules/documents/documents.routes.js';
import { createDocumentService } from './modules/documents/documents.service.js';
import { examRouter } from './modules/exams/exams.routes.js';
import { createExamService } from './modules/exams/exams.service.js';
import { healthRouter } from './modules/health/health.routes.js';
import { jobRouter } from './modules/jobs/jobs.routes.js';
import { createJobService } from './modules/jobs/jobs.service.js';
import { prerequisiteRouter } from './modules/prerequisites/prerequisites.routes.js';
import { createPrerequisiteService } from './modules/prerequisites/prerequisites.service.js';
import { profileRouter } from './modules/profile/profile.routes.js';
import { createProfileService } from './modules/profile/profile.service.js';
import { subjectRouter } from './modules/subjects/subjects.routes.js';
import { syllabusRouter } from './modules/syllabus/syllabus.routes.js';
import { createSyllabusImportService } from './modules/syllabus/import.service.js';
import { createSyllabusService } from './modules/syllabus/syllabus.service.js';
import { createSubjectService } from './modules/subjects/subjects.service.js';

export type AppDeps = {
  config: Config;
  logger: Logger;
  prisma: PrismaClient;
  ai: AiClient;
};

export type AppOptions = {
  /** Lets tests mount extra routes before the 404 and error handlers. */
  registerTestRoutes?: (routers: { publicApi: Router; protectedApi: Router }) => void;
  rateLimits?: RateLimitSettings;
  /** Tests can observe or replace password hashing. */
  passwords?: PasswordHasher;
  now?: () => Date;
};

export function createApp(deps: AppDeps, options: AppOptions = {}): Express {
  const { config, prisma } = deps;
  const app = express();

  // Security headers (no-sniff, frame denial, strict CSP for JSON responses, …).
  // helmet also removes the "X-Powered-By: Express" header.
  app.use(helmet());
  app.use(requestId);
  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId: (req) => (req as express.Request).requestId,
      // Health checks are frequent and uninteresting in the logs.
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );
  // JSON bodies only, small limit. File uploads use their own parser (multer, documents routes).
  // A reviewed syllabus (up to 500 topics with objectives) is the one larger body; the
  // general parser then skips it because it is already parsed.
  app.use('/api/v1/subjects/:id/syllabus/confirm', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '100kb' }));

  // Operational endpoint, outside the versioned API (architecture § 11).
  app.use(healthRouter({ prisma, ai: deps.ai }));

  // Services: plain objects with their dependencies passed in.
  const tokens = createTokenService({
    secret: config.jwtSecret,
    accessTtlMinutes: config.accessTokenTtlMinutes,
  });
  const auth = createAuthService({
    prisma,
    config,
    tokens,
    ...(options.passwords && { passwords: options.passwords }),
    ...(options.now && { now: options.now }),
  });
  const profiles = createProfileService({ prisma, ...(options.now && { now: options.now }) });
  const courses = createCourseService({ prisma });
  const subjects = createSubjectService({ prisma, courses });
  const exams = createExamService({ prisma, subjects });
  const syllabus = createSyllabusService({ prisma, subjects });
  const syllabusImport = createSyllabusImportService({
    prisma,
    subjects,
    syllabus,
    logger: deps.logger,
    ...(options.now && { now: options.now }),
  });
  const prerequisites = createPrerequisiteService({ prisma, subjects });
  const storage = createLocalStorage(config.storageDir);
  const documents = createDocumentService({ prisma, storage, subjects });
  const jobs = createJobService({ prisma, ...(options.now && { now: options.now }) });
  const limiters = createRateLimiters(options.rateLimits ?? DEFAULT_RATE_LIMITS);

  // Public API, in two parts:
  //  - publicApi: works without login (register, login, refresh, logout).
  //  - protectedApi: authenticate() runs FIRST for every route on it. New feature
  //    routers are mounted here, so a forgotten auth check is impossible by design.
  const publicApi = Router();
  publicApi.use(publicAuthRouter({ auth, webOrigin: config.webOrigin, limiters }));

  const protectedApi = Router();
  protectedApi.use(authenticate(tokens));
  protectedApi.use(protectedAuthRouter({ auth }));
  protectedApi.use(profileRouter({ profiles }));
  protectedApi.use(courseRouter({ courses }));
  protectedApi.use(subjectRouter({ subjects }));
  protectedApi.use(examRouter({ exams }));
  protectedApi.use(syllabusRouter({ syllabus, syllabusImport }));
  protectedApi.use(prerequisiteRouter({ prerequisites }));
  protectedApi.use(documentRouter({ documents, storage, uploadLimiter: limiters.uploads }));
  protectedApi.use(jobRouter({ jobs }));

  options.registerTestRoutes?.({ publicApi, protectedApi });

  app.use('/api/v1', limiters.general, publicApi, protectedApi);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
