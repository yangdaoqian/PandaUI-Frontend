// Capture the rendered camera, including parent transforms, roll, zoom, aspect
// and asymmetric view offsets. Native transport receives world-space vectors.
export function captureMake2DView (camera) {
  if (!camera?.isCamera) throw new Error('No active 3D scene camera.')
  camera.updateWorldMatrix(true, false)
  camera.updateProjectionMatrix()
  const m = camera.matrixWorld.elements
  const p = camera.projectionMatrix.elements
  const perspective = camera.isPerspectiveCamera === true
  const near = camera.near, far = camera.far
  const scale = perspective ? near : 1
  const cx = perspective ? p[8] : -p[12]
  const cy = perspective ? p[9] : -p[13]
  const descriptor = {
    perspective,
    location: [m[12], m[13], m[14]],
    direction: [-m[8], -m[9], -m[10]],
    up: [m[4], m[5], m[6]],
    frustum: [scale * (cx - 1) / p[0], scale * (cx + 1) / p[0], scale * (cy - 1) / p[5], scale * (cy + 1) / p[5], near, far]
  }
  if (![...descriptor.location, ...descriptor.direction, ...descriptor.up, ...descriptor.frustum].every(Number.isFinite)) throw new Error('Invalid 3D scene camera.')
  return { __geo: 'panda.sceneViewport', data: descriptor }
}

// Scene documents may be nested under the first document's middleground.
// Visit a placement only in its own document, before resolving native archives.
export function make2DDocumentObjects (documents) {
  const roots = new Set(documents.map(doc => doc.three?.middleground).filter(Boolean))
  const result = []
  for (const doc of documents) {
    if (doc.disposed) continue
    const root = doc.three?.middleground
    root?.traverse(object => {
      if (!object.userData?.pandauiObjectId || !(object.userData.importedModelObject || object.userData.sourceGeometryId)) return
      for (let parent = object.parent; parent && parent !== root; parent = parent.parent) if (roots.has(parent)) return
      result.push({ doc, object })
    })
  }
  return result
}

export function collectMake2DObjects (documents, selected, geometrySource) {
  if (geometrySource === 'selection' && !selected) throw new Error('Select a 3D scene object first.')
  if (!['selection', 'visible'].includes(geometrySource)) throw new Error('Unknown Make2D geometry source.')
  const objects = [], seen = new Set()
  for (const { doc, object } of make2DDocumentObjects(documents)) {
    const add = () => {
      for (let parent = object; parent; parent = parent.parent) {
        if (!parent.visible || parent.userData?.nodePreview) return
        if (parent !== object && (parent.userData?.importedModelObject || parent.userData?.sourceGeometryId) && parent.userData?.pandauiObjectId) return
      }
      if (geometrySource === 'selection') {
        let inside = false
        for (let parent = object; parent; parent = parent.parent) if (parent === selected) inside = true
        for (let parent = selected; parent; parent = parent.parent) if (parent === object) inside = true
        if (!inside) return
      }
      const key = doc.documentId + ':' + object.userData.pandauiObjectId
      if (!seen.has(key)) { seen.add(key); objects.push({ sceneObject: { documentId: doc.documentId, objectId: object.userData.pandauiObjectId } }) }
    }
    add()
  }
  return objects
}

// Serialization of the current display geometry, for scene objects whose full
// native archive is not present (render-only folders and display imports).
// Coordinates are baked into world space exactly once; the solver remains native.
const make2DHelperFlags = ['renderBatch', 'selectionHighlight', 'pandauiGumball', 'renderShadowGround', 'clippingHelper', 'groupEditBounds', 'controlPointHandle']
function excludedMake2DPart (object, root) {
  for (let parent = object; parent; parent = parent.parent) {
    if (make2DHelperFlags.some(key => parent.userData?.[key]) || /Helper$/.test(parent.type || '')) return true
    if (parent !== root && !parent.visible && (parent.userData?.pandauiHidden || parent.userData?.importedHiddenObject)) return true
    if (parent === root) break
  }
  return object.isLine && (object.userData?.meshGeometryEdges || object.userData?.meshFaceEdges || object.userData?.surfaceWires)
}

