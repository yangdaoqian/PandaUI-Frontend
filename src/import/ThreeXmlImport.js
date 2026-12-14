import { Matrix4 } from 'three'
import { openThreeXmlArchive } from './ThreeXmlArchive.mjs'
import { representationMeshes } from './ThreeXmlRep.mjs'

function xml (bytes) {
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('Invalid 3DXML metadata.')
  return doc
}

function placements (doc) {
  const structure = doc.querySelector('ProductStructure')
  if (!structure) throw new Error('Missing 3DXML product structure.')
  const parts = new Map(), children = new Map(), reps = new Map(), result = []
  for (const node of structure.children) {
    const id = node.getAttribute('id')
    if (node.localName === 'ReferenceRep') reps.set(id, node.getAttribute('associatedFile')?.replace(/^urn:3dxml:/i, ''))
    if (node.localName === 'Reference3D') parts.set(id, node.getAttribute('name') || id)
    if (!['InstanceRep', 'Instance3D'].includes(node.localName)) continue
    const parent = node.querySelector('IsAggregatedBy')?.textContent.trim()
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(node)
  }
  function visit (ref, world, names, ancestors) {
    if (ancestors.has(ref) || ancestors.size > 256) throw new Error('Cyclic or deeply nested 3DXML assembly.')
    ancestors.add(ref)
    for (const node of children.get(ref) || []) {
      const target = node.querySelector('IsInstanceOf')?.textContent.trim()
      const path = [...names, node.getAttribute('name') || parts.get(target) || target]
      const matrix = world.clone()
      const transform = node.querySelector('RelativeMatrix')
      if (transform) {
        const a = transform.textContent.trim().split(/\s+/).map(Number)
        if (a.length !== 12 || !a.every(Number.isFinite)) throw new Error('Invalid 3DXML instance matrix.')
        matrix.multiply(new Matrix4().fromArray([a[0], a[1], a[2], 0, a[3], a[4], a[5], 0, a[6], a[7], a[8], 0, a[9], a[10], a[11], 1]))
      }
      if (node.localName === 'InstanceRep') {
        result.push({ member: reps.get(target), path: names, matrix: matrix.toArray() })
      } else visit(target, matrix, path, ancestors)
    }
    ancestors.delete(ref)
  }
  const root = structure.getAttribute('root')
  visit(root, new Matrix4(), [parts.get(root) || 'Assembly'], new Set())
  return result
}

function combine (meshes) {
  const length = key => meshes.reduce((n, m) => n + (m[key]?.length || 0), 0)
  const positions = new Float32Array(length('positions')), indices = new Uint32Array(length('indices'))
  const wires = new Uint32Array(length('wires'))
  const byColor = new Map()
  const mixed = meshes.some(m => m.groups?.length)
  let p = 0, f = 0, e = 0
  for (const mesh of meshes) {
    positions.set(mesh.positions, p)
    if (mixed) {
      for (const g of mesh.groups || [{ color: mesh.color, start: 0, count: mesh.indices.length }]) {
        const key = g.color.join(',')
        if (!byColor.has(key)) byColor.set(key, { color: g.color, ranges: [] })
        byColor.get(key).ranges.push({ ids: mesh.indices.subarray(g.start, g.start + g.count), offset: p / 3 })
      }
    } else for (const i of mesh.indices) indices[f++] = p / 3 + i
    for (const i of mesh.wires || []) wires[e++] = p / 3 + i
    p += mesh.positions.length
  }
  const groups = [], materials = []
  for (const { color, ranges } of byColor.values()) {
    const start = f
    for (const { ids, offset } of ranges) for (const i of ids) indices[f++] = offset + i
    groups.push({ start, count: f - start, materialIndex: materials.length })
    materials.push(color)
  }
  return { positions, indices, wires, color: meshes[0].color, groups, materials }
}

