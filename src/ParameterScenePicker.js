import * as THREE from 'three'
import { rangeAtIntersection } from './BrepDisplayRanges'
import { normalizeGeometryType } from './RhinoGeometryConverter'

export const drawingPreviewColor = 0x16769a

export function scenePickAccessError (object) {
  for (let ancestor = object; ancestor; ancestor = ancestor.parent) {
    const data = ancestor.userData
    const shared = data?.sharedObject || data?.sharedDocument
    if (shared?.canReference === false) {
      return shared.publicationState === 'draft'
        ? (shared.ownerUsername ? 'Private geometry owned by ' + shared.ownerUsername + '. Sign in as this account or ask the owner to publish it.' : 'This is another account\u2019s unpublished draft. Its owner must publish it before you can use it as a node input.')
        : 'You do not have permission to read this source geometry.'
    }
    if (data?.readOnly && shared?.canReference !== true) return 'This object is read-only and is not available as a node input.'
  }
  return ''
}

function sourceGeometryError (message) {
  if (/stale_geometry_reference|geometry_document_not_found|geometry_object_not_found|geometry_reference_not_found/.test(message)) return 'Source geometry is no longer loaded in the backend. Reopen the original model; cached display meshes cannot be used as a Brep.'
  if (/stale_geometry_revision/.test(message)) return 'Source geometry changed. Refresh the document and pick it again.'
  return message
}

export function drawingValue (type, points, plane) {
  const last = points[points.length - 1]
  if (type === 'point' && last) return { __geo: 'panda.point', data: last }
  if (type === 'curve' && points.length >= 2) return { __geo: 'panda.polyline', data: points.slice() }
  if (points.length < 2 || new THREE.Vector3(...points[0]).distanceTo(new THREE.Vector3(...last)) < 1e-8) return null
  if (type === 'line') return { __geo: 'panda.line', data: points[0].concat(last) }
  if (type === 'circle') {
    const axes = plane === 'XZ' ? [1, 0, 0, 0, 0, 1] : plane === 'YZ' ? [0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, 1, 0]
    return { __geo: 'panda.circle', data: points[0].concat(axes, new THREE.Vector3(...points[0]).distanceTo(new THREE.Vector3(...last))) }
  }
  if (type === 'rectangle') {
    // Two opposite corners. The packet is plane(9) + u interval(2) + v interval(2),
    // matching the nodec_rectangle layout the WASM builder reads.
    const axes = plane === 'XZ' ? [[1, 0, 0], [0, 0, 1]] : plane === 'YZ' ? [[0, 1, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0]]
    const origin = new THREE.Vector3(...points[0])
    const corner = new THREE.Vector3(...last)
    const delta = corner.clone().sub(origin)
    const u = delta.dot(new THREE.Vector3(...axes[0]))
    const v = delta.dot(new THREE.Vector3(...axes[1]))
    if (Math.abs(u) < 1e-8 || Math.abs(v) < 1e-8) return null
    return {
      __geo: 'panda.rectangle',
      data: points[0].concat(axes[0], axes[1], Math.min(0, u), Math.max(0, u), Math.min(0, v), Math.max(0, v))
    }
  }
  return null
}

