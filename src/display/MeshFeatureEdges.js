import * as THREE from 'three'

// Feature edges of a tessellated mesh.
//
// Why this exists: a mesh has no authored edges the way a SketchUp body does. What it has is
// triangles. Drawing every triangle edge gives the "surface wires" overlay, which is a
// topology view, not a shape - it swamps the silhouette and is unreadable at any real triangle
// count.
//
// The default display rule uses unwelded edges.
//
//   naked    - the edge bounds only one face. An open boundary.
//   unwelded - the edge has TWO faces, but those faces do not share mesh vertex indices for its
//              two endpoints. openNURBS welds vertices by POSITION when it builds the topology,
//              so the edge reads as interior while the triangles still carry duplicate
//              vertices. That is a seam, and it is what "not welded" actually means.
//
// The reference requires exactly two faces, then checks that all four vertex lookups are
// pairwise distinct. Requiring BOTH endpoints to be duplicated is deliberate: an edge with one
// shared and one duplicated endpoint is only half split, so it is not reported.
//
// WELDING. Vertices are matched by POSITION, not by vertex index, because ON_MeshTopology does
// that and both implementations must agree on which triangles meet. An STL is usually a
// triangle soup, so pairing by index would make every triangle edge look like its own seam.
export const CREASE_ANGLE = Math.PI / 6 // 30 degrees, used by the crease rule
export const MESH_EDGE_COLOR_SCALE = 0.5

// Which rule featureEdgeIndices applies. UNWELDED is the display default.
export const EDGE_RULE_UNWELDED = 'unwelded'
export const EDGE_RULE_NAKED = 'naked'
export const EDGE_RULE_CREASE = 'crease'
export const EDGE_RULE_UNION = 'union'

// A Brep face and an imported polygon mesh both render as THREE.Mesh.
// Instance members and cached display parts can carry their type on a parent.
export function usesMeshFeatureEdges (mesh) {
  if (!mesh?.isMesh || mesh.userData?.cadText) return false
  let nativeMesh = false
  for (let part = mesh; part; part = part.parent) {
    const data = part.userData
    // Older SKP archives recorded the occurrence ID only on the enclosing group.
    if (data?.skpDisplay || /^skp\/root(?:\/|$)/.test(data?.sourceDisplayId)) return false
    if (nativeMesh) continue
    const type = data?.definitionObjectType || data?.originalType || data?.geometryType
    if (/brep|surface|extrusion|pnurbs|subd/i.test(type)) return false
    nativeMesh = data?.topologyMesh || /^mesh$/i.test(type)
    if (!nativeMesh && (data?.faceRanges?.length || Number.isInteger(data?.faceIndex))) return false
  }
  return true
}

// Store bucket heads and collision chains in typed arrays. Verify the complete
// coordinates / endpoint pair on collisions, including for very large meshes.
function bucketsFor (size) {
  return new Uint32Array(2 ** Math.min(26, Math.ceil(Math.log2(Math.max(8, size)))))
}

function weldByPosition (position) {
  const count = position.count
  const heads = bucketsFor(count / 2)
  const mask = heads.length - 1
  const next = new Uint32Array(count)
  const welded = new Uint32Array(count)
  const bits = new Uint32Array(3)
  const coords = new Float32Array(bits.buffer)
  for (let v = 0; v < count; v++) {
    const x = position.getX(v), y = position.getY(v), z = position.getZ(v)
    coords[0] = x || 0; coords[1] = y || 0; coords[2] = z || 0
    let hash = Math.imul(bits[0], 73856093) ^ Math.imul(bits[1], 19349663) ^ Math.imul(bits[2], 83492791)
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
    const bucket = (hash ^ (hash >>> 13)) & mask
    let entry = heads[bucket]
    while (entry) {
      const other = entry - 1
      if (position.getX(other) === x && position.getY(other) === y && position.getZ(other) === z) break
      entry = next[other]
    }
    if (!entry) {
      next[v] = heads[bucket]
      heads[bucket] = v + 1
    }
    welded[v] = entry ? entry - 1 : v
  }
  return welded
}

