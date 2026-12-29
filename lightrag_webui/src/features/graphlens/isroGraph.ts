/**
 * The static ISRO knowledge graph behind the Explore tab and the source links
 * in Compare. It is a plain file next to index.html (public/graph/), so the
 * hero works while the API server is asleep.
 */

export type GraphSource = { title: string; url: string }
export type GraphNode = {
  id: string
  type: string
  description: string
  degree: number
  files: string[]
  excerpt: string
}
export type GraphLink = {
  source: string
  target: string
  keywords: string
  description: string
  weight: number
}
export type IsroGraph = {
  meta: { generated_at: string; nodes: number; links: number; fixture?: boolean }
  sources: Record<string, GraphSource>
  nodes: GraphNode[]
  links: GraphLink[]
}

let graphPromise: Promise<IsroGraph> | null = null

/** Fetch once per page load; a failed fetch is not cached so a retry can succeed. */
export function loadIsroGraph(): Promise<IsroGraph> {
  graphPromise ??= fetch('graph/isro-graph.json')
    .then((res) => {
      if (!res.ok) throw new Error(`graph/isro-graph.json: HTTP ${res.status}`)
      return res.json() as Promise<IsroGraph>
    })
    .catch((err) => {
      graphPromise = null
      throw err
    })
  return graphPromise
}

// [dark, light] per entity type. Dark values glow on deep-space ink; light
// values are darkened to keep 3:1 against the paper background.
const TYPE_COLORS: Record<string, [string, string]> = {
  artifact: ['#ff9933', '#c2570c'],
  organization: ['#5cc8e8', '#0e7490'],
  person: ['#f4d35e', '#a16207'],
  location: ['#7bd389', '#15803d'],
  event: ['#ff6b6b', '#b91c1c'],
  naturalobject: ['#c9d3e3', '#475569'],
  concept: ['#c3a6ff', '#6d28d9'],
  method: ['#f09bd8', '#a21caf'],
  content: ['#e0b07a', '#92400e'],
  data: ['#8fa8ff', '#1d4ed8']
}
// Domain words an export may use instead of LightRAG's default types.
const TYPE_ALIASES: Record<string, string> = {
  spacecraft: 'artifact',
  launchvehicle: 'artifact',
  rocket: 'artifact',
  instrument: 'artifact',
  satellite: 'artifact',
  mission: 'event',
  geo: 'location',
  place: 'location',
  organisation: 'organization'
}
const FALLBACK: [string, string] = ['#9aa3b2', '#5b6474']

export function normalizeType(type: string | undefined | null): string {
  const key = (type ?? '').toLowerCase().replace(/[^a-z]/g, '')
  return TYPE_ALIASES[key] ?? (key || 'other')
}

export function typeColor(type: string, isDark: boolean): string {
  const pair = TYPE_COLORS[normalizeType(type)] ?? FALLBACK
  return isDark ? pair[0] : pair[1]
}

/** Human label for a type key: "naturalobject" -> "Natural object". */
export function typeLabel(type: string): string {
  const raw = (type ?? '').trim()
  const spaced = raw.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() || 'other'
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/**
 * Keep the `limit` best-connected nodes and the links between them, so a
 * phone does not have to simulate the whole graph. Order of ties is stable.
 */
export function capGraph(graph: Pick<IsroGraph, 'nodes' | 'links'>, limit: number) {
  if (graph.nodes.length <= limit) return { nodes: graph.nodes, links: graph.links }
  const nodes = [...graph.nodes].sort((a, b) => b.degree - a.degree).slice(0, limit)
  const keep = new Set(nodes.map((n) => n.id))
  return { nodes, links: graph.links.filter((l) => keep.has(l.source) && keep.has(l.target)) }
}

/** The relations of one node, each pointing at the other end. */
export function relationsOf(graph: Pick<IsroGraph, 'links'>, id: string) {
  return graph.links.flatMap((l) =>
    l.source === id
      ? [{ other: l.target, link: l, outgoing: true }]
      : l.target === id
        ? [{ other: l.source, link: l, outgoing: false }]
        : []
  )
}

/** Article title + Wikipedia URL for a chunk's file path, when the graph knows it. */
export function sourceFor(sources: Record<string, GraphSource> | undefined, filePath: string) {
  if (!sources || !filePath) return null
  const name = filePath.split(/[\\/]/).pop() ?? filePath
  return sources[filePath] ?? sources[name] ?? null
}