export function captureMake2DDisplayGeometry (root) {
  if (!root?.isObject3D) throw new Error('The 3D scene object is unavailable.')
  root.updateWorldMatrix(true, true)
  const meshes = [], lines = []
  let pointType
  root.traverse(object => {
    // Display modes hide surface/edge render parts without hiding the source
    // object. Keep its geometry; honor hidden child placements from the source.
    if (excludedMake2DPart(object, root)) return
    if (!object.geometry?.attributes?.position) return
    if (object.isMesh) meshes.push(object)
    else if (object.isLine) lines.push(object)
    else if (object.isPoints) pointType = object.geometry.attributes.position.count > 1 ? 'PointCloud' : 'Point'
  })
  const positions = [], indices = [], segments = []
  const finite = p => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
  function readVertex (object, index, transform) {
    const attribute = object.geometry.attributes.position
    if (!Number.isInteger(index) || index < 0 || index >= attribute.count) throw new Error('Scene geometry has invalid vertex indices.')
    const Vector = object.position.constructor
    const base = new Vector(attribute.getX(index), attribute.getY(index), attribute.getZ(index))
    const p = base.clone()
    for (let i = 0; i < (object.geometry.morphAttributes?.position?.length || 0); i++) {
      const weight = object.morphTargetInfluences?.[i] || 0
      if (!weight) continue
      const morph = object.geometry.morphAttributes.position[i]
      const delta = new Vector(morph.getX(index), morph.getY(index), morph.getZ(index))
      if (!object.geometry.morphTargetsRelative) delta.sub(base)
      p.addScaledVector(delta, weight)
    }
    if (object.isSkinnedMesh) (object.applyBoneTransform || object.boneTransform)?.call(object, index, p)
    p.applyMatrix4(transform)
    if (!finite(p)) throw new Error('Scene geometry contains invalid coordinates.')
    return [p.x, p.y, p.z]
  }
  function range (object) {
    const geometry = object.geometry, total = geometry.index?.count ?? geometry.attributes.position.count
    const start = Math.max(0, Math.floor(geometry.drawRange?.start || 0))
    return [start, Math.min(total, start + (geometry.drawRange?.count ?? Infinity))]
  }
  for (const object of meshes) {
    for (const bone of object.skeleton?.bones || []) bone.updateWorldMatrix(true, false)
    object.skeleton?.update()
    const count = object.isInstancedMesh ? object.count : 1
    for (let instance = 0; instance < count; instance++) {
      const transform = object.matrixWorld.clone()
      if (object.isInstancedMesh) {
        const local = transform.clone().identity()
        object.getMatrixAt(instance, local); transform.multiply(local)
      }
      const offset = positions.length / 3
      for (let i = 0; i < object.geometry.attributes.position.count; i++) positions.push(...readVertex(object, i, transform))
      const [start, end] = range(object)
      for (let i = start; i + 2 < end; i += 3) {
        const triangle = [0, 1, 2].map(j => object.geometry.index ? object.geometry.index.getX(i + j) : i + j)
        if (triangle.some(index => !Number.isInteger(index) || index < 0 || index >= object.geometry.attributes.position.count)) throw new Error('Scene mesh has invalid triangle indices.')
        indices.push(...triangle.map(index => index + offset))
      }
    }
  }
  if (indices.length) return { __geo: 'panda.sceneMesh', data: { positions, indices } }
  for (const object of lines) {
    const [start, end] = range(object), step = object.isLineSegments ? 2 : 1
    const at = i => object.geometry.index ? object.geometry.index.getX(i) : i
    for (let i = start; i + 1 < end; i += step) segments.push([...readVertex(object, at(i), object.matrixWorld), ...readVertex(object, at(i + 1), object.matrixWorld)])
    if (object.isLineLoop && end - start > 1) segments.push([...readVertex(object, at(end - 1), object.matrixWorld), ...readVertex(object, at(start), object.matrixWorld)])
  }
  if (segments.length) return { __geo: 'panda.sceneWires', data: { segments } }
  if (pointType) return { __geo: 'panda.unsupportedGeometry', data: pointType }
  throw new Error('The scene object has no visible mesh or curve geometry.')
}

export function make2DDisplayStamp (root) {
  const rows = []
  root.updateWorldMatrix(true, true)
  root.traverse(object => {
    if (excludedMake2DPart(object, root)) return
    const geometry = object.geometry
    if (!geometry?.attributes?.position) return
    rows.push([object.uuid, object.visible, geometry.uuid, geometry.attributes.position.version, geometry.index?.version, geometry.drawRange?.start, geometry.drawRange?.count, object.matrixWorld.toArray(), object.count, object.instanceMatrix?.version, object.morphTargetInfluences, object.skeleton?.bones?.map(bone => bone.matrixWorld.toArray())])
  })
  return rows
}
