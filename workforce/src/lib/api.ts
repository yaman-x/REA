import { NextResponse } from "next/server";

import { getSession, type EmployeeSession } from "@/lib/auth";
import { logEvent, requestIdFrom } from "@/lib/log";
import { isISODate } from "@/lib/time";

export class ApiError extends Error {
  status: number;
  code: string;
  fieldErrors?: Record<string, string>;
  details?: unknown;

  constructor(
    status: number,
    message: string,
    code = "request_failed",
    fieldErrors?: Record<string, string>,
    details?: unknown,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.details = details;
  }
}

export function assert(
  condition: unknown,
  status: number,
  message: string,
  code = "request_failed",
): asserts condition {
  if (!condition) throw new ApiError(status, message, code);
}

/** Assert that a database lookup returned a record. */
export function assertExists<T>(
  value: T | null | undefined,
  status: number,
  message: string,
  code = "not_found",
): asserts value is T {
  if (value == null) throw new ApiError(status, message, code);
}

/** Validate a YYYY-MM-DD business date, narrowing the type for callers. */
export function assertISODate(value: unknown, message: string): asserts value is string {
  if (!isISODate(value)) {
    throw new ApiError(400, message, "validation_failed");
  }
}

export function badRequest(message: string, fieldErrors?: Record<string, string>): never {
  throw new ApiError(400, message, "validation_failed", fieldErrors);
}

export function notFound(message = "Not found"): never {
  throw new ApiError(404, message, "not_found");
}

/** Resolve the authenticated employee for an API request, or throw 401. */
export async function requireApiEmployee(): Promise<EmployeeSession> {
  const session = await getSession();
  if (!session) throw new ApiError(401, "You need to sign in to continue.", "unauthenticated");
  return session;
}

/** Manager/Admin-only API guard. Never trusts a role supplied by the client. */
export async function requireApiManager(): Promise<EmployeeSession> {
  const session = await requireApiEmployee();
  if (session.user.role !== "MANAGER" && session.user.role !== "ADMIN") {
    throw new ApiError(403, "Manager access is required for this action.", "forbidden");
  }
  return session;
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new ApiError(400, "Expected a JSON request body.", "invalid_json");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError(400, "Expected a JSON object.", "invalid_json");
  }
  return parsed as Record<string, unknown>;
}

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ ok: true, data }, { status });
}

export function jsonError(error: unknown, requestId?: string): NextResponse {
  const headers = requestId ? { "x-request-id": requestId } : undefined;
  if (error instanceof ApiError) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          message: error.message,
          code: error.code,
          fieldErrors: error.fieldErrors,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
      { status: error.status, headers },
    );
  }
  // Do not log the object: Prisma errors can embed parameter values.
  logEvent("error", "unhandled_error", {
    requestId,
    name: error instanceof Error ? error.name : "Unknown",
    message: error instanceof Error ? error.message.slice(0, 300) : "Unknown error",
  });
  return NextResponse.json(
    { ok: false, error: { message: "Something went wrong. Please try again.", code: "internal_error" } },
    { status: 500, headers },
  );
}

export type ApiRoute<T extends unknown[]> = (...args: T) => Promise<NextResponse>;

/**
 * Wrap a route handler so thrown ApiErrors become structured JSON responses,
 * every response carries a request id, and one JSON log line records the
 * method, path, status and duration. The query string is never logged.
 */
export function withErrorHandling<Args extends unknown[]>(handler: (...args: Args) => Promise<NextResponse>) {
  return async (...args: Args): Promise<NextResponse> => {
    const request = args[0] instanceof Request ? args[0] : null;
    const requestId = requestIdFrom(request);
    const started = performance.now();
    const base = {
      requestId,
      method: request?.method ?? "UNKNOWN",
      path: request ? new URL(request.url).pathname : undefined,
    };
    try {
      const response = await handler(...args);
      response.headers.set("x-request-id", requestId);
      logEvent("info", "http_request", {
        ...base,
        status: response.status,
        durationMs: Math.round(performance.now() - started),
      });
      return response;
    } catch (error) {
      const response = jsonError(error, requestId);
      logEvent(error instanceof ApiError && error.status < 500 ? "warn" : "error", "http_request", {
        ...base,
        status: response.status,
        durationMs: Math.round(performance.now() - started),
        code: error instanceof ApiError ? error.code : "internal_error",
      });
      return response;
    }
  };
}

export function requireString(
  value: unknown,
  field: string,
  { max = 500, min = 1, required = true }: { max?: number; min?: number; required?: boolean } = {},
): string {
  if (value == null || value === "") {
    if (!required) return "";
    throw new ApiError(400, `${field} is required.`, "validation_failed", { [field]: "Required" });
  }
  if (typeof value !== "string") {
    throw new ApiError(400, `${field} must be text.`, "validation_failed", { [field]: "Must be text" });
  }
  const trimmed = value.trim();
  if (trimmed.length < min) {
    throw new ApiError(400, `${field} is too short.`, "validation_failed", {
      [field]: `At least ${min} character(s)`,
    });
  }
  if (trimmed.length > max) {
    throw new ApiError(400, `${field} is too long.`, "validation_failed", {
      [field]: `At most ${max} characters`,
    });
  }
  return trimmed;
}
