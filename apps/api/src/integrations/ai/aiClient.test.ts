// The AI client against a fake Python service (a real local HTTP server), so headers,
// timeouts and connection failures go through the real network code.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger } from '../../../tests/helpers.js';
import { createAiClient } from './aiClient.js';

const TOKEN = 'a-test-internal-token-of-32-chars!!';
const HEALTH = {
  status: 'ok',
  mode: 'mock',
  model: { name: 'mock', available: true, loaded: true },
  embeddings: { loaded: true },
  database: 'skipped',
  queue: { interactive: 0, background: 0 },
};

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** Starts a fake AI service; returns its URL and the headers of the last request. */
async function fakeAi(status: number, body: unknown, delayMs = 0) {
  const seen: { headers?: IncomingHttpHeaders } = {};
  server = createServer((req, res) => {
    seen.headers = req.headers;
    setTimeout(() => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    }, delayMs);
  });
  await new Promise<void>((ready) => server!.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

describe('aiClient.health', () => {
  it('sends the internal token and the request ID, and returns the health', async () => {
    const ai = await fakeAi(200, HEALTH);
    const client = createAiClient({ baseUrl: ai.url, token: TOKEN, logger: silentLogger });
    const result = await client.health('node-req-1234');
    expect(result).toEqual({ status: 'ok', health: HEALTH });
    expect(ai.seen.headers?.['x-internal-token']).toBe(TOKEN);
    expect(ai.seen.headers?.['x-request-id']).toBe('node-req-1234');
  });

  it('model unavailable (503): unavailable, with Python health details', async () => {
    const degraded = { ...HEALTH, status: 'degraded', mode: 'live' };
    const ai = await fakeAi(503, degraded);
    const client = createAiClient({ baseUrl: ai.url, token: TOKEN, logger: silentLogger });
    expect(await client.health('r-12345678')).toMatchObject({
      status: 'unavailable',
      health: { status: 'degraded' },
    });
  });

  it('token rejected (401): unavailable', async () => {
    const ai = await fakeAi(401, {
      error: { code: 'UNAUTHENTICATED', message: 'no', requestId: 'x' },
    });
    const client = createAiClient({ baseUrl: ai.url, token: TOKEN, logger: silentLogger });
    expect(await client.health('r-12345678')).toEqual({
      status: 'unavailable',
      reason: 'token rejected',
    });
  });

  it('service not running: unavailable', async () => {
    const client = createAiClient({
      baseUrl: 'http://127.0.0.1:1',
      token: TOKEN,
      logger: silentLogger,
    });
    expect(await client.health('r-12345678')).toMatchObject({ status: 'unavailable' });
  });

  it('service hangs: gives up after the health timeout', async () => {
    const ai = await fakeAi(200, HEALTH, 5000);
    const client = createAiClient({ baseUrl: ai.url, token: TOKEN, logger: silentLogger });
    const started = Date.now();
    expect(await client.health('r-12345678')).toMatchObject({ status: 'unavailable' });
    expect(Date.now() - started).toBeLessThan(4000);
    server?.closeAllConnections();
  });
});
