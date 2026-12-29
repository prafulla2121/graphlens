import { useMemo } from 'react'
import Graph from 'graphology'
import { circular } from 'graphology-layout'
import forceAtlas2 from 'graphology-layout-forceatlas2'
import type { GraphViewProps } from './Graph3D'
import { typeColor } from './isroGraph'

/**
 * Still 2D map for reduced motion (and the fallback when WebGL fails): the
 * force layout runs to completion synchronously, then nothing moves.
 * Keyboard users pick entities from the list beside it.
 */
export default function StaticGraph({ nodes, links, isDark, selectedId, onSelect }: GraphViewProps) {
  const layout = useMemo(() => {
    const g = new Graph({ multi: true })
    nodes.forEach((n) => g.addNode(n.id, { size: 1 + n.degree }))
    links.forEach((l) => g.addEdge(l.source, l.target))
    circular.assign(g)
    forceAtlas2.assign(g, { iterations: 400, settings: { ...forceAtlas2.inferSettings(g), barnesHutOptimize: false } })
    const pos = new Map<string, { x: number; y: number }>()
    g.forEachNode((id, a) => pos.set(id, { x: a.x, y: a.y }))
    const xs = [...pos.values()].map((p) => p.x)
    const ys = [...pos.values()].map((p) => p.y)
    const pad = 40
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    // Normalise into a 1000-wide box so stroke and text sizes stay sane.
    const scale = 1000 / Math.max(1, maxX - minX, maxY - minY)
    pos.forEach((p, id) => pos.set(id, { x: (p.x - minX) * scale + pad, y: (p.y - minY) * scale + pad }))
    return { pos, w: (maxX - minX) * scale + pad * 2, h: (maxY - minY) * scale + pad * 2 }
  }, [nodes, links])

  // Label only the hubs so the still map stays readable.
  const labelled = useMemo(
    () => new Set([...nodes].sort((a, b) => b.degree - a.degree).slice(0, 14).map((n) => n.id)),
    [nodes]
  )
  const edge = isDark ? '#7cc9e6' : '#0f5f86'
  const hot = isDark ? '#ff9933' : '#c2570c'

  return (
    <svg
      viewBox={`0 0 ${layout.w} ${layout.h}`}
      className="h-full w-full"
      role="img"
      aria-label={`Still map of ${nodes.length} entities and ${links.length} relations. Use the entity list to open one.`}
    >
      <g strokeOpacity={isDark ? 0.35 : 0.4}>
        {links.map((l, i) => {
          const a = layout.pos.get(l.source)
          const b = layout.pos.get(l.target)
          if (!a || !b) return null
          const on = selectedId !== null && (l.source === selectedId || l.target === selectedId)
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={on ? hot : edge} strokeWidth={on ? 3 : 1.2} />
        })}
      </g>
      {nodes.map((n) => {
        const p = layout.pos.get(n.id)
        if (!p) return null
        const r = 5 + Math.sqrt(n.degree) * 3
        return (
          <g key={n.id} onClick={() => onSelect(n.id)} className="cursor-pointer">
            <title>{n.id}</title>
            <circle cx={p.x} cy={p.y} r={n.id === selectedId ? r * 1.6 : r} fill={n.id === selectedId ? hot : typeColor(n.type, isDark)} />
            {labelled.has(n.id) && (
              <text x={p.x} y={p.y - r - 6} textAnchor="middle" fontSize={24} className="fill-foreground">
                {n.id}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
