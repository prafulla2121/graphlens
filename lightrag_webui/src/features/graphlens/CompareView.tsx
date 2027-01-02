import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ExternalLinkIcon, Loader2Icon } from 'lucide-react'
import Button from '@/components/ui/Button'
import Textarea from '@/components/ui/Textarea'
import { compareQuery, type CompareResponse, type CompareSide, type HttpRequestError } from '@/api/lightrag'
import { SiteInfo } from '@/lib/constants'
import { loadIsroGraph, sourceFor, type GraphSource } from './isroGraph'

const EXAMPLES = [
  'Which launch vehicle carried the mission that landed near the lunar south pole, and from which launch site?',
  'How are Vikram Sarabhai and the Chandrayaan-3 lander connected?',
  'Which ISRO missions used the PSLV, and what did each study?',
  'Which ISRO chairman led the agency when India first reached Mars orbit, and which rocket launched that mission?',
  'What did the Chandrayaan-1 instrument supplied by NASA find, and where?'
]
const EVAL_URL = 'https://github.com/prafulla2121/graphlens#eval-results'

type Failure = { kind: 'quota' | 'server' | 'network'; message: string }

/** Turns an API failure into what the reader should do next. Exported for tests. */
// eslint-disable-next-line react-refresh/only-export-components
export function describeFailure(err: unknown): Failure {
  const e = err as HttpRequestError
  if (e?.status === 429) {
    const detail = (e.data as { detail?: unknown } | undefined)?.detail
    return {
      kind: 'quota',
      message: typeof detail === 'string' && detail ? detail : 'The daily comparison limit for your network is used up. Come back tomorrow.'
    }
  }
  if (typeof e?.status === 'number') {
    return { kind: 'server', message: `The server could not answer (HTTP ${e.status}). Try again.` }
  }
  return {
    kind: 'network',
    message: 'Could not reach the GraphLens server. It sleeps when idle and takes about 30 to 60 seconds to wake up. Try again in a moment.'
  }
}

export default function CompareView() {
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<CompareResponse | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [quota, setQuota] = useState<CompareResponse['quota'] | null>(null)
  const [busySince, setBusySince] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  const [sources, setSources] = useState<Record<string, GraphSource>>()
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    loadIsroGraph().then((g) => setSources(g.sources), () => {})
    return () => abortRef.current?.abort()
  }, [])

  // Elapsed-time counter while waiting: a cold start can take a minute.
  useEffect(() => {
    if (busySince === null) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [busySince])

  const run = async (q: string) => {
    const query = q.trim()
    if (!query || busySince !== null) return
    abortRef.current = new AbortController()
    setFailure(null)
    setBusySince(Date.now())
    setNow(Date.now())
    try {
      const data = await compareQuery(query, abortRef.current.signal)
      setResult(data)
      if (data.quota) setQuota(data.quota)
    } catch (err) {
      if (abortRef.current?.signal.aborted) return
      const f = describeFailure(err)
      setFailure(f)
      if (f.kind === 'quota') setQuota((prev) => ({ limit: prev?.limit ?? 0, remaining: 0 }))
    } finally {
      setBusySince(null)
    }
  }

  const submit = (e: { preventDefault: () => void }) => {
    e.preventDefault()
    void run(question)
  }
  const busy = busySince !== null

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-6 md:py-10">
        <h1 className="font-display text-3xl leading-tight font-semibold tracking-tight md:text-4xl">Normal RAG vs Graph RAG</h1>
        <p className="text-muted-foreground mt-2 max-w-[68ch] text-sm leading-relaxed">
          Ask one question. It goes to plain vector retrieval and to graph-plus-vector retrieval over the same 20 ISRO
          articles, and you see both answers with the context each one used. Multi-hop questions are where the
          difference shows.{' '}
          <a href={EVAL_URL} target="_blank" rel="noopener noreferrer" className="text-signal underline underline-offset-2">
            See the eval results
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          .
        </p>

        <form onSubmit={submit} className="mt-6">
          <label htmlFor="compare-question" className="text-sm font-medium">
            Your question
          </label>
          <Textarea
            id="compare-question"
            className="mt-1 min-h-20 text-base"
            maxLength={500}
            value={question}
            placeholder="e.g. Which rocket launched the mission that studied the Sun from L1?"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e)
            }}
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || !question.trim()}>
              {busy && <Loader2Icon className="animate-spin" aria-hidden="true" />}
              {busy ? 'Comparing…' : 'Compare answers'}
            </Button>
            {quota && (
              <span className="text-muted-foreground text-sm">
                {quota.limit ? `${quota.remaining} of ${quota.limit} comparisons left today` : `${quota.remaining} comparisons left today`}
              </span>
            )}
          </div>
        </form>

        <div aria-live="polite" className="mt-6">
          {busy && (
            <p className="text-muted-foreground text-sm">
              Running both retrievals… {Math.max(0, Math.round((now - (busySince ?? now)) / 1000))} s
              {now - (busySince ?? now) > 15000 && ' (the server may be waking up; this can take a minute)'}
            </p>
          )}
          {failure && (
            <div role="alert" className="border-destructive/50 rounded-md border p-4 text-sm">
              <p>{failure.message}</p>
              {failure.kind !== 'quota' && (
                <Button className="mt-3" size="sm" variant="outline" onClick={() => void run(question)} disabled={!question.trim()}>
                  Try again
                </Button>
              )}
            </div>
          )}
        </div>

        {result && !busy && (
          <section aria-label="Answers" className="mt-6">
            <p className="text-muted-foreground text-sm">
              Answers for: <span className="text-foreground">{result.query}</span>
            </p>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              {result.results.map((side) => (
                <Answer key={side.mode} side={side} sources={sources} />
              ))}
            </div>
          </section>
        )}

        <div className="mt-6">
          <p className="text-muted-foreground text-xs">Try a multi-hop question</p>
          <ul className="mt-1.5 flex flex-wrap gap-2">
            {EXAMPLES.map((q) => (
              <li key={q}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setQuestion(q)
                    void run(q)
                  }}
                  className="hover:border-primary focus-visible:ring-ring rounded-md border px-3 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
                >
                  {q}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-muted-foreground mt-10 text-xs">
          <a href={SiteInfo.upstream} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
            Made by Prafulla Purohit
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      </div>
    </div>
  )
}

