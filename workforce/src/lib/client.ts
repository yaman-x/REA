"use client";

export class ApiClientError extends Error {
  code: string;
  fieldErrors?: Record<string, string>;
  details?: unknown;
  status: number;

  constructor(
    message: string,
    code: string,
    status: number,
    fieldErrors?: Record<string, string>,
    details?: unknown,
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.details = details;
  }
}

type Envelope<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: { message: string; code: string; fieldErrors?: Record<string, string>; details?: unknown };
    };

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init.headers ?? {}),
    },
    credentials: "same-origin",
  });

  let payload: Envelope<T> | null = null;
  try {
    payload = (await response.json()) as Envelope<T>;
  } catch {
    payload = null;
  }

  if (response.status === 401) {
    const next = `${window.location.pathname}${window.location.search}`;
    window.location.href = `/login?next=${encodeURIComponent(next)}`;
    throw new ApiClientError("Your session has expired.", "unauthenticated", 401);
  }

  if (!response.ok || !payload || payload.ok === false) {
    const error = payload && payload.ok === false ? payload.error : null;
    throw new ApiClientError(
      error?.message ?? "Something went wrong. Please try again.",
      error?.code ?? "request_failed",
      response.status,
      error?.fieldErrors,
      error?.details,
    );
  }

  return payload.data;
}

export function postJson<T>(url: string, body: unknown): Promise<T> {
  return apiFetch<T>(url, { method: "POST", body: JSON.stringify(body) });
}

export function patchJson<T>(url: string, body: unknown): Promise<T> {
  return apiFetch<T>(url, { method: "PATCH", body: JSON.stringify(body) });
}
