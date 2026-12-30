import { API_ERRORS, type ApiErrorCode, apiErrorSchema } from "@/lib/contracts";

/** A failed call to our own API. `NETWORK` means no answer arrived. */
export class RequestError extends Error {
  constructor(
    readonly code: ApiErrorCode | "NETWORK",
    message: string,
    readonly status = 0,
    readonly fields: Record<string, string> = {},
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "RequestError";
  }

  /** Worth trying again without changing anything. */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** Calls the API and returns its JSON, or throws a RequestError with a message that can be shown. */
export async function request<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      signal,
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RequestError("NETWORK", "We could not reach the server. Check your connection and try again.");
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.ok && data !== null) return data as T;

  const parsed = apiErrorSchema.safeParse(data);
  const retryAfter = Number(response.headers.get("retry-after")) || null;
  if (parsed.success) {
    const { code, message, fields } = parsed.data.error;
    throw new RequestError(code, message, response.status, fields, retryAfter);
  }
  throw new RequestError(
    "INTERNAL",
    API_ERRORS.INTERNAL.message,
    response.ok ? 500 : response.status,
    {},
    retryAfter,
  );
}

/** What to show. A field's own message is used first, because it says which rule was broken. */
export function errorMessage(error: unknown): string {
  if (!(error instanceof RequestError)) return API_ERRORS.INTERNAL.message;
  return Object.values(error.fields)[0] ?? error.message;
}
