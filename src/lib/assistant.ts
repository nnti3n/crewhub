import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js'
import type { ApiError } from './errors'
import type { Me } from './session'
import { supabase } from './supabase'

/** Same limit as the edge function (supabase/functions/assistant/handler.ts). */
export const MAX_QUESTION = 500

export type ToolUse = {
  name: string
  input: unknown
  count: number
  truncated?: boolean
  error?: string
}

export type AssistantAnswer = { answer: string; toolsUsed: ToolUse[] }
export type AssistantLimit = { error: 'limit'; message: string }

const STAFF_QUESTIONS = [
  'What jobs am I on this week?',
  'Which of my timesheets are still waiting for approval?',
  'What is the budget on my jobs?',
]

const MANAGER_QUESTIONS = [
  'Which jobs are over budget?',
  "What's waiting for my approval?",
  'Which jobs have the lowest margin?',
]

/** Managers of any division and the admin get the manager list; staff-only users get the staff list. */
export function suggestedQuestions(me: Me): string[] {
  const manages = me.memberships.some((m) => m.role === 'manager')
  return me.isAdmin || manages ? MANAGER_QUESTIONS : STAFF_QUESTIONS
}

const NETWORK_MESSAGE =
  'Could not reach the assistant. Check your connection and try again.'
const FALLBACK_MESSAGE = 'The assistant failed. Try again.'

async function readBody(res: Response): Promise<{
  error?: unknown
  message?: unknown
} | null> {
  try {
    return (await res.json()) as { error?: unknown; message?: unknown }
  } catch {
    return null
  }
}

function apiError(message: string, status?: number): ApiError {
  const err = new Error(message) as ApiError
  err.status = status
  return err
}

/**
 * Asks the assistant edge function one question, as the signed-in user.
 * Returns the answer, or `{ error: 'limit' }` when today's demo quota is used up (429).
 * Throws an `ApiError` for anything else; its `status` is kept so a 401 signs out
 * through the global MutationCache handler.
 */
export async function askAssistant(
  question: string,
): Promise<AssistantAnswer | AssistantLimit> {
  const { data, error } = await supabase.functions.invoke<AssistantAnswer>(
    'assistant',
    { body: { question } },
  )
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const res = error.context as Response
      const body = await readBody(res)
      const message =
        typeof body?.message === 'string' ? body.message : FALLBACK_MESSAGE
      if (res.status === 429 && body?.error === 'limit') {
        return { error: 'limit', message }
      }
      throw apiError(message, res.status)
    }
    if (error instanceof FunctionsFetchError) throw apiError(NETWORK_MESSAGE)
    throw apiError(FALLBACK_MESSAGE)
  }
  if (!data || typeof data.answer !== 'string') {
    throw apiError(FALLBACK_MESSAGE)
  }
  return {
    answer: data.answer,
    toolsUsed: Array.isArray(data.toolsUsed) ? data.toolsUsed : [],
  }
}