function sourceWirePacket (packet, wires) {
  const { name, positions, indices, groups, materials, color } = packet
  const line = { kind: 'lines', name, positions, indices: wires, color, edgeLines: true, sharpEdge: true, meshEdgeTint: true }
  if (!groups?.length) return line

  // Only classify authored segments. At a two-color seam the first adjacent
  // face owns the line; a standalone polyline inherits the block color.
  const vertices = positions.length / 3
  const key = (a, b) => Math.min(a, b) * vertices + Math.max(a, b)
  const owners = new Map()
  for (let i = 0; i < wires.length; i += 2) owners.set(key(wires[i], wires[i + 1]), -1)
  for (const group of groups) {
    const end = group.start + group.count
    for (let i = group.start; i < end; i += 3) {
      for (let j = 0; j < 3; j++) {
        const edge = key(indices[i + j], indices[i + (j + 1) % 3])
        if (owners.get(edge) === -1) owners.set(edge, group.materialIndex)
      }
    }
  }
  const buckets = new Map()
  for (let i = 0; i < wires.length; i += 2) {
    const a = wires[i], b = wires[i + 1], owner = owners.get(key(a, b))
    if (!buckets.has(owner)) buckets.set(owner, [])
    buckets.get(owner).push(a, b)
  }
  line.groups = []
  line.materials = []
  let start = 0
  for (const [owner, ids] of buckets) {
    wires.set(ids, start)
    line.groups.push({ start, count: ids.length, materialIndex: line.materials.length })
    line.materials.push(materials[owner] || color)
    start += ids.length
  }
  return line
}

export default class ThreeXmlImport {
  controller = new AbortController()
  dispose () { this.controller.abort() }

  async run (file, { onHeader, onProgress, onRecord }) {
    const check = () => this.controller.signal.throwIfAborted()
    const read = await openThreeXmlArchive(file)
    const root = xml(await read('Manifest.xml')).querySelector('Root')?.textContent.trim()
    const parts = placements(xml(await read(root)))
    const warnings = []
    const stats = { meshes: 0, segments: 0, skipped: 0, missingWires: 0 }
    check()
    await onHeader(null, { format: '3dxml', layers: parts.map(p => ({ path: p.path.join('::') })) })
    let tick = performance.now()
    for (const [index, part] of parts.entries()) {
      check()
      let batch = [], bytes = 0, seq = 0
      const emit = async () => {
        if (!batch.length) return
        check()
        const { positions, indices, wires, color, groups, materials } = combine(batch)
        batch = []; bytes = 0
        const name = part.path.at(-1), id = '3dxml-' + index
        const packet = { kind: 'mesh', name, id: id + '-' + seq++, objectId: id, matrix: part.matrix,
          hierarchyPath: part.path, layerPath: part.path.join('::'), positions, indices, color, sourceMeshEdges: true }
        if (groups.length) Object.assign(packet, { groups, materials })
        if (!indices.length) {
          packet.kind = 'lines'
          packet.indices = wires
          packet.edgeLines = true
          packet.sharpEdge = true
        } else if (wires.length) packet.children = [sourceWirePacket(packet, wires)]
        await onRecord({ displayObject: packet })
      }
      let source
      try { source = await read(part.member) } catch (error) { warnings.push(String(error.message)); continue }
      check()
      if (source[0] !== 86) { warnings.push('Unsupported representation in ' + part.member); continue }
      for (const { mesh } of representationMeshes(source)) {
        check()
        if (mesh) {
          if (batch.length && (Boolean(batch[0].indices.length) !== Boolean(mesh.indices.length) || batch[0].color.join() !== mesh.color.join() || bytes >= 2 * 1024 * 1024)) await emit()
          batch.push(mesh)
          bytes += mesh.positions.byteLength + mesh.indices.byteLength + (mesh.wires?.byteLength || 0)
          stats.meshes++
          if (!mesh.wires) stats.missingWires++
          stats.segments += (mesh.wires?.length || 0) / 2
        } else stats.skipped++
        if (performance.now() - tick >= 32 || stats.meshes === 1) {
          await emit()
          onProgress?.({ phase: 'Reading 3DXML meshes and edges', processedObjects: index, totalObjects: parts.length, threeXml: { ...stats } })
          await new Promise(resolve => setTimeout(resolve, 0))
          tick = performance.now()
        }
      }
      await emit()
    }
    check()
    if (!stats.meshes) throw new Error('No readable 3DXML meshes. ' + warnings.slice(0, 3).join(' '))
    if (stats.skipped) warnings.push(stats.skipped + ' 3DXML candidate blocks could not be decoded.')
    if (stats.missingWires) warnings.push(stats.missingWires + ' mesh blocks had no readable source wire table.')
    onProgress?.({ phase: 'Complete', processedObjects: parts.length, totalObjects: parts.length, done: true, threeXml: stats, importWarnings: warnings })
  }
}