function pickInlineValue (source, packets, point, type) {
  if (packets.length === 1 && packets[0]?.data?.data && (type === 'geometry' || normalizeGeometryType(packets[0].__geo) === 'panda.' + type)) {
    source.updateWorldMatrix(true, false)
    return { ...packets[0], pickTransform: source.matrixWorld.toArray() }
  }
  let nearest = null
  let distance = Infinity
  const matrix = source.matrixWorld
  const closest = new THREE.Vector3()
  for (const packet of packets) {
    if (!packet || !Array.isArray(packet.data)) continue
    const geoType = normalizeGeometryType(packet.__geo)
    if (type !== 'geometry' && geoType !== 'panda.' + type && !(type === 'curve' && ['panda.line', 'panda.circle', 'panda.polyline'].includes(geoType))) continue
    let value = null
    let current = Infinity
    if (geoType === 'panda.line' || geoType === 'panda.polyline') {
      const points = (geoType === 'panda.line' ? [packet.data.slice(0, 3), packet.data.slice(3, 6)] : packet.data).map(coordinates => new THREE.Vector3(...coordinates).applyMatrix4(matrix))
      for (let index = 1; index < points.length; index++) {
        new THREE.Line3(points[index - 1], points[index]).closestPointToPoint(point, true, closest)
        current = Math.min(current, point.distanceToSquared(closest))
      }
      value = { __geo: geoType, data: geoType === 'panda.line' ? points.flatMap(point => point.toArray()) : points.map(point => point.toArray()) }
    } else if (geoType === 'panda.rectangle' && packet.data.length === 13) {
      const d = packet.data
      const corners = [[d[9], d[11]], [d[10], d[11]], [d[10], d[12]], [d[9], d[12]]].map(([u, v]) =>
        new THREE.Vector3(...d.slice(0, 3)).addScaledVector(new THREE.Vector3(...d.slice(3, 6)), u).addScaledVector(new THREE.Vector3(...d.slice(6, 9)), v).applyMatrix4(matrix))
      const x = corners[1].clone().sub(corners[0]), y = corners[3].clone().sub(corners[0])
      const w = x.length(), h = y.length()
      if (!w || !h || Math.abs(x.normalize().dot(y.normalize())) > 1e-8) continue
      for (let i = 0; i < 4; i++) {
        new THREE.Line3(corners[i], corners[(i + 1) % 4]).closestPointToPoint(point, true, closest)
        current = Math.min(current, point.distanceToSquared(closest))
      }
      value = { __geo: geoType, data: corners[0].toArray().concat(x.toArray(), y.toArray(), 0, w, 0, h) }
    } else if (geoType === 'panda.circle' && packet.data.length === 10) {
      const center = new THREE.Vector3(...packet.data.slice(0, 3)).applyMatrix4(matrix)
      const axes = new THREE.Matrix3().setFromMatrix4(matrix)
      const xaxis = new THREE.Vector3(...packet.data.slice(3, 6)).applyMatrix3(axes)
      const yaxis = new THREE.Vector3(...packet.data.slice(6, 9)).applyMatrix3(axes)
      const scale = xaxis.length()
      if (scale < 1e-12 || Math.abs(scale - yaxis.length()) > scale * 1e-8) continue
      xaxis.normalize(); yaxis.normalize()
      if (Math.abs(xaxis.dot(yaxis)) > 1e-8) continue
      const delta = point.clone().sub(center)
      const radius = packet.data[9] * scale
      current = (Math.hypot(delta.dot(xaxis), delta.dot(yaxis)) - radius) ** 2 + delta.dot(xaxis.clone().cross(yaxis)) ** 2
      value = { __geo: 'panda.circle', data: center.toArray().concat(xaxis.toArray(), yaxis.toArray(), radius) }
    }
    if (value && current < distance) { distance = current; nearest = value }
  }
  return nearest
}

function isMeshEdgeDisplay (object) {
  const data = object?.userData
  return data?.meshGeometryEdges === true || data?.meshFaceEdges === true ||
    data?.featureEdges === true || data?.meshEdgeTint === true
}

function pickMeshEdgeSegment (hit) {
  const object = hit?.object
  if (!object?.isLineSegments || !isMeshEdgeDisplay(object)) return null
  const position = object.geometry?.getAttribute('position')
  const indices = object.geometry?.getIndex()
  const offset = Number.isInteger(hit.index) ? hit.index : -1
  const count = indices?.count ?? position?.count ?? 0
  if (!position || offset < 0 || offset + 1 >= count) return null
  const start = indices ? indices.getX(offset) : offset
  const end = indices ? indices.getX(offset + 1) : offset + 1
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < 0 || start >= position.count || end >= position.count || start === end) return null
  object.updateWorldMatrix(true, false)
  const a = new THREE.Vector3().fromBufferAttribute(position, start).applyMatrix4(object.matrixWorld)
  const b = new THREE.Vector3().fromBufferAttribute(position, end).applyMatrix4(object.matrixWorld)
  if (![a.x, a.y, a.z, b.x, b.y, b.z].every(Number.isFinite) || a.distanceToSquared(b) <= 1e-24) return null
  return { __geo: 'panda.line', data: a.toArray().concat(b.toArray()) }
}

