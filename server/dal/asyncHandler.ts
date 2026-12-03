import type { NextFunction, Request, Response } from 'express';

/**
 * Wraps async Express 4 route handlers so rejected promises forward cleanly to Express error middleware.
 */
export function asyncHandler<TReq extends Request = Request>(
  fn: (req: TReq, res: Response, next: NextFunction) => Promise<void> | void
) {
  return (req: TReq, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