// For streamed meshes, report both layers in one pass. Endpoints are original
// indices of the first incident face, so each line fits one render chunk.
export function featureEdgeIndices (source, options = {}) {
  const position = source?.attributes?.position
  if (!position) return null
  const index = source.index
  const start = Math.max(0, source.drawRange.start)
  const end = Math.min(index?.count ?? position.count, start + source.drawRange.count)
  const triangles = Math.floor((end - start) / 3)
  if (triangles < 1) return null

  const rule = options.rule || EDGE_RULE_UNWELDED
  const emitLayers = options.emitLayers
  const wantsCreases = !!emitLayers || rule === EDGE_RULE_CREASE || rule === EDGE_RULE_UNION
  const angle = Number.isFinite(Number(options.creaseAngle)) ? Math.abs(Number(options.creaseAngle)) : CREASE_ANGLE
  const cosineLimit = Math.cos(Math.min(angle, Math.PI))
  const welded = weldByPosition(position)
  const heads = bucketsFor(triangles * 2)
  const mask = heads.length - 1
  const capacity = Math.max(8, Math.ceil(triangles * 1.65))
  let next = new Uint32Array(capacity)
  let firstA = new Uint32Array(capacity), firstB = new Uint32Array(capacity)
  let uses = new Uint8Array(capacity), split = new Uint8Array(capacity)
  const normals = wantsCreases ? new Float64Array(triangles * 3) : null
  let firstFace = wantsCreases ? new Uint32Array(capacity) : null
  let crease = wantsCreases ? new Uint8Array(capacity) : null
  let size = 0

  function grow (values) {
    const larger = new values.constructor(values.length * 2)
    larger.set(values)
    return larger
  }

  function addEdge (a, b, face) {
    if (welded[a] > welded[b]) { const temp = a; a = b; b = temp }
    const u = welded[a], v = welded[b]
    const hash = Math.imul(u, 73856093) ^ Math.imul(v, 19349663)
    const bucket = (hash ^ (hash >>> 16)) & mask
    let entry = heads[bucket]
    while (entry) {
      const slot = entry - 1
      if (welded[firstA[slot]] === u && welded[firstB[slot]] === v) {
        uses[slot] = Math.min(3, uses[slot] + 1)
        split[slot] = firstA[slot] !== a && firstB[slot] !== b
        if (normals && !crease[slot]) {
          const n = firstFace[slot] * 3, m = face * 3
          const dot = normals[n] * normals[m] + normals[n + 1] * normals[m + 1] + normals[n + 2] * normals[m + 2]
          crease[slot] = dot < cosineLimit || (dot === 0 && (zeroNormal(n) || zeroNormal(m)))
        }
        return
      }
      entry = next[slot]
    }
    if (size === next.length) {
      next = grow(next); firstA = grow(firstA); firstB = grow(firstB)
      uses = grow(uses); split = grow(split)
      if (normals) { firstFace = grow(firstFace); crease = grow(crease) }
    }
    next[size] = heads[bucket]
    firstA[size] = a; firstB[size] = b
    uses[size] = 1
    if (normals) firstFace[size] = face
    heads[bucket] = ++size
  }

  function zeroNormal (offset) {
    return normals[offset] === 0 && normals[offset + 1] === 0 && normals[offset + 2] === 0
  }

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  for (let face = 0; face < triangles; face++) {
    const i = start + face * 3
    const ia = index ? index.getX(i) : i
    const ib = index ? index.getX(i + 1) : i + 1
    const ic = index ? index.getX(i + 2) : i + 2
    if (welded[ia] === welded[ib] || welded[ib] === welded[ic] || welded[ic] === welded[ia]) continue
    if (normals) {
      a.fromBufferAttribute(position, ia)
      b.fromBufferAttribute(position, ib).sub(a)
      c.fromBufferAttribute(position, ic).sub(a)
      b.cross(c).normalize().toArray(normals, face * 3)
    }
    addEdge(ia, ib, face); addEdge(ib, ic, face); addEdge(ic, ia, face)
  }

  const out = []
  for (let slot = 0; slot < size; slot++) {
    const unwelded = uses[slot] === 2 && split[slot] === 1
    const folded = crease?.[slot] === 1
    if (emitLayers) {
      emitLayers(firstA[slot], firstB[slot], unwelded, folded, uses[slot] === 1, firstFace[slot])
      continue
    }
    const naked = uses[slot] === 1
    const keep = rule === EDGE_RULE_UNWELDED ? unwelded : rule === EDGE_RULE_NAKED ? naked : rule === EDGE_RULE_CREASE ? folded : naked || folded
    if (keep) out.push(firstA[slot], firstB[slot])
  }
  return out.length ? new Uint32Array(out) : null
}