export function scenePickValue (pipeline, hit, type) {
  const object = hit.object
  if (!pipeline.isSelectable(object) || object.userData?.parameterPickPreview) return null
  if (scenePickAccessError(object)) return null
  if (type === 'scene-object') return pipeline.createSceneObjectMarker(pipeline.getTransformTarget(object))
  if (['curve', 'line'].includes(type) && isMeshEdgeDisplay(object)) {
    const value = pickMeshEdgeSegment(hit)
    if (!value) return null
    const target = pipeline.getTransformTarget(object)
    const targetMarker = pipeline.createSceneObjectMarker(target)
    return targetMarker?.sceneObject ? { ...value, sceneObject: targetMarker.sceneObject } : value
  }
  for (let ancestor = object; ancestor; ancestor = ancestor.parent) {
    if (ancestor.userData?.parameterPickAmbiguous) return null
  }
  const marker = pipeline.createSceneObjectMarker(object)
  const target = pipeline.getTransformTarget(object)
  const targetMarker = pipeline.createSceneObjectMarker(target)
  const sceneObject = targetMarker?.sceneObject
  const isBrepWire = object.userData?.surfaceWires === true && Array.isArray(object.userData?.edgeRanges)
  if (!marker?.geometryRef && type !== 'point' && !object.isPoints && (type === 'pnurbs' || isBrepWire || (!object.userData.meshGeometryEdges && !object.userData.surfaceWires && !object.userData.meshFaceEdges))) {
    let owner
    for (let root = object; root && !root.isScene; root = root.parent) {
      if (!root.userData.sourceGeometryId || !root.userData.localDocumentId) continue
      owner ||= root
      if (root.userData.importedModelObject && root.userData.sourceGeometryId === owner.userData.sourceGeometryId) { owner = root; break }
    }
    if (owner) {
      const data = owner.userData
      const kind = String(data.geometryType || object.userData.geometryType || (object.isMesh ? 'Mesh' : '')).toLowerCase()
      const sub = rangeAtIntersection(hit)
      const faceIndex = sub?.type === 'brepFace' ? sub.index : object.userData.faceIndex
      const edgeIndex = sub?.type === 'brepEdge' ? sub.index : object.userData.edgeIndex
      const solid = /brep|surface|extrusion/.test(kind)
      const curve = object.isLine && (kind === 'curve' || (solid && Number.isInteger(edgeIndex)))
      if (type === 'geometry' ||
          (type === 'pnurbs' && /^(pnurbs|subd|surface|nurbssurface|mesh)$/.test(kind)) ||
          (type === 'surface' && solid && object.isMesh) ||
          (type === 'brep' && solid) ||
          (type === 'mesh' && kind === 'mesh' && object.isMesh) ||
          (curve && ['curve', 'line', 'circle', 'rectangle'].includes(type))) {
        return {
          kind: 'sceneReference',
          pickType: type,
          geometryType: kind,
          faceIndex,
          edgeIndex,
          sceneObject: {
            documentId: data.localDocumentId,
            objectId: data.pandauiObjectId,
            name: owner.name
          }
        }
      }
    }
  }
  const geometryType = String(object.userData?.definitionObjectType || object.userData?.originalType || marker?.geometryType || '').toLowerCase()
  const isPNurbs = /pnurbs|subd/.test(geometryType)
  const isBrep = /brep|surface|extrusion/.test(geometryType)
  const isCurve = /curve|line|circle|arc/.test(geometryType)
  const isEdge = object.isLine && !isMeshEdgeDisplay(object) &&
    (isBrep || Number.isInteger(object.userData?.edgeIndex) || object.userData?.edgeRanges)
  if (type === 'mesh' && geometryType !== 'mesh') return null
  if (type === 'pnurbs' && marker?.geometryRef && !isPNurbs) return null
  if (['brep', 'surface'].includes(type) && !isBrep) return null
  if (type === 'surface' && !object.isMesh) return null
  if (['curve', 'line', 'circle'].includes(type) && !isCurve && !isEdge) return null
  if (type === 'point' || (type === 'geometry' && object.isPoints)) {
    if (!object.isPoints || !Number.isInteger(hit.index)) return null
    const positions = object.geometry?.getAttribute('position')
    if (!positions || hit.index >= positions.count) return null
    return { __geo: 'panda.point', data: new THREE.Vector3().fromBufferAttribute(positions, hit.index).applyMatrix4(object.matrixWorld).toArray() }
  }
  if (marker?.geometryRef) {
    if (type === 'rectangle') return null
    const reference = { ...marker.geometryRef, sceneObject, pickType: type, pickTransform: marker.geometryRef.geometrySpace === 'world' ? new THREE.Matrix4().toArray() : object.matrixWorld.toArray() }
    const subobject = rangeAtIntersection(hit)
    if (subobject) reference.subobject = { type: subobject.type, index: subobject.index }
    for (let ancestor = object; ancestor; ancestor = ancestor.parent) {
      if (ancestor.userData?.geometryId !== reference.geometryId) continue
      reference.poolGeneration = reference.poolGeneration || ancestor.userData.poolGeneration
      reference.revision = reference.revision ?? ancestor.userData.revision
    }
    if (isEdge && ['curve', 'line', 'circle'].includes(type) && !reference.subobject) {
      if (object.matrixWorld.determinant() === 0) return null
      reference.subobject = { ...reference.subobject, type: 'brepEdge', point: hit.point.clone().applyMatrix4(new THREE.Matrix4().getInverse(object.matrixWorld)).toArray() }
    } else if (type === 'brep' || type === 'pnurbs') delete reference.subobject
    return reference
  }
  let source = object
  while (source && !source.userData?.parameterPickValue && !source.userData?.parameterPickValues) source = source.parent
  if (!source) return type === 'geometry' && sceneObject ? { kind: 'sceneReference', sceneObject, geometryType, name: target.name } : null
  let packets = source.userData.parameterPickValues || [source.userData.parameterPickValue]
  if (source.userData.segmentPick && object.isLineSegments && Number.isInteger(hit.index)) {
    const segment = Math.floor(hit.index / 2)
    const ends = source.userData.segmentPick
    let index = segment
    if (Array.isArray(ends)) {
      let low = 0
      let high = ends.length
      while (low < high) {
        const middle = Math.floor((low + high) / 2)
        if (segment < ends[middle]) high = middle
        else low = middle + 1
      }
      index = low
    }
    const packet = packets[index]
    if (!packet) return null
    packets = [packet]
  }
  if (packets.length === 1 && packets[0]?.data?.data && type === 'surface' && normalizeGeometryType(packets[0].__geo) === 'panda.brep') {
    return {
      kind: 'sceneReference',
      pickType: type,
      faceIndex: rangeAtIntersection(hit)?.index ?? object.userData.faceIndex,
      packet: { ...packets[0], pickTransform: source.matrixWorld.toArray() },
      sceneObject
    }
  }
  const value = pickInlineValue(source, packets, hit.point, type)
  return value && sceneObject ? { ...value, sceneObject } : value
}