function Answer({ side, sources }: { side: CompareSide; sources?: Record<string, GraphSource> }) {
  const ctx = side.context ?? {}
  const chunks = ctx.chunks ?? []
  const entities = ctx.entities ?? []
  const rels = ctx.relationships ?? []
  const graphMode = side.mode !== 'naive'
  const tokens = side.tokens?.total

  return (
    <article className="bg-card flex min-w-0 flex-col rounded-lg border p-4" aria-labelledby={`answer-${side.mode}`}>
      <h2 id={`answer-${side.mode}`} className={`font-display text-xl font-semibold ${graphMode ? 'text-primary' : ''}`}>
        {side.label}
      </h2>
      <dl className="text-muted-foreground mt-1 flex gap-4 text-xs tabular-nums">
        <div className="flex gap-1">
          <dt>Latency</dt>
          <dd className="text-foreground">{(side.latency_ms / 1000).toFixed(1)} s</dd>
        </div>
        {tokens !== undefined && (
          <div className="flex gap-1">
            <dt>Tokens</dt>
            <dd className="text-foreground">{tokens.toLocaleString()}</dd>
          </div>
        )}
      </dl>
      <div className="prose prose-sm dark:prose-invert mt-3 max-w-none break-words">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{side.answer || '_No answer returned._'}</ReactMarkdown>
      </div>

      <details className="mt-4 border-t pt-3 text-sm">
        <summary className="focus-visible:ring-ring cursor-pointer rounded font-medium focus-visible:ring-2 focus-visible:outline-none">
          Retrieved context ({chunks.length} chunks{graphMode ? `, ${entities.length} entities, ${rels.length} relations` : ''})
        </summary>
        {!graphMode && <p className="text-muted-foreground mt-2">Vector RAG retrieves text chunks only, so there are no entities or relations.</p>}

        {chunks.length > 0 && <h3 className="mt-3 font-semibold">Text chunks</h3>}
        <ol className="mt-1 space-y-3">
          {chunks.map((c, i) => {
            const src = c.file_path ? sourceFor(sources, c.file_path) : null
            return (
              <li key={i}>
                <p className="text-muted-foreground text-xs">
                  {src ? (
                    <a href={src.url} target="_blank" rel="noopener noreferrer" className="text-signal inline-flex items-center gap-1 underline underline-offset-2">
                      {src.title}
                      <ExternalLinkIcon className="size-3" aria-hidden="true" />
                      <span className="sr-only">(Wikipedia, opens in a new tab)</span>
                    </a>
                  ) : (
                    c.file_path || 'Unknown source'
                  )}
                </p>
                <p className="mt-0.5 leading-relaxed whitespace-pre-wrap">{c.content.length > 600 ? `${c.content.slice(0, 600)}…` : c.content}</p>
              </li>
            )
          })}
        </ol>

        {graphMode && entities.length > 0 && (
          <>
            <h3 className="mt-4 font-semibold">Entities</h3>
            <ul className="mt-1 space-y-1">
              {entities.map((e, i) => (
                <li key={i}>
                  <span className="font-medium">{e.entity_name}</span>
                  {e.entity_type && <span className="text-muted-foreground"> ({e.entity_type})</span>}
                  {e.description && <span className="text-muted-foreground">: {e.description.slice(0, 200)}{e.description.length > 200 ? '…' : ''}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        {graphMode && rels.length > 0 && (
          <>
            <h3 className="mt-4 font-semibold">Relations</h3>
            <ul className="mt-1 space-y-1">
              {rels.map((r, i) => (
                <li key={i}>
                  <span className="font-medium">{r.src_id}</span> to <span className="font-medium">{r.tgt_id}</span>
                  {r.keywords && <span className="text-muted-foreground">: {r.keywords}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </details>
    </article>
  )
}
