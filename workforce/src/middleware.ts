import { NextResponse, type NextRequest } from "next/server";

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

function allowedOrigins(request: NextRequest): Set<string> {
  const host = request.headers.get("host");
  const set = new Set<string>();
  if (host) {
    set.add(`https://${host}`);
    set.add(`http://${host}`);
  }
  const origin = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "");
  if (origin) set.add(origin);
  for (const extra of (process.env.ALLOWED_ORIGINS ?? "").split(",")) {
    const value = extra.trim().replace(/\/+$/, "");
    if (value) set.add(value);
  }
  return set;
}

/**
 * Request correlation and a same-origin guard for state-changing API calls.
 *
 * The app never emits `Access-Control-Allow-Origin`: browsers can only call it
 * same-origin. A request that carries an `Origin` header is state-changing
 * (browsers do not send it for GET/HEAD), so a foreign origin is rejected
 * before it reaches a handler. Scripts without an `Origin` header are not
 * affected.
 */
export function middleware(request: NextRequest): NextResponse {
  const incoming = request.headers.get("x-request-id");
  const requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : crypto.randomUUID();

  const method = request.method;
  const origin = request.headers.get("origin");
  const stateChanging = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  if (stateChanging && origin && !allowedOrigins(request).has(origin)) {
    return NextResponse.json(
      { ok: false, error: { message: "Origin is not allowed.", code: "origin_forbidden" } },
      { status: 403, headers: { "x-request-id": requestId, "Cache-Control": "no-store" } },
    );
  }

  const headers = new Headers(request.headers);
  headers.set("x-request-id", requestId);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("x-request-id", requestId);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