export default class ParameterScenePicker {
  constructor (pipeline, options, complete) {
    this.pipeline = pipeline
    this.options = options
    this.complete = complete
    this.values = []
    this.keys = new Set()
    this.points = []
    this.previewIds = []
    this.plane = 'XY'
    this.pending = Promise.resolve()
    this.abort = new AbortController()
    this.draftId = 'parameter-pick:draft'
    this.panel = document.createElement('div')
    Object.assign(this.panel.style, { position: 'fixed', top: '72px', left: '50%', transform: 'translateX(-50%)', zIndex: '10000', background: '#262b30', color: '#fff', padding: '8px 12px', display: 'flex', flexWrap: 'wrap', gap: '8px', maxWidth: 'calc(100vw - 24px)', borderRadius: '4px', font: '13px Arial' })
    this.status = document.createElement('span')
    this.panel.appendChild(this.status)
    if (options.mode === 'draw') {
      const planes = document.createElement('select')
      planes.setAttribute('aria-label', 'Construction plane')
      for (const name of ['XY', 'XZ', 'YZ']) planes.add(new Option(name, name))
      planes.onchange = () => { this.plane = planes.value; this.points = []; this.pipeline.removeGraphGeometry(this.draftId) }
      this.panel.appendChild(planes)
    }
    for (const [label, cancelled] of [['Finish', false], ['Cancel', true]]) {
      const button = document.createElement('button')
      button.textContent = label
      button.onclick = () => this.finish(cancelled)
      this.panel.appendChild(button)
    }
    document.body.appendChild(this.panel)
    this.updateStatus()
  }

