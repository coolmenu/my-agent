export type ApiError =
  | { kind: "auth"; message: string }
  | { kind: "rate_limit"; message: string; retryAfter?: number }
  | { kind: "bad_request"; message: string; param?: string }
  | { kind: "server_error"; status: number; message: string }
  | { kind: "network"; message: string }
  | { kind: "decode"; message: string; bodyExcerpt: string };

export function isRetryable(error: ApiError): boolean {
  return (
    error.kind === "rate_limit" ||
    error.kind === "server_error" ||
    error.kind === "network"
  );
}
