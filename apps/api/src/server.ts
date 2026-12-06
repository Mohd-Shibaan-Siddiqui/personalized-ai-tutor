// Entry point: load configuration, connect, start listening, shut down cleanly.
import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { createAiClient } from './integrations/ai/aiClient.js';
import { loadConfig } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { createPrisma } from './lib/prisma.js';

// Node's built-in .env loader. Variables already set in the environment win.
if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig(process.env);
const logger = createLogger(config);
const prisma = createPrisma(config.databaseUrl);
const ai = createAiClient({
  baseUrl: config.aiServiceUrl,
  token: config.aiInternalToken,
  logger,
});
const app = createApp({ config, logger, prisma, ai });

const server = app.listen(config.port, () => {
  logger.info(`API listening on http://localhost:${config.port} (${config.nodeEnv})`);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);
  // Stop accepting new connections, let in-flight requests finish, then disconnect.
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
  // Don't hang forever on a stuck connection.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