  updateStatus (message) {
    if (message) { this.status.textContent = message; return }
    const drawn = this.values.length
    const pending = this.points.length
    // Say what the next click does, so a two-click shape is obvious.
    let next = ''
    if (this.options.mode === 'draw') {
      if (this.options.pickType === 'point') next = 'Click to place a point.'
      else if (this.options.pickType === 'curve') next = pending ? 'Click to add points, then Finish.' : 'Click to start the curve.'
      else if (pending) next = 'Click the opposite corner.'
      else if (this.options.pickType === 'rectangle') next = 'Click the first corner.'
      else next = 'Click the centre, then a point on the edge.'
    }
    this.status.textContent = `${this.options.mode === 'draw' ? 'Draw' : 'Pick'} ${this.options.pickType}: ${drawn}${pending ? ' (' + pending + ' points)' : ''}${next ? ' — ' + next : ''}`
  }

  // Commit a drawn curve as a NURBS curve.
  //
  // The interpolation runs in the compiled node runtime, so it is asynchronous; this happens between
  // the last click and finish() reporting the result. A polyline remains the fallback (see finish),
  // because losing the drawn shape is worse than storing it as a degree-1 curve.
  async commitDrawnCurve () {
    this.curveValue = null
    if (this.options.mode !== 'draw' || this.options.pickType !== 'curve') return
    if (this.points.length < 2) return
    this.updateStatus('Building NURBS curve…')
    const points = this.points
    try {
      this.curveValue = await this.pipeline.buildDrawnCurve(points)
    } catch (error) {
      if (!this.finished) this.updateStatus(error.message || String(error))
      this.curveValue = null
    }
  }

  point (event) {
    const point = this.pipeline.parameterPointAtPointer(event.clientX, event.clientY, this.plane)?.toArray()
    if (point && this.options.pickType === 'circle') point[this.plane === 'XY' ? 2 : this.plane === 'XZ' ? 1 : 0] = 0
    return point
  }

  showPreview (id, value) {
    const style = this.options.mode === 'draw' ? { color: drawingPreviewColor, edgesColor: drawingPreviewColor } : {}
    const object = this.pipeline.setGraphGeometry(id, value, style)
    object?.traverse(child => { child.userData.parameterPickPreview = true; child.userData.nonselectable = true })
  }

  async previewCurve (points) {
    if (points.length === 2) {
      this.showPreview(this.draftId, drawingValue('curve', points, this.plane))
      return
    }
    if (points.length < 3) return
    this.nextCurveDraft = { points, stroke: this.points }
    if (this.buildingDraft) return
    this.buildingDraft = true
    try {
      while (this.nextCurveDraft && !this.finished && !this.committing) {
        const draft = this.nextCurveDraft
        this.nextCurveDraft = null
        if (draft.stroke !== this.points) continue
        const value = await this.pipeline.buildDrawnCurve(draft.points)
        if (value && draft.stroke === this.points && !this.finished && !this.committing) {
          this.showPreview(this.draftId, value)
        }
      }
    } finally {
      this.buildingDraft = false
    }
  }

