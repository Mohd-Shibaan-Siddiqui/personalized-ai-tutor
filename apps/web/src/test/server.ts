import { setupServer } from 'msw/node';
import { handlers } from '../mocks/handlers';

/** The mock API for unit tests: the same handlers as the browser mock mode. */
export const server = setupServer(...handlers);
