// Typed client for the internal Python AI service (docs/api-documentation.md § 8).
// `AiPaths` is generated from the FastAPI app (packages/contracts/ai.openapi.json), so a
// wrong path or field name here is a compile error.
//
// Rules (§ 8.1): every call carries X-Internal-Token and Node's X-Request-Id; userId
// always goes in the body (from the logged-in user), never from the browser.
import type { AiHealth, AiPaths } from '@ai-tutor/contracts';
import createClient from 'openapi-fetch';
import type { Logger } from '../../lib/logger.js';

const HEALTH_TIMEOUT_MS = 2000;

export type AiHealthResult =
  { status: 'ok'; health: AiHealth } | { status: 'unavailable'; reason: string; health?: AiHealth };

export type AiClient = {
  health(requestId: string): Promise<AiHealthResult>;
};

export type AiClientOptions = {
  baseUrl: string;
  token: string;
  logger: Logger;
  /** Tests can replace the network. */
  fetch?: (request: Request) => Promise<Response>;
};

export function createAiClient({ baseUrl, token, logger, fetch }: AiClientOptions): AiClient {
  const client = createClient<AiPaths>({
    baseUrl,
    headers: { 'X-Internal-Token': token },
    ...(fetch && { fetch }),
  });

  return {
    async health(requestId) {
      try {
        const { data, error, response } = await client.GET('/health', {
          headers: { 'X-Request-Id': requestId },
          signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
        });
        if (data) return { status: 'ok', health: data };
        if (response.status === 401) {
          // The most common setup mistake: the two .env files have different tokens.
          logger.warn('AI service rejected the internal token: AI_INTERNAL_TOKEN differs');
          return { status: 'unavailable', reason: 'token rejected' };
        }
        // 503 from Python: running, but its model is not available.
        const health = error && 'status' in error ? (error as AiHealth) : undefined;
        return {
          status: 'unavailable',
          reason: `AI service answered HTTP ${response.status}`,
          ...(health && { health }),
        };
      } catch {
        return { status: 'unavailable', reason: 'AI service not reachable' };
      }
    },
  };
}
