export class DeliveryError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 409) {
    super(message);
    this.name = "DeliveryError";
    this.code = code;
    this.status = status;
  }
}

export function requireCondition(
  condition: unknown,
  code: string,
  message: string,
  status = 409,
): asserts condition {
  if (!condition) throw new DeliveryError(code, message, status);
}
