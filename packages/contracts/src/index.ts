// Typed contracts for the public API, generated from apps/api's Zod schemas.
// Use with openapi-fetch in the web app:
//   import createClient from 'openapi-fetch';
//   import type { paths } from '@ai-tutor/contracts';
//   const api = createClient<paths>({ baseUrl: '/' });
//   const { data, error } = await api.GET('/api/v1/profile');   // fully typed
// Don't edit src/generated/: run `npm run contracts:generate` in the repo root.
import type { components } from './generated/api.js';

export type { components, operations, paths } from './generated/api.js';

type Schemas = components['schemas'];

export type User = Schemas['User'];
export type UserRole = Schemas['UserRole'];
export type AuthSession = Schemas['AuthSession'];
export type AccessToken = Schemas['AccessToken'];
export type CurrentUser = Schemas['CurrentUser'];
export type Profile = Schemas['Profile'];
export type UpdateProfileRequest = Schemas['UpdateProfileRequest'];
export type ExplanationLevel = Schemas['ExplanationLevel'];
export type RegisterRequest = Schemas['RegisterRequest'];
export type LoginRequest = Schemas['LoginRequest'];
export type ErrorBody = Schemas['ErrorBody'];
export type ErrorCode = Schemas['ErrorCode'];
export type Health = Schemas['Health'];

// ── Internal AI service (Python, services/ai): used by apps/api only ─────────────────
export type {
  components as AiComponents,
  operations as AiOperations,
  paths as AiPaths,
} from './generated/ai.js';
import type { components as AiComponents } from './generated/ai.js';

export type AiHealth = AiComponents['schemas']['Health'];
export type AiErrorBody = AiComponents['schemas']['ErrorBody'];
