import Anthropic from "@anthropic-ai/sdk"

// SQLSTATE (23514, LB423), PGRST116, ECONNRESET, ERR_INVALID_URL, overloaded_error
const CODE = /^(?=.{1,64}$)(?:[0-9A-Z]{5}|[A-Z][A-Z0-9_]*|[a-z_]+_error)$/
const REQUEST_ID = /^req_\w{1,64}$/

/** These values come from upstream responses: anything not shaped like a code could be free text. */
const known = (value: unknown, shape: RegExp) =>
  value == null ? null : typeof value === "string" && shape.test(value) ? value : "unrecognized"

/**
 * Loggable form of an error. Anthropic SDK errors become fixed fields only (status, error type,
 * request id); Workers Logs otherwise show just the minified stack. The API's free-text message
 * and the connection cause are left out because nothing guarantees they never echo the request
 * (customer text). Other errors keep only name, numeric status and code: their message can carry
 * secrets (a malformed API key lands in the SDK's header error) or customer text.
 */
export function describeError(err: unknown): { status: number | null; type: string | null; requestId: string | null } {
  // Subclasses first: timeout extends connection error; neither has an HTTP status
  if (err instanceof Anthropic.APIConnectionTimeoutError) return { status: null, type: "timeout", requestId: null }
  if (err instanceof Anthropic.APIConnectionError) return { status: null, type: "connection_error", requestId: null }
  if (err instanceof Anthropic.APIUserAbortError) return { status: null, type: "aborted", requestId: null }
  if (!(err instanceof Anthropic.APIError)) {
    if (!(err instanceof Error)) return { status: null, type: null, requestId: null }
    const { status, code } = err as { status?: unknown; code?: unknown }
    return { status: typeof status === "number" ? status : null, type: typeof code === "number" ? err.name : known(code, CODE) ?? err.name, requestId: null }
  }
  const body = err.error as { error?: { type?: unknown } } | undefined
  return { status: err.status ?? null, type: known(body?.error?.type, CODE), requestId: known(err.requestID, REQUEST_ID) }
}
