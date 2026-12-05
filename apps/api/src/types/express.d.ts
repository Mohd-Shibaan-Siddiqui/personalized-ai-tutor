// Adds our own fields to Express's Request type.
export {};

declare global {
  namespace Express {
    interface Request {
      /** Set by the requestId middleware; also sent back as the X-Request-Id header. */
      requestId: string;
    }
  }
}
