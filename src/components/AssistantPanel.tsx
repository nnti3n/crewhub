import { useMutation } from '@tanstack/react-query'
import { SparklesIcon } from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import {
  askAssistant,
  MAX_QUESTION,
  suggestedQuestions,
  type ToolUse,
} from '@/lib/assistant'
import type { Me } from '@/lib/session'
import { cn } from '@/lib/utils'

type Turn = { id: number; question: string } & (
  | { state: 'pending' }
  | { state: 'answer'; answer: string; toolsUsed: ToolUse[] }
  | { state: 'limit'; message: string }
  | { state: 'error'; message: string }
)

function toolLine(t: ToolUse): string {
  if (t.error) return `${t.name} · failed`
  const rows = `${t.count} ${t.count === 1 ? 'row' : 'rows'}`
  return `${t.name} · ${rows}${t.truncated ? ' (more not shown)' : ''}`
}

/** Collapsible list of the tools the assistant ran and how many rows each returned. */
function ToolsUsed({ tools }: { tools: ToolUse[] }) {
  return (
    <details className="mt-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-muted-foreground">
        What the assistant looked at
      </summary>
      <ul className="mt-2 space-y-1 font-mono">
        {tools.length === 0 ? (
          <li className="font-sans text-muted-foreground">
            No data was read for this answer.
          </li>
        ) : (
          tools.map((t, i) => (
            <li key={i} className="break-words">
              {toolLine(t)}
            </li>
          ))
        )}
      </ul>
    </details>
  )
}

/** Splits `**bold**` runs into <strong>; everything else stays text. */
function inline(text: string): ReactNode[] {
  return text
    .split(/\*\*(.+?)\*\*/g)
    .map((part, i) => (i % 2 === 1 ? <strong key={i}>{part}</strong> : part))
}

/**
 * Tiny, safe renderer for assistant answers: "- " / "* " lines become list items, **text**
 * becomes bold, everything else is plain text. React elements only, never raw HTML.
 */
export function AnswerText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let items: string[] = []
  const flush = () => {
    if (items.length === 0) return
    const list = items
    blocks.push(
      <ul key={blocks.length} className="list-disc space-y-1 pl-5">
        {list.map((item, i) => (
          <li key={i}>{inline(item)}</li>
        ))}
      </ul>,
    )
    items = []
  }
  for (const line of text.split('\n')) {
    const m = /^\s*[-*] (.*)$/.exec(line)
    if (m) {
      items.push(m[1])
      continue
    }
    flush()
    if (line.trim() === '') continue
    blocks.push(<p key={blocks.length}>{inline(line)}</p>)
  }
  flush()
  return <div className="space-y-2 break-words">{blocks}</div>
}

function TurnView({ turn }: { turn: Turn }) {
  return (
    <li className="space-y-2">
      <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 break-words whitespace-pre-wrap text-primary-foreground">
        {turn.question}
      </p>
      {turn.state === 'pending' && (
        <p className="text-muted-foreground">Looking at your data…</p>
      )}
      {turn.state === 'answer' && (
        <div className="rounded-lg border px-3 py-2">
          <AnswerText text={turn.answer} />
          <ToolsUsed tools={turn.toolsUsed} />
        </div>
      )}
      {turn.state === 'limit' && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          {turn.message}
        </p>
      )}
      {turn.state === 'error' && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 px-3 py-2 text-destructive"
        >
          {turn.message}
        </p>
      )}
    </li>
  )
}

/**
 * The AI assistant: a side sheet on wide screens, full screen below 1024 px. Each question
 * is sent on its own; the conversation lives in this component only.
 */
export function AssistantPanel({ me }: { me: Me }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const nextId = useRef(1)
  // Set synchronously, so a second click before the next render (when isPending is still
  // false in the handler's closure) cannot send the same question again.
  const inFlight = useRef(false)
  const endRef = useRef<HTMLDivElement>(null)
  const ask = useMutation({ mutationFn: askAssistant })

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [turns])

  const tooLong = draft.length > MAX_QUESTION
  const canSend = draft.trim().length > 0 && !tooLong && !ask.isPending

  async function send(question: string) {
    if (inFlight.current) return
    inFlight.current = true
    const id = nextId.current++
    const update = (next: Turn) =>
      setTurns((all) => all.map((t) => (t.id === id ? next : t)))
    setTurns((all) => [...all, { id, question, state: 'pending' }])
    try {
      const res = await ask.mutateAsync(question)
      update(
        'answer' in res
          ? { id, question, state: 'answer', ...res }
          : { id, question, state: 'limit', message: res.message },
      )
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      update({ id, question, state: 'error', message })
    } finally {
      inFlight.current = false
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!canSend || inFlight.current) return
    const question = draft.trim()
    setDraft('')
    void send(question)
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button className="fixed right-4 bottom-4 z-40 h-11 rounded-full px-4 shadow-lg" />
        }
      >
        <SparklesIcon />
        Ask the assistant
      </SheetTrigger>
      <SheetContent
        side="right"
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:lg:w-[28rem]"
      >
        <SheetHeader className="border-b pr-12">
          <SheetTitle>Assistant</SheetTitle>
          <SheetDescription>
            Answers come from live data, read as {me.name}. It sees only what
            you can see.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {turns.length === 0 && (
            <div className="space-y-2">
              <p className="text-muted-foreground">Try asking:</p>
              <ul className="flex flex-col gap-2">
                {suggestedQuestions(me).map((q) => (
                  <li key={q}>
                    <Button
                      variant="outline"
                      className="h-auto w-full justify-start py-2 text-left whitespace-normal"
                      disabled={ask.isPending}
                      onClick={() => void send(q)}
                    >
                      {q}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ol aria-live="polite" className="space-y-4">
            {turns.map((t) => (
              <TurnView key={t.id} turn={t} />
            ))}
          </ol>
          <div ref={endRef} />
        </div>

        <form onSubmit={onSubmit} className="space-y-2 border-t p-4">
          <label htmlFor="assistant-question" className="sr-only">
            Your question
          </label>
          <textarea
            id="assistant-question"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                onSubmit(e)
              }
            }}
            placeholder="Ask about jobs, timesheets or approvals"
            aria-describedby="assistant-question-count"
            aria-invalid={tooLong || undefined}
            className="w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm"
          />
          <div className="flex items-center justify-between gap-2">
            <span
              id="assistant-question-count"
              className={cn(
                'text-xs text-muted-foreground tabular-nums',
                tooLong && 'text-destructive',
              )}
            >
              {draft.length}/{MAX_QUESTION}
            </span>
            <Button type="submit" disabled={!canSend}>
              Send
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
