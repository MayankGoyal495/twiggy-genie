/**
 * Every rule the shop can refuse on. Codes are stable so that agents can branch
 * on them, and `nextStep` tells an agent what a sensible recovery looks like.
 */
const HTTP_STATUS = {
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  RESTAURANT_CLOSED: 409,
  NOT_DELIVERABLE: 409,
  ALLERGEN_CONFLICT: 409,
  DIET_CONFLICT: 409,
  DIFFERENT_RESTAURANT: 409,
  CART_EMPTY: 409,
  OVER_STATED_BUDGET: 409,
  CONFIRMATION_INVALID: 409,
  CONFIRMATION_EXPIRED: 409,
  CONFIRMATION_USED: 409,
  CART_CHANGED: 409,
  CANNOT_CANCEL: 409,
  RATE_LIMITED: 429,
} as const;

export type ErrorCode = keyof typeof HTTP_STATUS;

export class CommerceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly nextStep?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CommerceError";
  }

  get httpStatus() {
    return HTTP_STATUS[this.code];
  }

  toJSON() {
    return { error: { code: this.code, message: this.message, next_step: this.nextStep, ...this.details } };
  }
}