// The two edge layers a mesh can show, and the switch that owns each one.
//
// They are separate on purpose: "is this surface actually joined?" (unwelded) and "where does it
// bend?" (creases) are different questions, so the display has one toggle per layer. Each layer
// carries its own override slot on the geometry, filled by the 3dm reader.
export const EDGE_LAYER_UNWELDED = 'unwelded'
export const EDGE_LAYER_CREASE = 'crease'
export const EDGE_LAYER_NAKED = 'naked'

export function meshEdgeLayerVisible (settings, layer) {
  if (layer === EDGE_LAYER_NAKED) return settings.meshNakedEdgesVisible === true
  if (layer === EDGE_LAYER_CREASE) return settings.meshCreaseEdgesVisible === true
  return settings.meshEdgesVisible === true
}

const LAYERS = [
  { id: EDGE_LAYER_NAKED, userDataKey: 'nakedEdgeIndices', ruleKey: 'nakedEdgeRule', rule: EDGE_RULE_NAKED },
  { id: EDGE_LAYER_UNWELDED, userDataKey: 'featureEdgeIndices', ruleKey: 'featureEdgeRule', rule: EDGE_RULE_UNWELDED },
  { id: EDGE_LAYER_CREASE, userDataKey: 'creaseEdgeIndices', ruleKey: 'creaseEdgeRule', rule: EDGE_RULE_CREASE }
]

// Export all three layers even when the corresponding Display switches are off.
// Preserve authoritative per-part indices from the importer, including empty arrays.
export function geometryWithFeatureEdges (geometry) {
  if (!geometry?.attributes?.position) return geometry
  const missing = LAYERS.filter(layer => !(geometry.userData[layer.ruleKey] === layer.rule &&
    ArrayBuffer.isView(geometry.userData[layer.userDataKey])))
  if (!missing.length) return geometry
  const pairs = { unwelded: [], naked: [], crease: [] }
  const needed = new Set(missing.map(layer => layer.id))
  featureEdgeIndices(geometry, { emitLayers (a, b, unwelded, crease, naked) {
    if (unwelded && needed.has('unwelded')) pairs.unwelded.push(a, b)
    if (crease && needed.has('crease')) pairs.crease.push(a, b)
    if (naked && needed.has('naked')) pairs.naked.push(a, b)
  } })
  const view = Object.create(geometry)
  view.userData = { ...geometry.userData }
  for (const layer of missing) {
    view.userData[layer.userDataKey] = new Uint32Array(pairs[layer.id])
    view.userData[layer.ruleKey] = layer.rule
  }
  return view
}

function indexArray (value) {
  if (!value) return null
  return value instanceof Uint32Array ? value : new Uint32Array(value)
}

