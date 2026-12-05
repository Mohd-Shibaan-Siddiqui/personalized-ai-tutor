import { authHandlers } from './auth';
import { profileHandlers } from './profile';

/** Every Phase 1 endpoint. Add new modules' handlers here. */
export const handlers = [...authHandlers, ...profileHandlers];
