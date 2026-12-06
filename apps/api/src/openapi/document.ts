// Builds the OpenAPI 3.1 description of the public API from the Zod schemas
// (docs/api-documentation.md § 9). Generated into packages/contracts/api.openapi.yaml
// by `npm run contracts:generate`. Not part of the running server.
//
// When you add an endpoint: register it here, then regenerate the contracts.
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import type { ZodType } from 'zod';
import { ERROR_STATUS, errorBodySchema, type ErrorCode } from '../lib/errors.js';
import {
  accessTokenResponse,
  authSessionResponse,
  currentUserResponse,
  loginBody,
  registerBody,
} from '../modules/auth/auth.schemas.js';
import { healthResponse } from '../modules/health/health.routes.js';
import { profileResponse, updateProfileBody } from '../modules/profile/profile.schemas.js';

const json = (schema: ZodType) => ({ 'application/json': { schema } });

/** Error responses, grouped by HTTP status, listing which codes can occur. */
function errors(...codes: ErrorCode[]) {
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of codes) {
    const status = ERROR_STATUS[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return Object.fromEntries(
    [...byStatus.entries()]
      .sort(([a], [b]) => a - b)
      .map(([status, list]) => [
        String(status),
        { description: list.join(' | '), content: json(errorBodySchema) },
      ]),
  );
}

/** Every protected endpoint can answer these. */
const AUTH_ERRORS: ErrorCode[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED', 'RATE_LIMITED'];

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  const bearer = registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'Access token from register/login/refresh (15 minutes). Memory only.',
  });
  const cookie = registry.registerComponent('securitySchemes', 'refreshCookie', {
    type: 'apiKey',
    in: 'cookie',
    name: 'tutor_rt',
    description:
      'httpOnly refresh-token cookie set by the server (Path=/api/v1/auth). ' +
      'Requests that use it must also send an Origin header equal to the web app origin.',
  });
  const authenticated = [{ [bearer.name]: [] }];

  // ── Operations ──────────────────────────────────────────────────────────────
  registry.registerPath({
    method: 'get',
    path: '/health',
    tags: ['Operations'],
    summary: 'Is the API up, and can it reach its dependencies?',
    responses: {
      200: { description: 'Everything reachable', content: json(healthResponse) },
      503: { description: 'A dependency is down', content: json(healthResponse) },
    },
  });

  // ── Auth ────────────────────────────────────────────────────────────────────
  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/register',
    tags: ['Auth'],
    summary: 'Create an account and profile, and log in',
    request: { body: { content: json(registerBody), required: true } },
    responses: {
      201: {
        description: 'Account created. Sets the refresh cookie.',
        content: json(authSessionResponse),
      },
      ...errors('VALIDATION_FAILED', 'EMAIL_TAKEN', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/login',
    tags: ['Auth'],
    summary: 'Log in',
    request: { body: { content: json(loginBody), required: true } },
    responses: {
      200: {
        description: 'Logged in. Sets the refresh cookie.',
        content: json(authSessionResponse),
      },
      ...errors('VALIDATION_FAILED', 'INVALID_CREDENTIALS', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/refresh',
    tags: ['Auth'],
    summary: 'Exchange the refresh cookie for a new access token (rotates the cookie)',
    description:
      'Call once when the app loads and after a 401 TOKEN_EXPIRED. Never call it twice in ' +
      'parallel: reusing a refresh token ends the whole login (theft detection).',
    security: [{ [cookie.name]: [] }],
    responses: {
      200: {
        description: 'New access token. Sets a new refresh cookie.',
        content: json(accessTokenResponse),
      },
      ...errors('UNAUTHENTICATED', 'FORBIDDEN', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/logout',
    tags: ['Auth'],
    summary: 'End this login and clear the refresh cookie',
    security: [{ [cookie.name]: [] }],
    responses: {
      204: { description: 'Logged out (also when there was no session).' },
      ...errors('FORBIDDEN', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/auth/me',
    tags: ['Auth'],
    summary: 'The current user, profile and onboarding state',
    security: authenticated,
    responses: {
      200: { description: 'Current user', content: json(currentUserResponse) },
      ...errors(...AUTH_ERRORS),
    },
  });

  // ── Profile ─────────────────────────────────────────────────────────────────
  registry.registerPath({
    method: 'get',
    path: '/api/v1/profile',
    tags: ['Profile'],
    summary: "The current student's profile",
    security: authenticated,
    responses: {
      200: { description: 'Profile', content: json(profileResponse) },
      ...errors(...AUTH_ERRORS, 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/profile',
    tags: ['Profile'],
    summary: 'Replace the editable profile fields (all fields required)',
    security: authenticated,
    request: { body: { content: json(updateProfileBody), required: true } },
    responses: {
      200: { description: 'Updated profile', content: json(profileResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/profile/onboarding/complete',
    tags: ['Profile'],
    summary: 'Mark onboarding finished once the minimum setup exists',
    description:
      '422 BUSINESS_RULE with details { rule: "ONBOARDING_INCOMPLETE", missing: [...] } ' +
      'until the required pieces exist. Calling it again returns the profile unchanged.',
    security: authenticated,
    responses: {
      200: {
        description: 'Profile with onboardingCompletedAt set',
        content: json(profileResponse),
      },
      ...errors(...AUTH_ERRORS, 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'AI Tutor public API',
      version: '0.1.0',
      description:
        'Generated from the Zod schemas in apps/api. Do not edit by hand: run ' +
        '`npm run contracts:generate`. Conventions: docs/api-documentation.md.',
    },
    servers: [{ url: '/' }],
  });
}
