import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ErrorBoundary } from 'react-error-boundary'
import { ArrowRightIcon, ExternalLinkIcon, ListIcon, SearchIcon, XIcon } from 'lucide-react'
import Button from '@/components/ui/Button'
import Input from '@/components/ui/Input'
import useIsDarkMode from '@/hooks/useIsDarkMode'
import { useSettingsStore } from '@/stores/settings'
import { cn } from '@/lib/utils'
import { SiteInfo } from '@/lib/constants'
import {
  capGraph,
  loadIsroGraph,
  normalizeType,
  relationsOf,
  sourceFor,
  typeColor,
  typeLabel,
  type IsroGraph
} from './isroGraph'

const Graph3D = lazy(() => import('./Graph3D'))
const StaticGraph = lazy(() => import('./StaticGraph'))

function useMedia(query: string): boolean {
  const subscribe = useCallback((cb: () => void) => {
    const mql = window.matchMedia(query)
    mql.addEventListener('change', cb)
    return () => mql.removeEventListener('change', cb)
  }, [query])
  const get = useCallback(() => window.matchMedia(query).matches, [query])
  return useSyncExternalStore(subscribe, get, get)
}

export default function ExploreView() {
  const [graph, setGraph] = useState<IsroGraph | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [listOpen, setListOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [flyTo, setFlyTo] = useState<{ id: string } | null>(null)
  const [showAll, setShowAll] = useState(false)
  const isDark = useIsDarkMode()
  const reducedMotion = useMedia('(prefers-reduced-motion: reduce)')
  const small = useMedia('(max-width: 640px)')
  const active = useSettingsStore.use.currentTab() === 'explore'
  const headingRef = useRef<HTMLHeadingElement>(null)

  const fetchGraph = useCallback(() => {
    loadIsroGraph().then(setGraph, (err) => setLoadError(String(err?.message ?? err)))
  }, [])
  useEffect(fetchGraph, [fetchGraph])
  const retry = () => {
    setLoadError(null)
    fetchGraph()
  }

  const cap = small ? 150 : 400
  const shown = useMemo(
    () => (graph ? (showAll ? graph : capGraph(graph, cap)) : { nodes: [], links: [] }),
    [graph, showAll, cap]
  )
  const byId = useMemo(() => new Map(graph?.nodes.map((n) => [n.id, n])), [graph])
  const selected = selectedId ? byId.get(selectedId) : undefined

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = [...(graph?.nodes ?? [])].sort((a, b) => b.degree - a.degree)
    return q ? list.filter((n) => n.id.toLowerCase().includes(q) || n.type.toLowerCase().includes(q)) : list
  }, [graph, query])

  // Legend: one entry per type present, labelled from the first raw spelling seen.
  const legend = useMemo(() => {
    const seen = new Map<string, string>()
    shown.nodes.forEach((n) => {
      const key = normalizeType(n.type)
      if (!seen.has(key)) seen.set(key, n.type)
    })
    return [...seen.entries()]
  }, [shown])

  const open = useCallback(
    (id: string) => {
      if (!byId.has(id)) return
      // An entity hidden by the node cap is shown by lifting the cap.
      if (!shown.nodes.some((n) => n.id === id)) setShowAll(true)
      setSelectedId(id)
      setFlyTo({ id })
      if (small) setListOpen(false)
    },
    [byId, shown, small]
  )

  useEffect(() => {
    if (selectedId) headingRef.current?.focus({ preventScroll: true })
  }, [selectedId])

  const goCompare = () => useSettingsStore.getState().setCurrentTab('compare')
  const viewProps = { nodes: shown.nodes, links: shown.links, isDark, selectedId, flyTo, active, onSelect: open }
  const still = reducedMotion ? <StaticGraph {...viewProps} /> : null
  const loading = <p className="text-muted-foreground p-6 text-sm">Loading the ISRO graph…</p>

  return (
    <div className="bg-background relative flex h-full w-full flex-col overflow-hidden md:flex-row">
      {/* Rail: pitch, search, entity list. */}
      <section
        aria-label="Entities"
        className="bg-background/90 z-10 flex shrink-0 flex-col gap-3 border-b p-4 backdrop-blur md:h-full md:w-80 md:border-r md:border-b-0"
      >
        <div>
          <h1 className="font-display text-2xl leading-[1.05] font-semibold tracking-tight md:text-[1.75rem]">
            Ask questions over a knowledge graph of ISRO missions — and see when graph retrieval beats plain RAG
          </h1>
          {graph && (
            <p className="text-muted-foreground mt-2 text-sm">
              {graph.meta.nodes} entities and {graph.meta.links} relations from {Object.keys(graph.sources).length}{' '}
              Wikipedia articles{graph.meta.fixture ? ' (sample data)' : ''}.
            </p>
          )}
          <Button className="mt-3" size="sm" onClick={goCompare}>
            Compare Normal RAG and Graph RAG
            <ArrowRightIcon aria-hidden="true" />
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative grow">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" aria-hidden="true" />
            <Input
              type="search"
              aria-label="Find an entity"
              aria-controls="entity-list"
              placeholder="Find an entity, e.g. LVM3"
              className="h-9 w-full pl-8"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setListOpen(true)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches[0]) open(matches[0].id)
              }}
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            className="md:hidden"
            aria-expanded={listOpen}
            aria-controls="entity-list"
            onClick={() => setListOpen((v) => !v)}
          >
            <ListIcon aria-hidden="true" />
            List
          </Button>
        </div>

        <div className={cn(listOpen ? 'flex' : 'hidden', 'max-h-[40dvh] min-h-0 grow flex-col md:flex md:max-h-none')}>
          <p className="text-muted-foreground mb-1 text-xs" role="status">
            {graph ? `${matches.length} of ${graph.nodes.length} entities` : ''}
          </p>
          <ul id="entity-list" className="-mx-1 min-h-0 grow overflow-y-auto px-1">
            {matches.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => open(n.id)}
                  aria-current={n.id === selectedId ? 'true' : undefined}
                  className={cn(
                    'hover:bg-accent focus-visible:ring-ring flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:outline-none',
                    n.id === selectedId && 'bg-accent font-medium'
                  )}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: typeColor(n.type, isDark) }} aria-hidden="true" />
                  <span className="grow truncate">{n.id}</span>
                  <span className="text-muted-foreground shrink-0 text-xs">{typeLabel(n.type)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-muted-foreground hidden text-xs md:block">
          <a href={SiteInfo.upstream} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
            Made by Prafulla Purohit
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      </section>

      {/* Canvas. */}
      <div className="relative min-h-0 grow">
        {loadError ? (
          <div className="p-6 text-sm" role="alert">
            <p>Could not load the graph file ({loadError}).</p>
            <Button className="mt-3" size="sm" variant="outline" onClick={retry}>Try again</Button>
          </div>
        ) : !graph ? (
          loading
        ) : (
          <Suspense fallback={loading}>
            {still ?? (
              // No WebGL (or a GPU error): fall back to the still map.
              <ErrorBoundary fallback={<StaticGraph {...viewProps} />}>
                <Graph3D {...viewProps} />
              </ErrorBoundary>
            )}
          </Suspense>
        )}

        {graph && (
          <div className="pointer-events-none absolute right-32 bottom-3 left-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {legend.map(([key, raw]) => (
              <span key={key} className="bg-background/80 flex items-center gap-1.5 rounded px-1.5 py-0.5">
                <span className="size-2.5 rounded-full" style={{ background: typeColor(raw, isDark) }} aria-hidden="true" />
                {typeLabel(raw)}
              </span>
            ))}
            {graph.nodes.length > cap && (
              <span className="bg-background/80 pointer-events-auto flex items-center gap-2 rounded px-1.5 py-0.5">
                {showAll ? `All ${graph.nodes.length} entities` : `Top ${cap} of ${graph.nodes.length} entities`}
                <button type="button" className="text-signal underline focus-visible:ring-ring rounded focus-visible:ring-2 focus-visible:outline-none" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? 'Show fewer' : 'Show all'}
                </button>
              </span>
            )}
            {reducedMotion && <span className="bg-background/80 rounded px-1.5 py-0.5">Reduced motion: still map</span>}
          </div>
        )}
      </div>

      {/* Details: right panel on desktop, bottom sheet on phones. */}
      {selected && graph && (
        <aside
          aria-labelledby="entity-heading"
          onKeyDown={(e) => e.key === 'Escape' && setSelectedId(null)}
          className="bg-card absolute inset-x-0 bottom-0 z-20 max-h-[60%] overflow-y-auto rounded-t-xl border-t p-4 shadow-lg md:inset-y-0 md:right-0 md:left-auto md:max-h-none md:w-96 md:rounded-none md:border-t-0 md:border-l"
        >
          <div className="flex items-start gap-2">
            <div className="grow">
              <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                <span className="size-2.5 rounded-full" style={{ background: typeColor(selected.type, isDark) }} aria-hidden="true" />
                {typeLabel(selected.type)}
              </p>
              <h2 id="entity-heading" ref={headingRef} tabIndex={-1} className="font-display text-2xl leading-tight font-semibold focus:outline-none">
                {selected.id}
              </h2>
            </div>
            <Button variant="ghost" size="icon" aria-label="Close details" onClick={() => setSelectedId(null)}>
              <XIcon aria-hidden="true" />
            </Button>
          </div>
          <p className="mt-2 text-sm leading-relaxed">{selected.description}</p>

          <Relations graph={graph} id={selected.id} onOpen={open} />

          {selected.excerpt && (
            <>
              <h3 className="mt-5 text-sm font-semibold">Source excerpt</h3>
              <blockquote className="text-muted-foreground mt-1 border-l-2 border-primary pl-3 text-sm leading-relaxed">
                {selected.excerpt}
              </blockquote>
            </>
          )}

          {selected.files.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-semibold">Source articles</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {selected.files.map((f) => {
                  const src = sourceFor(graph.sources, f)
                  return (
                    <li key={f}>
                      {src ? (
                        <a href={src.url} target="_blank" rel="noopener noreferrer" className="text-signal inline-flex items-center gap-1 underline underline-offset-2">
                          {src.title}
                          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                          <span className="sr-only">(Wikipedia, opens in a new tab)</span>
                        </a>
                      ) : (
                        f
                      )}
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </aside>
      )}
    </div>
  )
}

function Relations({ graph, id, onOpen }: { graph: IsroGraph; id: string; onOpen: (id: string) => void }) {
  const rels = relationsOf(graph, id)
  if (rels.length === 0) return null
  const linkBtn = (other: string) => (
    <button type="button" onClick={() => onOpen(other)} className="text-signal rounded font-medium underline underline-offset-2 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none">
      {other}
    </button>
  )
  return (
    <>
      <h3 className="mt-5 text-sm font-semibold">Relations ({rels.length})</h3>
      <ul className="mt-1 space-y-1.5 text-sm">
        {rels.map(({ other, link, outgoing }, i) => (
          <li key={i} title={link.description}>
            {outgoing ? <>{link.keywords} {linkBtn(other)}</> : <>{linkBtn(other)} {link.keywords} this</>}
          </li>
        ))}
      </ul>
    </>
  )
}
