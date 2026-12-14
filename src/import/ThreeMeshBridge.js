// Build a rhino3dm mesh from a three.js BufferGeometry, shared by the OBJ, STL and PLY readers.
//
// Two paths, tried in order:
//
//   1. Mesh.createFromBuffers  - the buffers are memcpy'd into WASM once per attribute.
//   2. Mesh.createFromThreejsJSON - the older path, kept as a fallback so a stale
//      NodeC.wasm (or a build without the bulk entry point) still imports files.
//
// Measured on 60k triangles, end to end:
//   createFromThreejsJSON(geometry.toJSON())    ~880 ms   (toJSON alone ~107 ms)
//   createFromThreejsJSON(typed arrays)        ~1040 ms   (vecFromJSArray is slower on a
//                                                         typed array than on a plain one)
//   createFromBuffers                           see the test; one bulk copy per attribute
//
// The second row is why handing typed arrays to createFromThreejsJSON is NOT an optimisation,
// even though it removes the toJSON cost - the per-element read through embind is the actual
// expense, not the array construction.
import * as THREE from 'three'

function attributePayload (attribute, itemSize) {
  if (!attribute || !attribute.array || !attribute.count) return null
  const length = Math.min(attribute.array.length, attribute.count * itemSize)
  return { array: attribute.array.subarray(0, length), itemSize, count: attribute.count, normalized: false }
}

// The fallback: keep the shape createFromThreejsJSON expects, and make sure an index is
// always supplied. Without one the binding computes
//     face_count = position_array.size() / 3
// on FLOATS, so a 3-vertex triangle became 3 faces whose indices ran past the vertex array.
function payloadForJson (geometry) {
  const data = { attributes: {} }
  data.attributes.position = attributePayload(geometry.getAttribute('position'), 3)
  if (!data.attributes.position) return null
  const normal = attributePayload(geometry.getAttribute('normal'), 3)
  if (normal) data.attributes.normal = normal
  const uv = attributePayload(geometry.getAttribute('uv'), 2)
  if (uv) data.attributes.uv = uv
  const index = geometry.getIndex()
  if (index && index.count) {
    const length = Math.min(index.array.length, index.count)
    data.index = { array: index.array.subarray(0, length), itemSize: 1, count: index.count }
  } else {
    const vertexCount = Math.min(geometry.getAttribute('position').count, data.attributes.position.array.length / 3)
    const sequential = new Uint32Array(vertexCount)
    for (let v = 0; v < vertexCount; v++) sequential[v] = v
    data.index = { array: sequential, itemSize: 1, count: vertexCount }
  }
  return { data }
}

// The fast path. Only the live slice of each buffer is passed, so an interleaved or
// over-allocated attribute cannot be read past its logical end.
function buffersForMesh (geometry) {
  const position = geometry.getAttribute('position')
  if (!position?.array || !position.count) return null
  const positionLength = Math.min(position.array.length, position.count * 3)
  const buffers = { positions: position.array.subarray(0, positionLength) }

  const index = geometry.getIndex()
  if (index && index.count) {
    buffers.indices = index.array.subarray(0, Math.min(index.array.length, index.count))
  }
  // Without an index the binding reads consecutive vertex triples, which is exactly what a
  // non-indexed geometry such as STL means. No sequential index has to be built.

  const normal = geometry.getAttribute('normal')
  if (normal?.array && normal.count) {
    const normalLength = Math.min(normal.array.length, normal.count * 3)
    if (normalLength === positionLength) buffers.normals = normal.array.subarray(0, normalLength)
  }
  if (geometry.attributes.uv) buffers.uv = geometry.attributes.uv.array
  if (geometry.attributes.color?.itemSize === 3) buffers.colors = geometry.attributes.color.array
  return buffers
}

function copyVertexAppearance (mesh, buffers) {
  if (buffers.uv?.length === buffers.positions.length / 3 * 2) {
    const coords = mesh.textureCoordinates()
    try {
      for (let i = 0; i < buffers.uv.length; i += 2) coords.add(buffers.uv[i], buffers.uv[i + 1])
    } finally { coords.delete() }
  }
  if (buffers.colors?.length === buffers.positions.length) {
    const colors = mesh.vertexColors()
    try {
      for (let i = 0; i < buffers.colors.length; i += 3) colors.add(Math.round(255 * buffers.colors[i]), Math.round(255 * buffers.colors[i + 1]), Math.round(255 * buffers.colors[i + 2]))
    } finally { colors.delete() }
  }
}

export function meshFromGeometry (rhino3dm, geometry) {
  if (!geometry?.getAttribute) return null
  const Mesh = rhino3dm?.Mesh
  if (!Mesh) return null

  if (typeof Mesh.createFromBuffers === 'function') {
    const buffers = buffersForMesh(geometry)
    if (buffers) {
      const mesh = Mesh.createFromBuffers(buffers)
      if (mesh) {
        try { copyVertexAppearance(mesh, buffers); return mesh } catch (error) { mesh.delete(); throw error }
      }
    }
  }

  const payload = payloadForJson(geometry)
  return payload ? Mesh.createFromThreejsJSON(payload) : null
}

// A recoverable openNURBS archive for formats that deliver display buffers.
export function encodeImportedMesh (module, buffers) {
  const mesh = module.Mesh.createFromBuffers(buffers)
  if (!mesh) throw new Error('Unable to create an openNURBS mesh from the imported faces.')
  try { copyVertexAppearance(mesh, buffers); return mesh.encode() } finally { mesh.delete() }
}

export { attributePayload, buffersForMesh, payloadForJson }
export const THREE_REFERENCE = THREE
