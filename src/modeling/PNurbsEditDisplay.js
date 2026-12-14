import * as THREE from 'three'

export function curvatureCombLines (analysis) {
  if (analysis?.unavailable?.length) console.warn('PNurbs curvature unavailable on edges', analysis.unavailable)
  if (!analysis?.positions?.length) return null
  const buffer = new THREE.BufferGeometry()
  buffer.setAttribute('position', new THREE.BufferAttribute(analysis.positions, 3))
  const lines = new THREE.LineSegments(buffer, new THREE.LineBasicMaterial({ color: 0x00cba4, toneMapped: false }))
  lines.position.fromArray(analysis.origin)
  lines.userData.pnurbsCurvatureComb = true
  lines.userData.nonselectable = true
  lines.raycast = () => {}
  return lines
}

const pairKey = (a, b) => a < b ? a + ',' + b : b + ',' + a

// Match each editable component to the samples already used by the viewport.
// The cache belongs to the current session and is invalidated by replacing the wire.
export function smoothEditDisplay (session) {
  const { root, data } = session
  // Coincident but unwelded chart edges can occupy the same coordinates.
  // The archived cage provides their distinct faces and endpoints directly.
  if (data.container === 'pnurbs-corner-weld') return null
  const patch = !!data.gripOwner || data.container === 'pnurbs-faces' || (data.container === 'pnurbs-ring' && session.mode === 'edges')
  if (!patch && (data.kind !== 'pnurbs' || root.userData.subdDisplayMode === 'mesh')) return null
  const wire = root.getObjectByProperty('isLineSegments', true)
  let topology = wire
  if (!topology?.userData.pnurbsTopologyEdges) {
    root.traverse(part => { if (part.userData.pnurbsTopologyEdges) topology = part })
  }
  const ranges = topology?.userData.pnurbsEdgeRanges
  if (!ranges?.length) return null
  if (session.displayEdges?.wire === topology && session.displayEdges.data === data) return session.displayEdges
  root.updateWorldMatrix(true,true)
  const inverse = new THREE.Matrix4().getInverse(root.matrixWorld)
  const relative = new THREE.Matrix4().multiplyMatrices(inverse,topology.matrixWorld)
  const positions = topology.geometry.attributes.position
  const edges = new Map(), pairs = new Map()
  data.edges.forEach(([a,b], i) => pairs.set(pairKey(a,b),data.edgeIds[i]))
  for (let i = 0; i < ranges.length; i += 2) {
    const start = ranges[i+1]*2, end = i+3 < ranges.length ? ranges[i+3]*2 : positions.count
    const points = []
    for (let j = start; j < end; j++) points.push(new THREE.Vector3().fromBufferAttribute(positions,j).applyMatrix4(relative))
    edges.set(ranges[i],points)
  }
  const boundaries = new Map()
  for (const face of data.faces || []) boundaries.set(face.id,face.edgeIds || face.corners.map((a,i) =>
    pairs.get(pairKey(a,face.corners[(i+1)%face.corners.length]))))
  return (session.displayEdges = { wire:topology, data, edges, boundaries })
}

// Label connected triangles using topology wires as region boundaries.
// Screen hits can then use the visible smooth triangles and persistent face IDs.
export function smoothFacePick (root, display) {
  const points = [], faces = []
  const inverse = new THREE.Matrix4().getInverse(root.matrixWorld)
  const signatures = new Map()
  const signature = ids => [...ids].sort((a,b) => a-b).join(',')
  for (const [id,boundary] of display.boundaries) signatures.set(signature(boundary),id)
  root.traverse(part => {
    if (!part.isMesh || part.userData.nonselectable) return
    const geometry = part.geometry, position = geometry.attributes.position
    const relative = new THREE.Matrix4().multiplyMatrices(inverse,part.matrixWorld)
    const toMesh = new THREE.Matrix4().getInverse(relative)
    const coords = [], vertices = [], canonical = new Map()
    for (let i=0;i<position.count;i++) {
      const p = new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(relative)
      const key = p.toArray().join(',')
      if (!canonical.has(key)) { canonical.set(key,coords.length); coords.push(p) }
      vertices.push(canonical.get(key))
    }
    const extent = new THREE.Box3().setFromPoints(coords).getSize(new THREE.Vector3()).length()
    const epsilon = Math.max(1e-12,extent*2e-7)
    const buckets = new Map()
    const cell = p => [p.x,p.y,p.z].map(v => Math.floor(v/epsilon))
    coords.forEach((p,id) => {
      const key = cell(p).join(',')
      if (!buckets.has(key)) buckets.set(key,[])
      buckets.get(key).push(id)
    })
    function nearby (p) {
      const [x,y,z] = cell(p)
      let best = epsilon*epsilon, id = -1
      for (let i=x-1;i<=x+1;i++) for (let j=y-1;j<=y+1;j++) for (let k=z-1;k<=z+1;k++)
        for (const candidate of buckets.get([i,j,k].join(',')) || []) {
          const distance = coords[candidate].distanceToSquared(p)
          if (distance < best) { best = distance; id = candidate }
        }
      return id
    }
    function match (p) {
      const exact = canonical.get(p.toArray().join(','))
      if (exact !== undefined) return exact
      // Round in the mesh frame first. Samples measured from the wire's
      // separate origin can still differ on the other axes after rounding.
      if (position.array instanceof Float32Array) {
        const local = p.clone().applyMatrix4(toMesh)
        local.set(Math.fround(local.x), Math.fround(local.y), Math.fround(local.z))
        const rounded = local.applyMatrix4(relative)
        const id = canonical.get(rounded.toArray().join(',')) ?? nearby(rounded)
        if (id >= 0) return id
      }
      return nearby(p)
    }
    const barriers = new Map()
    for (const [id,line] of display.edges) for (let i=0;i<line.length;i+=2) {
      const a=match(line[i]), b=match(line[i+1])
      if (a>=0 && b>=0) barriers.set(pairKey(a,b),id)
    }
    const meshIndex = geometry.index?.array
    const count = Math.floor((meshIndex?.length ?? vertices.length)/3)
    const parents = Int32Array.from({length:count},(_,i) => i)
    const find = i => {
      while (i !== parents[i]) { parents[i] = parents[parents[i]]; i = parents[i] }
      return i
    }
    const neighbors = new Map(), border = [], triangles = []
    const base = points.length
    for (const point of coords) points.push(point)
    for (let i=0;i<count;i++) {
      const tri = [0,1,2].map(k => vertices[meshIndex ? meshIndex[3*i+k] : 3*i+k])
      triangles.push(tri.map(v => v+base))
      for (let k=0;k<3;k++) {
        const edge = pairKey(tri[k],tri[(k+1)%3])
        if (barriers.has(edge)) border.push([i,barriers.get(edge)])
        else if (neighbors.has(edge)) parents[find(i)] = find(neighbors.get(edge))
        else neighbors.set(edge,i)
      }
    }
    const regions = new Map()
    for (const [i,id] of border) {
      const group = find(i)
      if (!regions.has(group)) regions.set(group,new Set())
      regions.get(group).add(id)
    }
    const labels = new Map()
    for (const [group,boundary] of regions) {
      const id = signatures.get(signature(boundary))
      if (id !== undefined) { const face = { id, triangles:[] }; labels.set(group,face); faces.push(face) }
    }
    triangles.forEach((tri,i) => labels.get(find(i))?.triangles.push(tri))
  })
  return { points,faces }
}
