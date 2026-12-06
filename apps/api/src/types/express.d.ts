// Adds our own fields to Express's Request type.
import type { UserRole } from '../generated/prisma/enums.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by the requestId middleware; also sent back as the X-Request-Id header. */
      requestId: string;
      /** Set by the authenticate middleware on protected routes. */
      auth?: { userId: string; role: UserRole };
    }
  }
}
