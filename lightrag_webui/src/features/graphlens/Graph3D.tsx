import { useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph3D, { type ForceGraphMethods } from 'react-force-graph-3d'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { Color, LinearSRGBColorSpace, Vector2 } from 'three'
import type { GraphLink, GraphNode } from './isroGraph'
import { typeColor } from './isroGraph'

export type GraphViewProps = {
  nodes: GraphNode[]
  links: GraphLink[]
  isDark: boolean
  selectedId: string | null
  /** A new object each time the camera should travel to `id`. */
  flyTo: { id: string } | null
  active: boolean
  onSelect: (id: string) => void
}

// The hover tooltip is set as innerHTML by the library: entity names come
// from LLM extraction, so they are escaped before they get there.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// The bloom composer (dark mode only) sRGB-encodes the frame a second time,
// which washes the sky grey; a pre-linearised background comes out as specified.
// Node colours are left as they are: the extra lift reads as glow.
const lin = (hex: string) => `#${new Color(hex).getHexString(LinearSRGBColorSpace)}`

const BG = { dark: '#080c16', light: '#f8f9fb' }
const EDGE = { dark: '#7cc9e6', light: '#0f5f86' }
const HOT = { dark: '#ff9933', light: '#c2570c' }

export default function Graph3D({ nodes, links, isDark, selectedId, flyTo, active, onSelect }: GraphViewProps) {
  const fgRef = useRef<ForceGraphMethods<any, any> | undefined>(undefined)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const fittedRef = useRef(false)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width: Math.round(width), height: Math.round(height) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The library mutates what it is given (positions, link endpoints): hand it copies.
  const data = useMemo(
    () => ({ nodes: nodes.map((n) => ({ ...n })), links: links.map((l) => ({ ...l })) }),
    [nodes, links]
  )

  const ready = size.width > 0 && size.height > 0

  // Bloom only on the dark sky; on paper it just washes colours out.
  useEffect(() => {
    const fg = fgRef.current
    if (!ready || !fg || !isDark) return
    const composer = fg.postProcessingComposer()
    const bloom = new UnrealBloomPass(new Vector2(size.width, size.height), 0.8, 0.3, 0.2)
    composer.addPass(bloom)
    return () => {
      composer.removePass(bloom)
      bloom.dispose()
    }
  }, [ready, isDark, size.width, size.height])

  // Stop the render loop while another tab is showing.
  useEffect(() => {
    const fg = fgRef.current
    if (!ready || !fg) return
    if (active) fg.resumeAnimation()
    else fg.pauseAnimation()
  }, [active, ready])

  useEffect(() => {
    const fg = fgRef.current
    if (!flyTo || !fg) return
    const node = data.nodes.find((n) => n.id === flyTo.id) as any
    if (!node || node.x === undefined) return
    const r = 1 + 220 / Math.max(1, Math.hypot(node.x, node.y, node.z))
    fg.cameraPosition({ x: node.x * r, y: node.y * r, z: node.z * r }, node, 1200)
  }, [flyTo, data])

  const touches = (l: any) =>
    selectedId !== null && ((l.source?.id ?? l.source) === selectedId || (l.target?.id ?? l.target) === selectedId)
  const mode = isDark ? 'dark' : 'light'

  return (
    <div ref={wrapRef} className="h-full w-full">
      {ready && (
        <ForceGraph3D
          ref={fgRef}
          width={size.width}
          height={size.height}
          graphData={data}
          backgroundColor={isDark ? lin(BG.dark) : BG.light}
          showNavInfo={false}
          enableNodeDrag={false}
          nodeId="id"
          nodeRelSize={3}
          nodeResolution={12}
          nodeOpacity={0.95}
          nodeVal={(n: any) => (1 + n.degree * 0.7) * (n.id === selectedId ? 2.2 : 1)}
          nodeColor={(n: any) => (n.id === selectedId ? HOT[mode] : typeColor(n.type, isDark))}
          nodeLabel={(n: any) => `<b>${esc(n.id)}</b>`}
          linkColor={(l: any) => (touches(l) ? HOT[mode] : EDGE[mode])}
          linkOpacity={isDark ? 0.3 : 0.45}
          linkWidth={(l: any) => (touches(l) ? 0.9 : 0)}
          onNodeClick={(n: any) => onSelect(n.id)}
          onEngineStop={() => {
            // Frame the settled graph once; later stops (after a fly-to) keep the user's view.
            if (fittedRef.current) return
            fittedRef.current = true
            fgRef.current?.zoomToFit(600, 30)
          }}
        />
      )}
    </div>
  )
}
