export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
export class ValidationError extends AppError {
  constructor(message = 'Invalid input', details?: unknown) {
    super('VALIDATION_ERROR', 400, message, details);
  }
}
export class UnauthorizedError extends AppError {
  constructor() {
    super('UNAUTHORIZED', 401, 'Please sign in');
  }
}
export class ForbiddenError extends AppError {
  constructor() {
    super('FORBIDDEN', 403, 'You do not have permission');
  }
}
export class NotFoundError extends AppError {
  constructor() {
    super('NOT_FOUND', 404, 'Resource not found');
  }
}
export class ConflictError extends AppError {
  constructor(code = 'CONFLICT', message = 'This change conflicts with existing data') {
    super(code, 409, message);
  }
}
export class PlanLimitError extends AppError {
  constructor(message = 'Your plan limit has been reached') {
    super('PLAN_LIMIT', 403, message);
  }
}
export class RateLimitError extends AppError {
  constructor(public readonly retryAfter = 60) {
    super('RATE_LIMIT', 429, 'Too many requests');
  }
}
export function publicError(error: unknown, requestId: string) {
  const safe =
    error instanceof AppError ? error : new AppError('INTERNAL_ERROR', 500, 'Something went wrong');
  return {
    status: safe.httpStatus,
    body: {
      error: { code: safe.code, message: safe.message, details: safe.details ?? null, requestId },
    },
  };
}
