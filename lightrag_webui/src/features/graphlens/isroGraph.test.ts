import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { capGraph, normalizeType, relationsOf, sourceFor, typeColor, type IsroGraph } from './isroGraph'
import { describeFailure } from './CompareView'

const node = (id: string, degree: number) => ({ id, type: 'Artifact', description: '', degree, files: [], excerpt: '' })
const link = (source: string, target: string) => ({ source, target, keywords: 'k', description: '', weight: 1 })

describe('capGraph', () => {
  test('keeps the best-connected nodes and only links between kept nodes', () => {
    const g = { nodes: [node('a', 1), node('b', 5), node('c', 3)], links: [link('a', 'b'), link('b', 'c')] }
    const capped = capGraph(g, 2)
    expect(capped.nodes.map((n) => n.id)).toEqual(['b', 'c'])
    expect(capped.links.map((l) => `${l.source}-${l.target}`)).toEqual(['b-c'])
    expect(capGraph(g, 3).nodes.length).toBe(3)
  })
})

describe('entity types', () => {
  test('case and aliases map to one colour; unknown types get the neutral fallback', () => {
    expect(normalizeType('NaturalObject')).toBe('naturalobject')
    expect(normalizeType('Spacecraft')).toBe('artifact')
    expect(normalizeType('')).toBe('other')
    expect(typeColor('ARTIFACT', true)).toBe(typeColor('artifact', true))
    expect(typeColor('artifact', true)).not.toBe(typeColor('artifact', false))
    expect(typeColor('something-new', true)).toBe(typeColor('other', true))
    expect(typeColor('something-new', true)).not.toBe(typeColor('artifact', true))
  })
})

test('relationsOf points every relation at the other end', () => {
  const rels = relationsOf({ links: [link('a', 'b'), link('c', 'a'), link('b', 'c')] }, 'a')
  expect(rels.map((r) => [r.other, r.outgoing])).toEqual([['b', true], ['c', false]])
})

test('sourceFor matches a chunk path by full path or file name', () => {
  const sources = { 'PSLV.txt': { title: 'PSLV', url: 'https://en.wikipedia.org/wiki/PSLV' } }
  expect(sourceFor(sources, 'inputs/PSLV.txt')?.title).toBe('PSLV')
  expect(sourceFor(sources, 'other.txt')).toBe(null)
})

test('describeFailure tells quota, server and network failures apart', () => {
  expect(describeFailure(Object.assign(new Error(), { status: 429, data: { detail: 'Limit of 20 reached' } }))).toEqual({
    kind: 'quota',
    message: 'Limit of 20 reached'
  })
  expect(describeFailure(Object.assign(new Error(), { status: 502 })).kind).toBe('server')
  expect(describeFailure(new Error('Network Error')).kind).toBe('network')
})

test('the shipped public/graph/isro-graph.json is self-consistent', () => {
  const g: IsroGraph = JSON.parse(readFileSync(join(import.meta.dir, '../../../public/graph/isro-graph.json'), 'utf8'))
  const ids = new Set(g.nodes.map((n) => n.id))
  expect(ids.size).toBe(g.nodes.length)
  expect(g.meta.nodes).toBe(g.nodes.length)
  expect(g.meta.links).toBe(g.links.length)
  const dangling = g.links.filter((l) => !ids.has(l.source) || !ids.has(l.target))
  expect(dangling.length).toBe(0)
  const unknownFiles = g.nodes.flatMap((n) => n.files).filter((f) => !g.sources[f])
  expect(unknownFiles).toEqual([])
})
