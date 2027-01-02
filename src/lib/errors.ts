import Anthropic from "@anthropic-ai/sdk"

// SQLSTATE (23514, LB423), PostgREST (PGRST116), Node (ECONNRESET, EAI_AGAIN, ERR_INVALID_URL, UND_ERR_SOCKET)
const CODE = /^(?:[0-9A-Z]{5}|PGRST\d{3}|E[A-Z]{3,}|EAI_[A-Z]+|(?:UND_)?ERR_[A-Z_]+)$/
// The SDK's ErrorType plus request_too_large (HTTP 413)
const ANTHROPIC_TYPE =
  /^(?:(?:invalid_request|authentication|permission|not_found|rate_limit|timeout|overloaded|api|billing)_error|request_too_large)$/
// Seven digits in a row look like a phone number, not a random id
const REQUEST_ID = /^req_(?!\w*\d{7})\w{1,64}$/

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
  return { status: err.status ?? null, type: known(body?.error?.type, ANTHROPIC_TYPE), requestId: known(err.requestID, REQUEST_ID) }
}
