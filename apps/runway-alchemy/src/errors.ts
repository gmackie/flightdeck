export class AdapterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AdapterError";
    this.code = code;
  }
}

export function requireAdapter(
  condition: unknown,
  code: string,
  message: string,
): asserts condition {
  if (!condition) throw new AdapterError(code, message);
}
