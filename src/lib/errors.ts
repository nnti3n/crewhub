/** An error from a Supabase call, with the HTTP status kept so 401s can be detected. */
export type ApiError = Error & {
  status?: number
  code?: string
  details?: string
  hint?: string
}

/**
 * Returns `data` from a PostgREST response or throws an `ApiError` that keeps the HTTP
 * status (PostgrestError alone does not carry it). Query functions use this so the global
 * QueryCache handler can sign the user out on a 401.
 */
export function unwrap<T>(res: {
  data: T
  error: {
    message: string
    code?: string
    details?: string
    hint?: string
  } | null
  status: number
}): T {
  if (res.error) {
    const err = new Error(res.error.message) as ApiError
    err.status = res.status
    err.code = res.error.code
    err.details = res.error.details
    err.hint = res.error.hint
    throw err
  }
  return res.data
}

const JWT_ERROR_CODES = new Set(['PGRST301', 'PGRST302', 'PGRST303'])

/**
 * True for errors that mean "your session is no longer valid": HTTP 401 from PostgREST
 * (see `unwrap`), PostgREST JWT error codes, or a 401 from an edge function
 * (FunctionsHttpError keeps the Response in `context`).
 */
export function isAuthError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const e = error as {
    status?: unknown
    code?: unknown
    context?: { status?: unknown }
  }
  return (
    e.status === 401 ||
    e.context?.status === 401 ||
    (typeof e.code === 'string' && JWT_ERROR_CODES.has(e.code))
  )
}
