/** Only bounded approval navigation metadata may cross the public error boundary. */
export type ApprovalPendingDetails = {
  requestId: string;
  reviewUrl: string | null;
  retryAfterSeconds: number;
  retryable: true;
};
function pendingDetails(
  value: ApprovalPendingDetails | undefined,
): ApprovalPendingDetails | undefined {
  if (
    !value ||
    value.retryable !== true ||
    typeof value.requestId !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,255}$/.test(value.requestId) ||
    !Number.isSafeInteger(value.retryAfterSeconds) ||
    value.retryAfterSeconds < 1 ||
    value.retryAfterSeconds > 300
  )
    return;
  if (value.reviewUrl !== null) {
    if (typeof value.reviewUrl !== "string" || value.reviewUrl.length > 2048) return;
    try {
      const url = new URL(value.reviewUrl);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
        return;
    } catch {
      return;
    }
  }
  return {
    requestId: value.requestId,
    reviewUrl: value.reviewUrl,
    retryAfterSeconds: value.retryAfterSeconds,
    retryable: true,
  };
}
export class DeliveryError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: ApprovalPendingDetails;
  constructor(code: string, message: string, status = 409, details?: ApprovalPendingDetails) {
    super(message);
    this.name = "DeliveryError";
    this.code = code;
    this.status = status;
    if (code === "approval_pending") this.details = pendingDetails(details);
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
