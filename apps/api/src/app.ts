// Builds the Express application. Dependencies (config, logger, database) are passed
// in rather than imported, so tests can build an app with a test database and a
// silent logger.
import express, { type Express, Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Config } from './config/env.js';
import type { Logger } from './lib/logger.js';
import type { PrismaClient } from './lib/prisma.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { healthRouter } from './modules/health/health.routes.js';

export type AppDeps = {
  config: Config;
  logger: Logger;
  prisma: PrismaClient;
};

export type AppOptions = {
  /** Lets tests mount extra routes under /api/v1 before the 404 and error handlers. */
  registerTestRoutes?: (router: Router) => void;
};

export function createApp(deps: AppDeps, options: AppOptions = {}): Express {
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
  // JSON bodies only, small limit. File uploads (Phase 3) use their own route-level parser.
  app.use(express.json({ limit: '100kb' }));

  // Operational endpoint, outside the versioned API (architecture § 11).
  app.use(healthRouter({ prisma: deps.prisma }));

  // Public API. Feature routers (auth, profile, …) are mounted here from step 4 onward.
  const api = Router();
  options.registerTestRoutes?.(api);
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