// A standalone geometry for one layer, reusing the source position buffer. The caller owns the
// result and must dispose it; nothing is registered anywhere.
//
// If the geometry already carries indices from the C++ side (computed by
// ON_Mesh_UnweldedEdgeIndices or ON_Mesh_FeatureEdgeIndices while the 3dm reader had the mesh
// open), those are used. Same rule, same welding, so the edges are identical; it just avoided a
// second pass over the triangles on the main thread. Meshes that arrive without them - OBJ, STL,
// PLY and anything built in the editor - take the local path.
//
// THE RULE TAG IS REQUIRED. An older NodeC.wasm fills featureEdgeIndices with the NAKED set,
// which is a different question: on a welded open box it would report 4 edges where the
// unwelded rule wants 0. Trusting the array without checking which rule made it would draw the
// wrong edges after a version skew, silently. A missing or mismatched tag therefore means
// "compute it locally", never "probably fine".
export function createFeatureEdgeGeometry (source, layerId = EDGE_LAYER_UNWELDED) {
  const layer = LAYERS.find(entry => entry.id === layerId) || LAYERS.find(entry => entry.id === EDGE_LAYER_UNWELDED)
  const provided = source?.userData?.[layer.userDataKey]
  const providedRule = source?.userData?.[layer.ruleKey]
  const trusted = providedRule === layer.rule ? indexArray(provided) : null
  const indices = trusted || featureEdgeIndices(source, { rule: layer.rule })
  if (!indices || !indices.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', source.attributes.position)
  if (source.attributes.color) geometry.setAttribute('color', source.attributes.color)
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}

export function edgeLayerDefinition (layerId) {
  return LAYERS.find(entry => entry.id === layerId) || LAYERS.find(entry => entry.id === EDGE_LAYER_UNWELDED)
}

export default class MeshFeatureEdges {
  // Cache keyed by source geometry, then by layer, because the two layers are different index
  // buffers over the same positions.
  geometries = new WeakMap()
  materials = new Map()

  // Build (once per source geometry) the line geometry for `mesh` and `layerId`, and add it as a
  // child. Idempotent: an existing child of that layer is returned rather than duplicated.
  //
  // Returns null when the layer has no edges for this mesh, which is the normal answer for the
  // unwelded layer on a properly welded surface.
  ensure (mesh, resources, layerId = EDGE_LAYER_UNWELDED) {
    if (!mesh?.isMesh || !mesh.geometry?.attributes?.position) return null
    const existing = mesh.children.find(child => child.userData?.edgeLayer === layerId)
    if (existing) return existing

    const source = mesh.geometry
    let perLayer = this.geometries.get(source)
    if (perLayer === undefined) { perLayer = new Map(); this.geometries.set(source, perLayer) }
    let geometry = perLayer.get(layerId)
    if (geometry === undefined) {
      geometry = createFeatureEdgeGeometry(source, layerId)
      perLayer.set(layerId, geometry)
      if (geometry) {
        geometry.addEventListener('dispose', () => perLayer.delete(layerId))
        resources.push(geometry)
      }
    }
    if (!geometry) return null

    const face = mesh.userData.displayMaterials?.shading || mesh.material
    const material = this.#material(face, geometry, resources)
    const lines = new THREE.LineSegments(geometry, material)
    lines.name = 'Mesh ' + layerId + ' edges'
    // ONLY this flag: surfaceWires would hand it to the "wires" display mode rule and the
    // mesh-edge toggles would never reach it. That collision is what made the toggle inert.
    lines.userData.meshGeometryEdges = true
    lines.userData.featureEdges = true
    lines.userData.edgeLayer = layerId
    lines.renderOrder = layerId === EDGE_LAYER_CREASE ? 19 : 20
    mesh.add(lines)
    return lines
  }

  #material (face, geometry, resources) {
    const color = new THREE.Color(face?.color ?? 0xffffff).multiplyScalar(MESH_EDGE_COLOR_SCALE)
    const vertexColors = !!(face?.vertexColors && geometry.attributes.color)
    const key = color.getHexString() + ':' + vertexColors
    let material = this.materials.get(key)
    if (material) return material
    material = new THREE.LineBasicMaterial({
      color,
      vertexColors,
      toneMapped: false,
      depthTest: true,
      depthWrite: false
    })
    // Same small depth bias as the triangle-edge overlay: co-planar edge lines must not
    // z-fight with the surface they sit on, but still hide behind foreground objects.
    material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\ngl_Position.z -= 0.00002 * gl_Position.w;'
      )
    }
    this.materials.set(key, material)
    material.addEventListener('dispose', () => this.materials.delete(key))
    resources.push(material)
    return material
  }
}