  move (event) {
    if (this.options.mode !== 'draw') return
    this.pointer = { clientX: event.clientX, clientY: event.clientY }
    if (this.frame != null) return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      if (this.finished || this.committing) return
      const point = this.point(this.pointer)
      if (!point || !this.points.length) return
      const points = this.points.concat([point])
      if (this.options.pickType === 'curve') {
        if (!point.every((v, i) => v === this.points[this.points.length - 1][i])) this.previewCurve(points)
        else this.previewCurve(this.points.slice())
        return
      }
      const value = drawingValue(this.options.pickType, points, this.plane)
      if (value) this.showPreview(this.draftId, value)
    })
  }

  click (event) {
    if (this.finished || this.committing) return
    if (this.options.mode === 'draw') {
      const point = this.point(event)
      if (!point) return
      if (this.points.length >= 4095) { this.updateStatus('Polyline point limit reached'); return }
      if (this.options.pickType === 'curve' && this.points.at(-1)?.every((v, i) => v === point[i])) return
      this.points.push(point)
      if (this.options.pickType === 'curve') {
        if (this.frame != null) cancelAnimationFrame(this.frame)
        this.frame = null
        this.previewCurve(this.points.slice())
      } else {
        const value = drawingValue(this.options.pickType, this.points, this.plane)
        if (value) { this.add(value); this.points = []; this.pipeline.removeGraphGeometry(this.draftId) }
      }
      this.updateStatus()
      return
    }
    const hits = this.pipeline.intersectionsAtPointer(event.clientX, event.clientY, 8)
    const candidates = hits.map(hit => ({ hit, value: scenePickValue(this.pipeline, hit, this.options.pickType) })).filter(item => item.value)
    this.pending = this.pending.then(async () => {
      if (this.finished) return
      let failure = ''
      for (const { hit, value: candidate } of candidates) {
        let value = candidate
        if (value.kind === 'geometryRef') {
          try {
            this.updateStatus('Checking source geometry...')
            const response = await fetch('/api/node/pick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: value }, (key, item) => key === 'sceneObject' ? undefined : item), signal: this.abort.signal })
            const result = await response.json()
            if (this.finished) return
            if (!response.ok || !result.ok) { failure = sourceGeometryError(result.error || 'Invalid source geometry'); continue }
            value = { ...result.reference, sceneObject: candidate.sceneObject }
          } catch (error) { if (!this.finished) this.updateStatus(error.message); return }
        } else if (value.kind === 'sceneReference' && value.pickType) {
          // Local 3DM objects have no backend geometryRef. Read the retained
          // source geometry through the same NodeC control-point path used by
          // editing, then keep the scene identity for selection/highlighting.
          try {
            this.updateStatus('Reading source ' + value.pickType + '...')
            const resolved = await this.pipeline.resolvePickedGeometry(value, this.abort.signal)
            if (this.finished) return
            if (!resolved?.__geo || resolved.data == null) {
              failure = 'The selected object cannot supply a ' + value.pickType + '.'
              continue
            }
            value = { ...resolved, sceneObject: candidate.sceneObject }
          } catch (error) { failure = error.message; continue }
        }
        const key = value.kind === 'geometryRef'
          ? JSON.stringify([value.documentId, value.geometryId, value.subobject, value.pickTransform])
          : JSON.stringify(value)
        if (!this.keys.has(key)) { this.keys.add(key); this.add(value) }
        this.pipeline.setSelectedObject(hit.object, event.clientX, event.clientY)
        return
      }
      const accessError = hits.map(hit => scenePickAccessError(hit.object)).find(Boolean)
      this.updateStatus(failure || accessError || 'No matching ' + this.options.pickType + ' source geometry')
    }).catch(error => { if (!this.finished) this.updateStatus(error.message) })
  }

  add (value) {
    if (this.values.length >= 10000) { this.updateStatus('Selection limit reached'); return }
    this.values.push(value)
    if (value.__geo) {
      const id = 'parameter-pick:' + this.values.length
      this.previewIds.push(id)
      this.showPreview(id, value)
    }
    this.updateStatus()
  }

  finish (cancelled, ready = false) {
    if (this.finished) return
    if (!cancelled && !ready) {
      if (this.committing) return
      this.committing = true
      // A drawn curve is turned into a NURBS curve by the compiled interpolator, which is a round
      // trip to the node runtime; everything else commits synchronously.
      this.pending
        .then(() => this.commitDrawnCurve())
        .then(() => this.finish(false, true))
      return
    }
    this.finished = true
    if (this.frame != null) cancelAnimationFrame(this.frame)
    this.abort.abort()
    if (!cancelled && this.options.pickType === 'curve' && this.options.mode === 'draw') {
      // Prefer the NURBS curve; fall back to the polyline only when the runtime could not build one.
      const value = this.curveValue || drawingValue('curve', this.points, this.plane)
      if (value) this.add(value)
    }
    this.panel.remove()
    this.previewIds.concat(this.draftId).forEach(id => this.pipeline.removeGraphGeometry(id))
    this.complete({ cancelled, values: this.values, token: this.options.token, nodeId: this.options.nodeId })
  }
}
