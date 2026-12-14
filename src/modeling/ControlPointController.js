import * as THREE from 'three'
import { smoothEditDisplay, smoothFacePick } from './PNurbsEditDisplay'
import { removeDocumentDisplay } from '../DocumentObjectMoves'
import { sceneObjectLocked } from '../GeometryDocumentViewState'
import { encodeSceneDisplay, decodeSceneDisplay, disposeSceneDisplay, sceneDisplayReady } from '../collaboration/SceneDisplayPacket'

const placementTypeKeys = ['geometryType', 'originalType', 'definitionObjectType', 'subdDisplayMode']
const aborted = () => Object.assign(new Error('Control point editing cancelled.'), { name: 'AbortError' })

// OpenNURBS component IDs survive ordinary cage edits. Keep endpoints and
// face boundaries too, so a reused ID cannot silently pick a different edge.
function componentMembers (data, mode) {
  const members = new Map()
  const vertexIds = data.vertexIds || (mode === 'points' && data.gripKeys)
  if (!vertexIds) return members
  const add = (id, corners) => {
    const vertices = corners.map(index => vertexIds[index])
    members.set(id, { id, vertices, corners })
  }
  if (mode === 'edges') data.edgeIds.forEach((id, i) => add(id, data.edges[i]))
  else if (mode === 'faces') data.faces.forEach(face => add(face.id, face.corners))
  else vertexIds.forEach((id, i) => { if (id != null) add(id, [i]) })
  return members
}

function sameBoundary (a, b) {
  if (a.length !== b.length) return false
  const start = b.indexOf(a[0])
  return start >= 0 && [1, -1].some(step => a.every((id, i) => id === b[(start + b.length + step * i) % b.length]))
}

function selectionSetsOf (root) {
  return { objects: root.userData.pnurbsObjectSets || [], components: root.userData.pnurbsComponentSets || [] }
}

function applySelectionSets (root, sets, names) {
  for (const [property, incoming] of [['pnurbsObjectSets', sets.objects], ['pnurbsComponentSets', sets.components]]) {
    const others = (root.userData[property] || []).filter(entry => !names.has(typeof entry === 'string' ? entry : entry.name))
    const next = others.concat(incoming)
    if (next.length) root.userData[property] = next
    else delete root.userData[property]
  }
}

function weldMaterials (doc) {
  const materials = new Map()
  for (const material of doc.pandaMaterialLibrary || []) materials.set(material.uuid, material)
  doc.renderMaterialLibrary?.forEach(({ material }) => materials.set(material.uuid, material))
  doc.displayMaterialPool?.forEach(material => materials.set(material.uuid, material))
  return materials
}

// Triangulate the actual ordered boundary, including concave control faces.
// Project onto the plane with the largest signed area for stable ear clipping.
function faceTriangles (corners, points) {
  const normal = new THREE.Vector3(), cross = new THREE.Vector3()
  const origin = points[corners[0]], a = new THREE.Vector3(), b = new THREE.Vector3()
  for (let i = 1; i + 1 < corners.length; i++) {
    normal.add(cross.crossVectors(a.subVectors(points[corners[i]], origin), b.subVectors(points[corners[i + 1]], origin)))
  }
  const axis = normal.toArray().map(Math.abs)
  const drop = axis.indexOf(Math.max(...axis))
  const contour = corners.map(i => new THREE.Vector2(points[i].getComponent((drop + 1) % 3), points[i].getComponent((drop + 2) % 3)))
  return THREE.ShapeUtils.triangulateShape(contour, []).map(tri => tri.map(i => corners[i]))
}

// Control handles are viewport helpers, never document objects or node previews.
export default class ControlPointController {
  constructor (services) {
    this.services = services
    this.session = null
    this.loading = null
    this.applying = false
    this.generation = 0
    this.group = new THREE.Group()
    this.group.name = 'Control points'
    this.group.userData.pandauiGumball = true
    this.group.userData.nonselectable = true
    services.helperScene.add(this.group)
    this.handle = new THREE.Object3D()
    this.handle.userData.controlPointHandle = true
    this.handle.userData.pandauiGumball = true
    services.helperScene.add(this.handle)
  }

  get active () { return !!(this.session || this.loading || this.extrusionPick || this.knifePick || this.appendPick) }
  get busy () { return !!this.loading || this.applying || !!this.extrusionPick || !!this.knifePick || !!this.appendPick }

  target (object) {
    for (let item = object; item && !item.isScene; item = item.parent) {
      if (item.userData?.importedModelObject && item.userData.sourceGeometryId) return item
    }
    return null
  }

  documentFor (root) {
    const documents = this.services.getModelDocuments()
    // Imported document scenes can be nested below the active document scene.
    // The nearest owning scene wins, not the first document in the app list.
    for (let item = root; item; item = item.parent) {
      const doc = documents.find(doc => item === doc.three?.middleground)
      if (doc) return doc
    }
    return null
  }

  assertEditable (doc, root) {
    if (!doc || doc.disposed || !root?.parent || this.documentFor(root) !== doc) throw new Error('The source document is no longer open.')
    if (sceneObjectLocked(root)) throw new Error('Unlock the object before editing its geometry.')
    for (let item = root; item; item = item.parent) {
      if (item.userData?.readOnly || item.userData?.nodePreview) throw new Error('This geometry is not editable in this workspace.')
    }
    if (doc.localImportInProgress || doc.remeshStream) throw new Error('Wait for the document geometry to finish loading before editing control points.')
  }

  canStart (object) {
    const root = this.target(object)
    if (!root) return false
    try { this.assertEditable(this.documentFor(root), root); return true } catch (_) { return false }
  }

  async setEditMode (root, mode) {
    const previous = this.session?.root === root ? this.session : null
    if (previous?.transformComponents && mode === previous.mode) return
    if (!await this.start(root, mode, true)) return
    const next = this.session
    next.transformComponents = true
    const { data } = next
    if (data.kind !== 'pnurbs' && !data.gripOwner) return
    const all = !previous
    const vertices = new Set(), boundary = new Set()
    if (previous?.data.kind === 'pnurbs' || previous?.data.gripOwner) {
      const before = previous.data
      const addVertex = index => vertices.add(before.vertexIds[before.gripOwner?.[index] ?? index])
      if (previous.mode === 'points') {
        const grips = previous.savedGrips || (previous.selected >= 0 ? [previous.selected] : [])
        for (const index of grips) addVertex(index)
      } else if (previous.mode === 'edges') {
        before.edges.forEach((ends, i) => {
          if (previous.edgeIds.has(before.edgeIds[i])) ends.forEach(addVertex)
        })
      } else if (previous.mode === 'faces') {
        for (const face of before.faces) {
          if (!previous.faceIds.has(face.id)) continue
          face.corners.forEach(addVertex)
          face.edgeIds.forEach(id => boundary.add(id))
        }
      }
    }
    const hasVertex = index => vertices.has(data.vertexIds[index])
    if (mode === 'points') {
      next.savedGrips = new Set()
      data.vertexIds.forEach((id, i) => { if (all || hasVertex(data.gripOwner?.[i] ?? i)) next.savedGrips.add(i) })
    } else if (mode === 'edges') {
      data.edgeIds.forEach((id, i) => {
        if (all || (previous.mode === 'faces' ? boundary.has(id)
          : previous.mode === 'edges' ? previous.edgeIds.has(id) : data.edges[i].every(hasVertex))) next.edgeIds.add(id)
      })
    } else {
      for (const face of data.faces) {
        if (all || (previous.mode === 'edges' ? face.edgeIds.every(id => previous.edgeIds.has(id))
          : previous.mode === 'faces' ? previous.faceIds.has(face.id) : face.corners.every(hasVertex))) next.faceIds.add(face.id)
      }
    }
    this.attachComponentHandle()
    this.draw()
  }

  async start (object, mode = 'points', editMode = mode === 'edges' || mode === 'faces') {
    if (this.applying || this.disposed) return false
    this.stop(false)
    const root = this.target(object)
    const doc = this.documentFor(root)
    const generation = this.generation
    try {
      this.assertEditable(doc, root)
      const controller = new AbortController()
      this.loading = controller
      this.services.status('Loading control points…')
      const source = await this.services.source.read(doc, root, { signal: controller.signal })
      const data = await this.services.client.run('geometry.controlPoints', { geometry: source.geometry, editMode, includeFaces: mode === 'faces', includeEdges: mode === 'edges', includeGripKeys: mode === 'points' || mode === 'weights' }, { signal: controller.signal })
      if (['faces','edges'].includes(mode) && (data.kind === 'pnurbs' || data.gripOwner || data.container === 'pnurbs-faces') && root.userData.subdDisplayMode !== 'mesh' &&
          !smoothEditDisplay({ root, data })) {
        const prepared = await this.services.source.prepare(doc,root,source,{signal:controller.signal, subdDisplayMode:'smooth'})
        try {
          if (generation !== this.generation) throw aborted()
          this.services.source.apply(doc,root,source,prepared,{displayOnly:true})
        } finally { prepared.dispose() }
      }
      if (generation !== this.generation) throw aborted()
      this.assertEditable(doc, root)
      if (mode === 'edges' && (!data.edgeIds?.length || data.edgeIds.length !== data.edges?.length)) throw new Error('Select an editable PNurbs object with control-net edges.')
      if (mode === 'faces' && !data.faces?.length) throw new Error('Select an editable PNurbs control net with faces.')
      if (mode === 'weights' && data.editableWeights === false) throw new Error('This control cage supports unit weights only.')
      const pickVertices = mode === 'insert' || mode === 'weld'
      if (pickVertices && (data.kind !== 'pnurbs' || !data.vertexIds?.length)) throw new Error('Select a polygonal PNurbs control net.')
      this.loading = null
      this.session = { doc, root, source, data, mode, edgeIds: new Set(), faceIds: new Set(), weightGrips: new Set(), selected: -1 }
      if (pickVertices) this.session.grips = new Set()
      this.services.selectObject(root)
      this.services.detachGumball()
      this.draw()
      if (mode === 'weights') this.showWeightSelection()
      else if (mode === 'insert') this.services.status('Pick the first control vertex, then Shift-click the second.')
      else if (mode === 'weld') this.services.status('Pick control vertices. Shift-click adds or removes a vertex.')
      else if (mode === 'faces') this.services.status('Pick a PNurbs face. Shift-click to toggle additional faces.')
      else this.services.status(mode === 'edges' ? 'Pick a PNurbs edge. Shift-click to toggle additional edges.' : 'Select a control point, then drag its Gumball. Esc: finish. Ctrl+Z: undo.')
      return true
    } catch (error) {
      if (generation === this.generation) {
        this.loading = null
        if (error.name !== 'AbortError') this.services.status(error.message)
      }
      return false
    }
  }

  clearDisplay () {
    this.group.children.slice().forEach(child => {
      this.group.remove(child)
      child.geometry?.dispose()
      child.material?.dispose()
    })
  }

  async startGripSelection (objects, mode) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    const roots = [...new Set(objects.map(object => this.target(object)))]
    if (!roots.length || roots.includes(null)) throw new Error('Select one or more editable PNurbs objects.')
    this.stop(false)
    const loading = new AbortController()
    this.loading = loading
    try {
      const parts = [], points = []
      for (const root of roots) {
        const doc = this.documentFor(root)
        this.assertEditable(doc, root)
        const source = await this.services.source.read(doc, root, loading)
        const revision = doc.geometryEdits?.get(source.objectId)
        if (mode === 'weld' && parts.length && doc !== parts[0].doc) throw new Error('Select PNurbs objects in the same document.')
        const grips = await this.services.source.request('geometry.pnurbsGripPositions', { geometry: source.geometry, weld: mode === 'weld' }, loading)
        const local = grips.points
        this.assertEditable(doc, root)
        root.updateWorldMatrix(true, false)
        const matrix = root.matrixWorld.clone()
        if (!Number.isFinite(matrix.determinant()) || matrix.determinant() === 0) throw new Error('A selected placement is not invertible.')
        parts.push({ doc, root, source, matrix, offset: points.length, count: local.length, revision, vertexIds: grips.vertexIds, gripKeys: grips.gripKeys })
        for (const p of local) points.push(new THREE.Vector3(...p).applyMatrix4(matrix).toArray())
      }
      if (loading.signal.aborted) throw aborted()
      this.session = { mode, parts, root: roots[0], doc: parts[0].doc,
        data: { points, edges: [] }, selected: -1, grips: new Set() }
      this.services.detachGumball()
      this.draw()
      this.services.status(`Pick grips to ${mode}. Shift-click to toggle, Alt-click to cycle coincident grips.`)
      return true
    } finally { if (this.loading === loading) this.loading = null }
  }

  startPullTargets () {
    const session = this.session
    if (this.busy || !['pull', 'selection'].includes(session?.mode) || !session.grips.size) throw new Error('Pick PNurbs grips first.')
    session.targets = new Set()
    this.services.status('Click pull targets. Shift-click to toggle additional targets.')
  }

  pullTarget (object) {
    const data = object?.userData
    if (!data?.sourceGeometryId || !data.pandauiObjectId) return false
    const kind = data.geometryType || data.originalType || data.definitionObjectType || (object.isPoints ? 'Point' : '')
    if (!/(?:point|curve|line|surface|brep|mesh|extrusion|arc|circle)/i.test(kind)) return false
    for (let item = object; item; item = item.parent) {
      if (!item.visible || item.userData?.pandauiHidden || item.userData?.nodePreview) return false
      if (this.session.parts.some(part => part.root === item)) return false
    }
    return this.session.parts.some(part => part.doc === this.documentFor(object))
  }

  pickPullTarget (hits, extend) {
    const targets = this.session.targets
    for (const hit of hits) {
      // Prefer the placement over its edge and face display buffers.
      let root = this.target(hit.object)
      if (!root) {
        root = hit.object
        while (root && !root.userData?.sourceGeometryId) root = root.parent
      }
      if (!this.pullTarget(root)) continue
      if (!extend) targets.clear()
      if (extend && targets.has(root)) targets.delete(root)
      else targets.add(root)
      this.services.status(targets.size + ' pull target(s) selected')
      return
    }
  }

  async pullSelected (surfacePoints) {
    const session = this.session
    if (this.busy || !['pull', 'selection'].includes(session?.mode) || !session.grips.size) throw new Error('Pick PNurbs grips first.')
    this.applying = true
    try {
      const roots = new Set(session.targets)
      if (!roots.size) {
        for (const doc of new Set(session.parts.map(part => part.doc))) {
          doc.three.middleground.traverseVisible(item => {
            if ((item.userData.importedModelObject || !this.target(item)) && this.pullTarget(item)) roots.add(item)
          })
        }
      }
      if (!roots.size) throw new Error('No visible pull targets found.')
      const sources = [], targets = [], affected = [], snapshots = []
      for (const root of roots) {
        if (!this.pullTarget(root)) throw new Error('A pull target is no longer available.')
        const doc = this.documentFor(root)
        const source = await this.services.source.read(doc, root, { allowDisplayPart: true })
        if (this.session !== session) throw aborted()
        root.updateWorldMatrix(true,false)
        const matrix = root.matrixWorld.clone()
        targets.push({ geometry:source.geometry, matrix:matrix.toArray() })
        snapshots.push({ root, doc, source, matrix, revision:doc.geometryEdits?.get(source.objectId) })
      }
      for (const part of session.parts) {
        const ids = [...session.grips].filter(i => i >= part.offset && i < part.offset+part.count).map(i => i-part.offset)
        if (ids.length) {
          sources.push({ ids, matrix:part.matrix.toArray(), geometry:part.source.geometry })
          affected.push(part)
        }
      }
      const edited = await this.services.source.request('geometry.pullPNurbsGrips', { sources, targets, surfacePoints })
      if (this.session !== session) throw aborted()
      for (const part of [...snapshots,...affected]) {
        part.root.updateWorldMatrix(true,false)
        if (part.doc.disposed || this.documentFor(part.root) !== part.doc || !part.matrix.equals(part.root.matrixWorld) ||
            part.doc.geometryEdits?.get(part.source.objectId) !== part.revision) throw new Error('A placement changed during Pull. Pick again.')
      }
      if (snapshots.some(part => !this.pullTarget(part.root))) throw new Error('A pull target is no longer visible.')
      const operations = affected.map((part,i) => {
        this.assertEditable(part.doc,part.root)
        const before = { documentId:part.doc.documentId, objectId:part.source.objectId, attributes:part.source.attributes, geometry:part.source.geometry }
        return { type:'scene.control_points', payload:{ type:'scene.control_points', before, after:{ ...before,geometry:edited[i] } } }
      })
      this.stop(false,true)
      await this.services.getOperations().apply({ type:'batch', payload:{ operations } }, { label:'Pull PNurbs grips' })
      return session.grips.size
    } finally { this.applying = false }
  }

  async flattenSelected (plane) {
    const session = this.session
    if (this.busy || !['flatten', 'selection'].includes(session?.mode) || !session.grips.size) throw new Error('Pick PNurbs grips first.')
    this.applying = true
    try {
      const indices = [...session.grips].sort((a,b) => a-b)
      const world = indices.flatMap(i => session.data.points[i])
      const projected = await this.services.source.request('geometry.projectPNurbsGrips', { world, plane })
      const operations = []
      let cursor = 0
      for (const part of session.parts) {
        const inverse = new THREE.Matrix4().getInverse(part.matrix)
        const updates = []
        while (cursor < indices.length && indices[cursor] < part.offset + part.count) {
          const index = indices[cursor]
          const p = new THREE.Vector3().fromArray(projected, 3*cursor++)
          if (!p.equals(new THREE.Vector3(...session.data.points[index]))) {
            updates.push({ index: index-part.offset, point: p.applyMatrix4(inverse).toArray() })
          }
        }
        if (!updates.length) continue
        const edit = await this.services.client.run('geometry.setControlPoints', { geometry: part.source.geometry, updates })
        const before = { documentId: part.doc.documentId, objectId: part.source.objectId,
          geometry: part.source.geometry, attributes: part.source.attributes }
        operations.push({ type: 'scene.control_points', payload: { type: 'scene.control_points', before, after: { ...before, geometry: edit.geometry } } })
      }
      if (this.session !== session) throw aborted()
      for (const part of session.parts) {
        this.assertEditable(part.doc, part.root)
        part.root.updateWorldMatrix(true, false)
        if (!part.matrix.equals(part.root.matrixWorld) || part.doc.geometryEdits?.get(part.source.objectId) !== part.revision)
          throw new Error('A selected placement changed. Pick the grips again.')
      }
      this.stop(false, true)
      if (operations.length) await this.services.getOperations().apply({ type:'batch', payload:{ operations } }, { label:'Flatten PNurbs grips' })
      return indices.length
    } finally { this.applying = false }
  }

  draw () {
    this.clearDisplay()
    const session = this.session
    if (!session) return
    const { root, data, selected } = session
    root.updateWorldMatrix(true, false)
    this.group.matrixAutoUpdate = false
    if (session.parts) this.group.matrix.identity()
    else this.group.matrix.copy(root.matrixWorld)
    this.group.matrixWorldNeedsUpdate = true
    const positions = data.points.flat()
    const selection = session.mode === 'weights' ? session.weightGrips : session.grips || session.savedGrips
    const colors = data.points.flatMap((_, index) => (selection ? selection.has(index) : index === selected) ? [1, 0.85, 0] : [0.2, 0.85, 1])
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    this.points = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false, toneMapped: false }))
    const lines = []
    const smooth = ['edges','faces'].includes(session.mode) ? smoothEditDisplay(session) : null
    const edge = (a, b) => { lines.push(...data.points[a], ...data.points[b]) }
    if (smooth) {
      for (const points of smooth.edges.values()) for (const p of points) lines.push(p.x,p.y,p.z)
    } else if (data.edges) {
      data.edges.forEach(([a, b]) => edge(a, b))
    } else if (data.kind === 'surface') {
      for (let u = 0; u < data.countU; u++) {
        for (let v = 0; v < data.countV; v++) {
          const index = u * data.countV + v
          if (v + 1 < data.countV) edge(index, index + 1)
          else if (data.container === 'pnurbs-ring' || data.closedGripColumns) edge(index, u * data.countV)
          if (u + 1 < data.countU) edge(index, index + data.countV)
          else if (data.closedGripRows) edge(index, v)
        }
      }
    } else for (let i = 1; i < data.points.length; i++) edge(i - 1, i)
    const net = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)),
      new THREE.LineBasicMaterial({ color: 0x36b9d5, transparent: true, opacity: 0.65, depthTest: false, depthWrite: false, toneMapped: false }))
    if (session.mode === 'points' && (data.kind === 'pnurbs' || data.gripOwner)) net.visible = root.userData.subdDisplayMode === 'mesh'
    this.group.add(net, this.points)
    if (session.mode === 'faces') {
      this.points.visible = false
      const boundary = []
      const colors = []
      for (const { id, corners } of data.faces) {
        const current = session.faceIds.has(id)
        if (!current && !session.bridgeFirst?.has(id)) continue
        const color = current ? [1, 0.78, 0] : [0.74, 0.4, 1]
        if (smooth) {
          for (const edge of smooth.boundaries.get(id)) for (const p of smooth.edges.get(edge) || []) {
            boundary.push(p.x,p.y,p.z)
            colors.push(...color)
          }
          continue
        }
        corners.forEach((i, k) => {
          boundary.push(...data.points[i], ...data.points[corners[(k + 1) % corners.length]])
          colors.push(...color, ...color)
        })
      }
      const outline = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(boundary, 3))
      outline.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      this.group.add(new THREE.LineSegments(outline,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, depthWrite: false, toneMapped: false })))
    }
    if (session.mode === 'edges') {
      this.points.visible = false
      const colors = new Float32Array(lines.length)
      let offset = 0
      const ids = smooth ? smooth.edges.keys() : data.edgeIds
      for (const id of ids) {
        const rgb = session.edgeIds.has(id) ? [1, 0.78, 0] : session.bridgeFirst?.has(id) ? [0.74, 0.4, 1] : [0.12, 0.65, 0.82]
        const count = smooth ? smooth.edges.get(id).length : 2
        for (let i=0;i<count;i++,offset+=3) colors.set(rgb,offset)
      }
      net.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      net.material.color.setHex(0xffffff)
      net.material.vertexColors = true
      net.material.opacity = 1
    }
    this.group.traverse(child => { child.renderOrder = 2490; child.userData.pandauiGumball = true; child.raycast = () => {} })
    if (session.mode === 'faces') this.group.children[this.group.children.length - 1].renderOrder = 2491
    this.services.setDirtyFlag(false)
  }

  pick (clientX, clientY, extend = false, cycle = false) {
    if (!this.session || this.busy) return false
    const { root, data } = this.session
    const doc = this.session.doc
    try { this.assertEditable(doc, root) } catch (error) { this.stop(); this.services.status(error.message); return true }
    const rect = this.services.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return true
    root.updateWorldMatrix(true, false)
    const camera = this.services.getCamera()
    camera.updateWorldMatrix(true, false)
    if (this.session.mode === 'edges' || this.session.mode === 'faces') {
      const faces = this.session.mode === 'faces'
      const id = faces ? this.pickFaceId(clientX, clientY, camera, rect) : this.pickEdgeId(clientX, clientY, camera, rect)
      const ids = faces ? this.session.faceIds : this.session.edgeIds
      if (!extend) ids.clear()
      if (id != null) {
        if (extend && ids.has(id)) ids.delete(id)
        else ids.add(id)
      }
      this.draw()
      const kind = faces ? 'face' : 'edge'
      this.attachComponentHandle()
      this.services.status(ids.size ? 'Selected PNurbs ' + kind + ' IDs: ' + [...ids].join(', ') : 'Pick a PNurbs ' + kind + '.')
      return true
    }
    let selected = -1, distance = 12, depth = Infinity
    data.points.forEach((point, index) => {
      const projected = new THREE.Vector3(...point)
      if (!this.session.parts) projected.applyMatrix4(root.matrixWorld)
      projected.project(camera)
      if (projected.z < -1 || projected.z > 1) return
      const pixels = Math.hypot(rect.left + (projected.x + 1) * rect.width / 2 - clientX, rect.top + (1 - projected.y) * rect.height / 2 - clientY)
      if (pixels < distance - 0.01 || (Math.abs(pixels - distance) < 0.01 && projected.z < depth)) { selected = index; distance = pixels; depth = projected.z }
    })
    let coincident = []
    if (selected >= 0 && (data.kind === 'pnurbs' || data.container === 'pnurbs-ring' || data.container === 'pnurbs-periodic-tensor' || this.session.parts)) {
      const hit = data.points[selected]
      coincident = data.points.flatMap((point, index) =>
        point.every((value, axis) => value === hit[axis]) ? [index] : [])
      const previous = coincident.indexOf(this.session.selected)
      const cyclePoint = this.session.mode === 'points' && !this.session.transformComponents ? extend : cycle
      if (cyclePoint && previous >= 0) selected = coincident[(previous + 1) % coincident.length]
    }
    if (this.session.transformComponents && this.session.mode === 'points' && (data.kind === 'pnurbs' || data.gripOwner)) {
      const grips = this.session.savedGrips || new Set()
      if (!extend) grips.clear()
      if (selected >= 0) {
        if (extend && grips.has(selected)) grips.delete(selected)
        else grips.add(selected)
      }
      this.session.savedGrips = grips
      this.session.selected = selected
      this.attachComponentHandle()
      this.draw()
      this.services.status(grips.size + ' PNurbs vertices selected')
      return true
    }
    delete this.session.savedGrips
    this.session.selected = selected
    if (this.session.mode === 'weights' || this.session.grips) {
      const grips = this.session.grips || this.session.weightGrips
      if (!extend) grips.clear()
      if (selected >= 0) {
        if (extend && grips.has(selected)) grips.delete(selected)
        else grips.add(selected)
      }
      this.draw()
      if (this.session.mode === 'flatten') this.services.status(grips.size + ' grip(s) selected for flattening')
      else if (this.session.mode === 'insert') this.services.status(grips.size + ' of 2 control vertices selected')
      else if (this.session.mode === 'weld') this.services.status(grips.size + ' control vertices selected for welding')
      else if (this.session.mode === 'pull') this.services.status(grips.size + ' grip(s) selected for Pull')
      else if (this.session.mode === 'selection') this.services.status(grips.size + ' grip(s) selected')
      else this.showWeightSelection()
      return true
    }
    this.draw()
    if (selected < 0) this.services.detachGumball()
    else {
      this.attachPointHandle(this.session)
      const hint = coincident.length > 1 ? ' · Shift-click to cycle through ' + coincident.length + ' coincident points' : ''
      this.services.status('Control point ' + selected + ' · Weight ' + data.weights[selected] + hint)
    }
    return true
  }

  attachPointHandle ({ root, data, selected }) {
    this.handle.userData.componentHandle = false
    this.handle.position.fromArray(data.points[selected]).applyMatrix4(root.matrixWorld)
    this.handle.quaternion.identity(); this.handle.scale.set(1, 1, 1)
    this.handle.updateMatrixWorld(true)
    this.services.attachGumball(this.handle)
  }

  attachComponentHandle () {
    const session = this.session
    if (!session?.transformComponents) return
    const { data, root } = session
    if (session.mode === 'points') {
      if (!session.savedGrips) return
      session.handleIndices = [...session.savedGrips]
    } else {
      const corners = session.mode === 'faces'
        ? data.faces.filter(face => session.faceIds.has(face.id)).map(face => face.corners)
        : data.edges.filter((_, i) => session.edgeIds.has(data.edgeIds[i]))
      const selected = new Set(corners.flat())
      session.handleIndices = data.gripOwner
        ? data.points.flatMap((_, i) => selected.has(data.gripOwner[i]) ? [i] : [])
        : [...selected]
    }
    if (!session.handleIndices.length) { this.services.detachGumball(); return }
    const center = new THREE.Vector3()
    for (const i of session.handleIndices) center.add(new THREE.Vector3(...data.points[i]))
    this.handle.position.copy(root.localToWorld(center.divideScalar(session.handleIndices.length)))
    this.handle.quaternion.identity()
    this.handle.scale.set(1,1,1)
    this.handle.updateWorldMatrix(true,false)
    session.handleInverse = new THREE.Matrix4().getInverse(this.handle.matrixWorld)
    this.handle.userData.componentHandle = true
    this.services.attachGumball(this.handle)
  }

  transformedComponentGrips (session) {
    const world = session.root.matrixWorld
    const matrix = new THREE.Matrix4().getInverse(world).multiply(this.handle.matrixWorld)
      .multiply(session.handleInverse).multiply(world)
    return session.handleIndices.map(index => ({
      index, point: new THREE.Vector3(...session.data.points[index]).applyMatrix4(matrix).toArray()
    }))
  }

  showWeightSelection () {
    const { weightGrips, data } = this.session
    if (!weightGrips.size) {
      this.services.status('Pick a weight grip. Shift-click to toggle grips. Alt-click to cycle coincident PNurbs grips.')
      return
    }
    let min = Infinity, max = -Infinity
    for (const i of weightGrips) {
      min = Math.min(min, data.weights[i])
      max = Math.max(max, data.weights[i])
    }
    this.services.status(weightGrips.size + ' grip(s) selected · Weight ' + (min === max ? min : min + ' to ' + max))
  }

  async setSelectedWeight (weight) {
    const session = this.session
    const grips = session?.mode === 'weights' ? session.weightGrips : session?.savedGrips
    if (this.busy || !grips?.size) throw new Error('Pick weight grips first.')
    if (session.data.editableWeights === false) throw new Error('This control cage supports unit weights only.')
    if (!Number.isFinite(weight) || weight <= 0) throw new Error('Weight must be finite and positive.')
    this.assertEditable(session.doc, session.root)
    const updates = Array.from(grips)
      .filter(index => session.data.weights[index] !== weight)
      .map(index => ({ index, point: session.data.points[index], weight }))
    if (updates.length) await this.updateGrips(session, updates)
    return updates.length
  }

  pickEdgeId (clientX, clientY, camera, rect) {
    const { root, data } = this.session
    const toView = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, root.matrixWorld)
    const a = new THREE.Vector3(), b = new THREE.Vector3()
    let nearest = 8, depth = Infinity, hit = null
    const consider = (start,end,id) => {
      // Clip in camera space before projection, including segments that cross
      // the near plane between the camera and an otherwise visible endpoint.
      if (Math.max(start.z, end.z) < -camera.far || Math.min(start.z, end.z) > -camera.near) return
      const dz = end.z - start.z
      let lo = 0, hi = 1
      if (dz !== 0) {
        const near = (-camera.near - start.z) / dz, far = (-camera.far - start.z) / dz
        lo = Math.max(lo, Math.min(near, far))
        hi = Math.min(hi, Math.max(near, far))
      }
      a.lerpVectors(start, end, lo).applyMatrix4(camera.projectionMatrix)
      b.lerpVectors(start, end, hi).applyMatrix4(camera.projectionMatrix)
      const x = clientX - (rect.left + (a.x + 1) * rect.width / 2)
      const y = clientY - (rect.top + (1 - a.y) * rect.height / 2)
      const dx = (b.x - a.x) * rect.width / 2, dy = (a.y - b.y) * rect.height / 2
      const length2 = dx * dx + dy * dy
      const t = length2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / length2)) : Number(b.z < a.z)
      const distance = Math.hypot(x - t * dx, y - t * dy), z = a.z + t * (b.z - a.z)
      if (distance < nearest - 0.01 || (Math.abs(distance - nearest) < 0.01 && z < depth)) {
        nearest = distance
        depth = z
        hit = id
      }
    }
    const smooth = smoothEditDisplay(this.session)
    if (smooth) {
      const start = new THREE.Vector3(), end = new THREE.Vector3()
      for (const [id,line] of smooth.edges) for (let i=0;i<line.length;i+=2) {
        consider(start.copy(line[i]).applyMatrix4(toView),end.copy(line[i+1]).applyMatrix4(toView),id)
      }
    } else {
      const points = data.points.map(point => new THREE.Vector3(...point).applyMatrix4(toView))
      data.edges.forEach(([i,j],index) => consider(points[i],points[j],data.edgeIds[index]))
    }
    return hit
  }

  pickFaceId (x, y, camera, rect) {
    const session = this.session
    const { root, data } = session
    const smooth = smoothEditDisplay(session)
    if (smooth && session.facePick?.display !== smooth) {
      session.facePick = { ...smoothFacePick(root,smooth), display:smooth }
    } else if (!smooth && (!session.facePick || session.facePick.display)) {
      const points = data.points.map(p => new THREE.Vector3(...p))
      session.facePick = { points, faces: data.faces.map(({ id, corners }) => ({ id, triangles: faceTriangles(corners, points) })) }
    }
    const { points, faces } = session.facePick
    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(new THREE.Vector2(2 * (x - rect.left) / rect.width - 1, 1 - 2 * (y - rect.top) / rect.height), camera)
    if (!root.matrixWorld.determinant()) return null
    const ray = raycaster.ray.applyMatrix4(new THREE.Matrix4().getInverse(root.matrixWorld))
    const hit = new THREE.Vector3()
    let nearest = Infinity, result = null
    for (const { id, triangles } of faces) {
      for (const [a, b, c] of triangles) {
        if (!ray.intersectTriangle(points[a], points[b], points[c], false, hit)) continue
        const z = hit.applyMatrix4(root.matrixWorld).project(camera).z
        if (z >= -1 && z <= 1 && z < nearest) { nearest = z; result = id }
      }
    }
    return result
  }

  async duplicateSelectedFaces () {
    const session = this.session
    if (this.busy || session?.mode !== 'faces' || !session.faceIds.size) throw new Error('Pick PNurbs control faces first.')
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    this.applying = true
    try {
      const copies = await this.services.source.request('geometry.duplicatePNurbsFaces', {
        geometry: source.geometry, attributes: source.attributes, ids: [...session.faceIds]
      })
      if (session !== this.session || source !== session.source) throw aborted()
      const current = await this.services.source.read(doc, root)
      this.assertEditable(doc, root)
      if (current.geometry.data !== source.geometry.data || this.session !== session) throw aborted()
      const payload = { documentId: doc.documentId, objectId: source.objectId, copies, present: true }
      await this.services.getOperations().apply({ type: 'scene.pnurbs_copy', payload }, { label: 'Duplicate PNurbs faces' })
      return copies.length
    } finally { this.applying = false }
  }

  async deleteSelectedComponents (mode) {
    const session = this.session
    const selected = mode === 'faces' ? session?.faceIds : session?.edgeIds
    if (this.busy || session?.mode !== mode || !selected?.size) throw new Error('Pick PNurbs ' + mode + ' first.')
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    const ids = [...selected]
    this.applying = true
    try {
      const operation = mode === 'faces' ? 'geometry.deletePNurbsFaces' : 'geometry.deletePNurbsEdges'
      const remaining = await this.services.source.request(operation, { geometry: source.geometry, ids })
      const current = await this.services.source.read(doc, root)
      this.assertEditable(doc, root)
      if (this.session !== session || session.source !== source || current.geometry.data !== source.geometry.data) throw aborted()
      if (remaining.length) {
        const state = { documentId: doc.documentId, objectId: current.objectId, attributes: current.attributes }
        await this.services.getOperations().executeControlPoints({ ...state, geometry: source.geometry }, { ...state, geometry: remaining[0] }, 'Delete PNurbs ' + mode)
      } else {
        if (!await this.services.deleteSceneObject(root)) throw new Error('Could not remove the PNurbs object.')
        this.stop(false, true)
      }
      return ids.length
    } finally { this.applying = false }
  }

  async unweldSelectedEdges () {
    const session = this.session
    if (this.busy || session?.mode !== 'edges' || !session.edgeIds.size) throw new Error('Pick PNurbs edges first.')
    return this.editPieces(session, 'geometry.unweldPNurbsEdges', { ids: [...session.edgeIds] }, 'Unweld PNurbs edges')
  }

  async startMerge (objects) {
    if (this.busy) throw new Error('Wait for the current geometry edit to finish.')
    const roots = [...new Set(objects.map(object => this.target(object)))]
    if (!roots.length || roots.length > 2 || roots.includes(null)) throw new Error('Select one or two editable PNurbs cages in chain order.')
    const doc = this.documentFor(roots[0])
    for (const root of roots) this.assertEditable(doc, root)
    if (!await this.start(roots[0], 'edges')) throw new Error('Could not open the first cage for edge picking.')
    this.session.mergeNext = roots[1] || roots[0]
  }

  mergeChain () {
    const session = this.session
    if (this.busy || session?.mode !== 'edges' || !session.edgeIds.size) throw new Error('Pick the edges of a boundary chain.')
    const { root, source, doc } = session
    this.assertEditable(doc, root)
    root.updateWorldMatrix(true, false)
    const matrix = root.matrixWorld.clone()
    if (!Number.isFinite(matrix.determinant()) || !matrix.determinant()) throw new Error('The selected placement is not invertible.')
    return { doc, root, source, ids: [...session.edgeIds], matrix, revision: doc.geometryEdits?.get(source.objectId) }
  }

  async setFirstMergeChain () {
    const next = this.session?.mergeNext
    if (!next) throw new Error('Start picking the first merge chain.')
    const first = this.mergeChain()
    if (next === first.root) {
      this.session.edgeIds.clear()
      this.session.bridgeFirst = new Set(first.ids)
      this.draw()
    } else if (!await this.start(next, 'edges')) throw new Error('Could not open the second cage for edge picking.')
    this.session.mergeFirst = first
    delete this.session.mergeNext
  }

  async mergeEdges ({ midpoint = true, creases = true }) {
    const session = this.session
    const first = session?.mergeFirst
    if (!first) throw new Error('Set the first boundary chain before merging.')
    const second = this.mergeChain()
    const parts = first.root === second.root ? [first] : [first, second]
    const { doc, source } = first
    const check = () => {
      if (this.session !== session) throw aborted()
      for (const part of parts) {
        this.assertEditable(doc, part.root)
        part.root.updateWorldMatrix(true, false)
        if (!part.root.matrixWorld.equals(part.matrix) || doc.geometryEdits?.get(part.source.objectId) !== part.revision) throw aborted()
      }
    }
    this.applying = true
    try {
      check()
      for (const part of parts) {
        const latest = await this.services.source.read(doc, part.root)
        if (latest.geometry.data !== part.source.geometry.data) throw aborted()
      }
      const geometry = await this.services.source.request('geometry.mergePNurbsEdges', {
        sources: parts.map(part => ({ geometry: part.source.geometry, matrix: part.matrix.toArray() })),
        first: first.ids, second: second.ids, midpoint, creases, inverse: new THREE.Matrix4().getInverse(first.matrix).toArray()
      })
      const operations = [{ type: 'scene.pnurbs_copy', payload: { documentId: doc.documentId, objectId: source.objectId,
        copies: [], present: true, replacement: {
          before: { geometry: source.geometry, attributes: source.attributes }, after: { geometry, attributes: source.attributes }
        } } }]
      if (parts.length === 2) {
        const removed = [await this.captureWeldSource(doc, second.root)]
        operations.push({ type: 'scene.pnurbs_sources', payload: { documentId: doc.documentId, removed, present: false } })
      }
      check()
      await this.services.getOperations().apply({ type: 'batch', payload: { operations } }, { label: 'Merge PNurbs edges' })
      this.stop(false, true)
    } finally { this.applying = false }
  }

  async weldSelectedVertices ({ coincident, lastTarget, keepCreases, tolerance, removeLamina = true, keepSubdivisionCreases = false }) {
    const session = this.session
    if (this.busy || session?.mode !== 'weld') throw new Error('Select a polygonal PNurbs and start Weld.')
    const selected = [...session.grips]
    if (!coincident && selected.length < 2) throw new Error('Pick at least two control vertices.')
    if (!coincident && lastTarget && selected.length !== 2) throw new Error('Pick two control vertices to weld at the last pick.')
    if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error('Enter a positive tolerance or zero for the document tolerance.')
    const parts = session.parts.map(part => ({ ...part, picks: selected.filter(i => i >= part.offset && i < part.offset + part.count) }))
      .filter(part => coincident || part.picks.length)
    const [first] = parts
    const { doc, source } = first
    // The command keeps the first source placement. The last target is determined
    // by click order even when the object selection was made in a different order.
    let pairTarget = false
    if (!coincident && lastTarget) {
      const grip = selected[selected.length - 1]
      const owner = parts.findIndex(part => part.picks.includes(grip))
      pairTarget = [owner, parts[owner].vertexIds[grip - parts[owner].offset]]
    }
    const check = () => {
      if (session !== this.session) throw aborted()
      for (const part of parts) {
        this.assertEditable(doc, part.root)
        part.root.updateWorldMatrix(true, false)
        if (!part.matrix.equals(part.root.matrixWorld) || doc.geometryEdits?.get(part.source.objectId) !== part.revision) throw aborted()
      }
    }
    this.applying = true
    try {
      check()
      const sourceSets = parts.map(part => selectionSetsOf(part.root))
      const mapSelectionSets = sourceSets.some(sets => sets.objects.length || sets.components.length)
      const [after, ...copies] = await this.services.source.request('geometry.weldPNurbsVertices', {
        mapSelectionSets,
        sources: parts.map((part, i) => {
          const input = { geometry: part.source.geometry, matrix: part.matrix.toArray(), ids: part.picks.map(k => part.vertexIds[k - part.offset]) }
          if (mapSelectionSets) {
            input.gripCount = part.count
            input.objectSets = sourceSets[i].objects
            const cvs = new Map((part.gripKeys || []).map((key, index) => [key, index]))
            input.componentSets = sourceSets[i].components.map(set => ({ name: set.name, members: set.members.map(member => ({
              ...member, cv: member.kind === 'points' ? cvs.get(member.id) : undefined
            })) }))
          }
          return input
        }),
        inverse: new THREE.Matrix4().getInverse(first.matrix).toArray(), attributes: source.attributes,
        tolerance: tolerance || await this.services.source.modelTolerance(doc), coincident, lastTarget: pairTarget, keepCreases, removeLamina, keepSubdivisionCreases
      })
      const before = { geometry: source.geometry, attributes: source.attributes }
      if (after.weldedSets) {
        after.selectionSets = { objects: [...new Set(sourceSets.flatMap(sets => sets.objects))], components: after.weldedSets }
        delete after.weldedSets
      }
      if (after.selectionSets) before.selectionSets = sourceSets[0]
      const operations = [{ type: 'scene.pnurbs_copy', payload: { documentId: doc.documentId, objectId: source.objectId,
        copies, present: true, replacement: { before, after } } }]
      const removed = []
      for (const part of parts.slice(1)) removed.push(await this.captureWeldSource(doc, part.root))
      if (removed.length) operations.push({ type: 'scene.pnurbs_sources', payload: { documentId: doc.documentId, removed, present: false } })
      check()
      await this.services.getOperations().apply({ type: 'batch', payload: { operations } }, { label: 'Weld PNurbs vertices' })
      this.stop(false, true)
      return 1 + copies.length
    } finally { this.applying = false }
  }

  async editPieces (session, operation, options, label) {
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    this.applying = true
    try {
      const [first, ...copies] = await this.services.source.request(operation, {
        geometry: source.geometry, attributes: source.attributes, ...options
      })
      const current = await this.services.source.read(doc, root)
      root.updateWorldMatrix(true, false)
      this.assertEditable(doc, root)
      if (this.session !== session || session.source !== source || current.geometry.data !== source.geometry.data) throw aborted()
      const payload = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, copies, present: true,
        replacement: { before: { geometry: source.geometry, attributes: current.attributes }, after: first } }
      await this.services.getOperations().apply({ type: 'scene.pnurbs_copy', payload }, { label })
      return copies.length + 1
    } finally { this.applying = false }
  }

  async captureWeldSource (doc, root) {
    doc.materializeRenderObject?.(root)
    const libraryIds = new Map(Array.from(weldMaterials(doc), ([uuid, material]) => [material, uuid]))
    const packet = encodeSceneDisplay(root, { local: true, strictTextures: true, libraryIds })
    const display = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(packet)
    })
    const bounds = root.boundingBox
    const indexed = [], linked = []
    const children = new Set()
    root.traverse(part => children.add(part))
    for (const part of doc.objects || []) if (children.has(part)) indexed.push(part.userData.pandauiObjectId)
    doc.objectsByGeometryId?.forEach((part, id) => { if (children.has(part)) linked.push([id, part.userData.pandauiObjectId]) })
    return { objectId: root.userData.pandauiObjectId, parent: root.parent.uuid, index: root.parent.children.indexOf(root),
      matrix: root.matrix.toArray(), visible: root.visible, display, indexed, linked, selectionSets: selectionSetsOf(root),
      bounds: bounds && !bounds.isEmpty() ? [bounds.min.toArray(), bounds.max.toArray()] : null }
  }

  async setWeldSourcesPresent ({ documentId, removed, present }, signal) {
    const doc = this.services.getModelDocuments().find(item => item.documentId === documentId)
    if (!doc || doc.disposed || signal?.aborted) throw aborted()
    const scene = doc.three.middleground
    if (!present) {
      const targets = removed.map(item => this.findStateTarget({ documentId, objectId: item.objectId }).root)
      removeDocumentDisplay(doc, targets)
    } else {
      const prepared = []
      const materialLibrary = weldMaterials(doc)
      try {
        for (const item of removed) {
          const parent = scene.getObjectByProperty('uuid', item.parent)
          if (!parent) throw new Error('The parent of a welded object is missing.')
          const bytes = Uint8Array.from(atob(item.display), c => c.charCodeAt(0))
          const root = decodeSceneDisplay(bytes, { shareBuffer: true, materialLibrary })
          if (item.selectionSets) {
            const sets = item.selectionSets
            applySelectionSets(root, sets, new Set([...sets.objects, ...sets.components.map(entry => entry.name)]))
          }
          prepared.push({ root, parent, item })
          await sceneDisplayReady(root)
          root.visible = item.visible
          root.matrix.fromArray(item.matrix).decompose(root.position, root.quaternion, root.scale)
          if (item.bounds) root.boundingBox = new THREE.Box3(...item.bounds.map(p => new THREE.Vector3(...p)))
        }
        if (signal?.aborted || doc.disposed) throw aborted()
        const liveIds = new Set()
        scene.traverse(part => liveIds.add(part.userData.pandauiObjectId))
        for (const { item, parent } of prepared) {
          if (liveIds.has(item.objectId) || scene.getObjectByProperty('uuid', item.parent) !== parent) throw aborted()
        }
        for (const { root, parent, item } of prepared.sort((a,b) => a.item.index-b.item.index)) {
          parent.add(root)
          parent.children.pop()
          parent.children.splice(item.index, 0, root)
          const parts = new Map()
          root.traverse(part => {
            parts.set(part.userData.pandauiObjectId, part)
            part.userData.localDocumentId = documentId
            if (part.geometry) {
              doc.disposableResources.push(part.geometry)
              if (Number.isFinite(doc.sceneVertices)) doc.sceneVertices += part.geometry.getAttribute('position')?.count || 0
            }
            const bag = part.userData.displayMaterials
            for (const m of [part.material, ...Object.values(bag || {})].flat().filter(Boolean)) {
              if (!doc.disposableResources.includes(m)) doc.disposableResources.push(m)
              for (const texture of Object.values(m).filter(v => v?.isTexture)) {
                if (!doc.disposableResources.includes(texture)) doc.disposableResources.push(texture)
              }
            }
          })
          for (const id of item.indexed) if (parts.has(id)) doc.objects.push(parts.get(id))
          for (const [id, key] of item.linked) if (parts.has(key)) doc.objectsByGeometryId.set(id, parts.get(key))
          root.updateWorldMatrix(true, true)
          doc.configureImportedObject(root, root.fullLayerPath, false)
        }
      } catch (error) {
        const mounted = prepared.filter(entry => entry.root.parent).map(entry => entry.root)
        if (mounted.length) removeDocumentDisplay(doc, mounted)
        for (const { root } of prepared) if (!mounted.includes(root)) disposeSceneDisplay(root)
        throw error
      }
    }
    doc.invalidateLayerObjectIndex()
    this.services.notifyDocumentTree()
    this.services.setDirtyFlag()
  }

  async insertPointSimple () {
    const session = this.session
    if (this.busy || session?.mode !== 'insert' || session.grips.size !== 2) throw new Error('Pick two PNurbs control vertices.')
    const { doc, root, source, data } = session
    this.assertEditable(doc, root)
    root.updateWorldMatrix(true, false)
    const placement = root.matrixWorld.clone()
    const camera = this.services.getCamera()
    camera.updateWorldMatrix(true, false)
    const projection = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).multiply(placement)
    if (!projection.determinant()) throw new Error('The current view or object transform is singular.')
    const screenToLocal = new THREE.Matrix4().getInverse(projection).toArray()
    const ids = Array.from(session.grips, i => data.vertexIds[i])
    this.applying = true
    try {
      const geometry = await this.services.source.request('geometry.insertPNurbsPointSimple', { geometry: source.geometry, ids, screenToLocal })
      if (geometry === null) return false
      const current = await this.services.source.read(doc, root)
      root.updateWorldMatrix(true, false)
      if (this.session !== session || session.source !== source || current.geometry.data !== source.geometry.data || !placement.equals(root.matrixWorld)) throw aborted()
      this.assertEditable(doc, root)
      const state = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, attributes: current.attributes }
      await this.services.getOperations().executeControlPoints({ ...state, geometry: source.geometry }, { ...state, geometry }, 'Insert PNurbs control edge')
      return true
    } finally { this.applying = false }
  }

  subdivideSelectedFaces (exact) {
    if (!exact && this.session?.data.kind !== 'pnurbs') throw new Error('Use Subdivide exact on this PNurbs patch.')
    return this.editSelectedFaces(exact ? 'geometry.subdivideFacesExact' : 'geometry.subdivideFacesSimple', {}, 'Subdivide PNurbs faces')
  }

  async editSelectedFaces (operation, options, label) {
    const session = this.session
    if (this.busy || session?.mode !== 'faces' || !session.faceIds.size) throw new Error('Pick PNurbs control faces first.')
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    this.applying = true
    try {
      const ids = [...session.faceIds]
      const geometry = await this.services.source.request(operation, { geometry: source.geometry, ids, ...options })
      if (this.session !== session || session.source !== source) throw aborted()
      this.assertEditable(doc, root)
      const state = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, attributes: source.attributes }
      await this.services.getOperations().executeControlPoints({ ...state, geometry: source.geometry }, { ...state, geometry }, label)
      return ids.length
    } finally { this.applying = false }
  }

  async bevelSelectedEdges (distance, segments) {
    const session = this.session
    if (this.busy || session?.mode !== 'edges' || session.data.kind !== 'pnurbs' || !session.edgeIds.size)
      throw new Error('Pick interior edges on a polygonal PNurbs object.')
    if (!Number.isFinite(distance) || distance <= 0 || !Number.isInteger(segments) || segments < 1 || segments > 1024)
      throw new Error('Enter a positive bevel distance and 1 to 1024 segments.')
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    root.updateWorldMatrix(true, false)
    const placement = root.matrixWorld.clone()
    if (!placement.determinant()) throw new Error('The object placement is not invertible.')
    const ids = [...session.edgeIds]
    this.applying = true
    try {
      const geometry = await this.services.source.request('geometry.bevelPNurbs', {
        geometry: source.geometry, ids, distance, segments, placement: placement.toArray(),
        inverse: new THREE.Matrix4().getInverse(placement).toArray()
      })
      const current = await this.services.source.read(doc, root)
      this.assertEditable(doc, root)
      root.updateWorldMatrix(true, false)
      if (this.session !== session || session.source !== source || !placement.equals(root.matrixWorld) ||
          current.geometry.data !== source.geometry.data) throw aborted()
      const state = { documentId: doc.documentId, objectId: current.objectId, attributes: current.attributes }
      await this.services.getOperations().executeControlPoints({ ...state, geometry: source.geometry }, { ...state, geometry }, 'Bevel PNurbs edges')
      return ids.length
    } finally { this.applying = false }
  }

  async bridgeSelected (mode, storeFirst, segments) {
    const session = this.session
    if (this.busy || !['edges', 'faces'].includes(mode) || session?.mode !== mode || session.data.kind !== 'pnurbs')
      throw new Error('Start Pick edges or Pick faces on a polygonal PNurbs object.')
    const faces = mode === 'faces'
    const selected = faces ? session.faceIds : session.edgeIds
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    if (!selected.size) throw new Error('Pick at least one component for the bridge group.')
    if (storeFirst) {
      session.bridgeFirst = new Set(selected)
      selected.clear()
      this.draw()
      this.services.status('Pick the second bridge group.')
      return
    }
    if (!session.bridgeFirst) throw new Error('Set the first bridge group before picking the second.')
    if ([...selected].some(id => session.bridgeFirst.has(id))) throw new Error('The two bridge groups must be disjoint.')
    if (!Number.isInteger(segments) || segments < 1 || segments > 1024) throw new Error('Choose 1 to 1024 bridge segments.')
    this.applying = true
    try {
      const geometry = await this.services.source.request('geometry.bridgePNurbs', {
        geometry: source.geometry, faces, first: [...session.bridgeFirst], second: [...selected], segments
      })
      this.assertEditable(doc, root)
      const current = await this.services.source.read(doc, root)
      if (this.session !== session || session.source !== source || current.geometry.data !== source.geometry.data) throw aborted()
      const state = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, attributes: source.attributes }
      await this.services.getOperations().executeControlPoints(
        { ...state, geometry: source.geometry }, { ...state, geometry }, 'Bridge PNurbs')
    } finally { this.applying = false }
  }

  async extrudeSelected (mode, segments, plane, alongPath = false) {
    const session = this.session
    if (this.busy || !session || session.mode !== mode || session.data.kind !== 'pnurbs') {
      throw new Error('Pick components on an editable polygonal PNurbs control net first.')
    }
    const faces = mode === 'faces'
    const ids = [...(faces ? session.faceIds : session.edgeIds)]
    if (!ids.length) throw new Error(faces ? 'Pick at least one face.' : 'Pick at least one boundary edge.')
    if (!Number.isInteger(segments) || segments < 1 || segments > 1024) throw new Error('Choose 1 to 1024 segments.')
    if (!alongPath && !['Surface', 'XY', 'XZ', 'YZ'].includes(plane)) throw new Error('Choose where to pick the two points.')
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    root.updateWorldMatrix(true, false)
    const placement = root.matrixWorld.clone()
    if (!placement.determinant()) throw new Error('The object placement is not invertible.')
    this.services.status(alongPath ? 'Pick the extrusion path curve.' : 'Pick the extrusion base point.')
    const picked = await new Promise(resolve => { this.extrusionPick = { plane, alongPath, resolve } })
    if (!picked) return 0
    const inverse = new THREE.Matrix4().getInverse(placement)
    this.applying = true
    try {
      const input = { geometry: source.geometry, faces, ids, segments }
      if (alongPath) {
        const path = await this.services.source.read(picked.doc, picked.root, { allowDisplayPart: true })
        input.path = path.geometry
        input.pathPlacement = picked.matrix.toArray()
        input.placement = placement.toArray()
        input.inverse = inverse.toArray()
      } else {
        input.offset = picked[1].applyMatrix4(inverse).sub(picked[0].applyMatrix4(inverse)).toArray()
      }
      const geometry = await this.services.source.request('geometry.extrudePNurbs', input)
      if (alongPath) {
        picked.root.updateWorldMatrix(true, false)
        if (picked.doc.disposed || this.documentFor(picked.root) !== picked.doc ||
          !picked.matrix.equals(picked.root.matrixWorld) || picked.doc.geometryEdits?.get(picked.id) !== picked.revision) throw aborted()
      }
      this.assertEditable(doc, root)
      root.updateWorldMatrix(true, false)
      if (this.session !== session || session.source !== source || !placement.equals(root.matrixWorld)) throw aborted()
      const state = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, attributes: source.attributes }
      await this.services.getOperations().executeControlPoints(
        { ...state, geometry: source.geometry }, { ...state, geometry }, alongPath ? 'Extrude PNurbs along curve' : 'Extrude PNurbs')
      return ids.length
    } finally { this.applying = false }
  }

  pickExtrusionPath (hits) {
    for (const hit of hits) {
      if (!hit.object.isLine) continue
      let root = this.target(hit.object)
      if (!root) {
        root = hit.object
        while (root && !root.userData?.sourceGeometryId) root = root.parent
      }
      const doc = this.documentFor(root)
      if (!doc || root === this.session.root) continue
      const type = root.userData.geometryType || hit.object.userData.geometryType || root.userData.originalType || ''
      if (!/curve|line|arc|circle/i.test(type)) continue
      root.updateWorldMatrix(true, false)
      const id = root.userData.pandauiObjectId
      const pick = this.extrusionPick
      this.extrusionPick = null
      pick.resolve({ doc, root, id, matrix: root.matrixWorld.clone(), revision: doc.geometryEdits?.get(id) })
      return
    }
    this.services.status('Pick a visible source curve for the extrusion path.')
  }

  pickExtrusionPoint (point) {
    const pick = this.extrusionPick
    if (!point) return
    if (!pick.base) {
      pick.base = point
      this.services.status('Pick the extrusion end point.')
    } else if (!point.equals(pick.base)) {
      this.extrusionPick = null
      this.services.clearModelingPreview()
      pick.resolve([pick.base, point])
    } else this.services.status('Choose an end point different from the base point.')
  }

  capturedSetMembers () {
    const session = this.session
    const byRoot = new Map()
    if (!session) return byRoot
    if (session.parts) {
      for (const part of session.parts) {
        const members = []
        for (const i of session.grips) {
          if (i < part.offset || i >= part.offset + part.count) continue
          const id = (part.gripKeys || part.vertexIds)?.[i - part.offset]
          if (id == null || (!part.gripKeys && !/^(PNurbs|SubD)$/i.test(part.root.userData.geometryType)))
            throw new Error('This grip has no unique persistent identifier.')
          members.push({ kind: 'points', id, vertices: [id] })
        }
        if (members.length) byRoot.set(part.root, members)
      }
      return byRoot
    }
    const { data, mode } = session
    let ids
    if (mode === 'edges') ids = session.edgeIds
    else if (mode === 'faces') ids = session.faceIds
    else {
      const indices = session.grips || session.savedGrips ||
        (mode === 'weights' ? session.weightGrips : session.selected >= 0 ? [session.selected] : [])
      ids = Array.from(indices, i => (data.vertexIds || data.gripKeys)?.[i])
    }
    if (Array.from(ids).some(id => id == null) || (!data.vertexIds && !data.gripKeys && Array.from(ids).length)) throw new Error('The selected components have no unique persistent identifiers.')
    const kind = mode === 'edges' || mode === 'faces' ? mode : 'points'
    const members = componentMembers(data, kind)
    byRoot.set(session.root, Array.from(ids, id => ({ kind, id, vertices: members.get(id).vertices })))
    return byRoot
  }

  async restoreMultiGripSet (components) {
    await this.startGripSelection(components.map(item => item.root), 'selection')
    const session = this.session
    const bounds = new THREE.Box3()
    let missing = 0
    for (const [i, part] of session.parts.entries()) {
      const indices = new Map(Array.from(part.gripKeys || part.vertexIds || [], (id, local) => [id, part.offset + local]))
      for (const record of components[i].members) {
        const index = indices.get(record.id)
        if (index === undefined) { missing++; continue }
        session.grips.add(index)
        bounds.expandByPoint(new THREE.Vector3(...session.data.points[index]))
      }
    }
    this.draw()
    return { bounds, count: session.grips.size, missing }
  }

  async restoreSetMembers (root, records) {
    const mode = ['edges', 'faces', 'points'].find(kind => records.some(record => record.kind === kind))
    if (!await this.start(root, mode, true)) throw new Error('Could not open the saved component selection.')
    const session = this.session
    session.transformComponents = session.data.kind === 'pnurbs' || !!session.data.gripOwner
    const current = componentMembers(session.data, mode)
    const matches = [], bounds = new THREE.Box3()
    let missing = 0
    for (const record of records.filter(item => item.kind === mode)) {
      const member = current.get(record.id)
      if (!member || !sameBoundary(record.vertices, member.vertices)) { missing++; continue }
      matches.push(member)
      for (const i of member.corners) bounds.expandByPoint(new THREE.Vector3(...session.data.points[i]).applyMatrix4(root.matrixWorld))
    }
    if (mode === 'points') {
      session.savedGrips = new Set(matches.map(item => item.corners[0]))
      if (matches.length === 1) {
        session.selected = matches[0].corners[0]
        if (!session.transformComponents) this.attachPointHandle(session)
      }
    } else {
      const selected = mode === 'edges' ? session.edgeIds : session.faceIds
      for (const member of matches) selected.add(member.id)
    }
    this.attachComponentHandle()
    this.draw()
    return { bounds, count: matches.length, missing }
  }

  async objectSelectionSet (action, name, selection) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    if (!['Save', 'Load', 'Add', 'Clear', 'List'].includes(action)) throw new Error('Unknown selection set action.')
    name = String(name ?? '').trim()
    if (action !== 'List' && (!name || name.startsWith('TSplinesR7.'))) throw new Error('Enter a non-reserved selection set name.')
    const editable = new Set(), names = new Set()
    const saving = action === 'Save' || action === 'Add'
    const captured = saving ? this.capturedSetMembers() : new Map()
    for (const doc of this.services.getModelDocuments()) {
      if (doc.renderOnly || doc.disposed) continue
      doc.three.middleground.traverse(root => {
        if (!root.userData?.importedModelObject || !root.userData.sourceGeometryId ||
          (!/^(PNurbs|SubD)$/i.test(root.userData.geometryType) && !captured.get(root)?.length &&
            !root.userData.pnurbsObjectSets?.length && !root.userData.pnurbsComponentSets?.length)) return
        for (const value of root.userData.pnurbsObjectSets || []) names.add(value)
        for (const set of root.userData.pnurbsComponentSets || []) names.add(set.name)
        if (this.documentFor(root) !== doc || sceneObjectLocked(root)) return
        for (let item = root; item; item = item.parent) {
          if (!item.visible || item.userData.readOnly || item.userData.nodePreview || item.userData.pandauiHidden) return
        }
        editable.add(root)
      })
    }
    if (action === 'List') return { status: [...names].sort().join(', ') || 'No named object sets' }
    const selected = new Set(selection.map(object => this.target(object)).filter(root => editable.has(root)))
    const objects = [], components = []
    for (const root of editable) {
      const sets = new Set(root.userData.pnurbsObjectSets)
      const previous = sets.has(name)
      if (action === 'Save' || action === 'Clear') sets.delete(name)
      if ((action === 'Save' || action === 'Add') && selected.has(root)) sets.add(name)
      if (previous !== sets.has(name)) {
        if (sets.size) root.userData.pnurbsObjectSets = [...sets]
        else delete root.userData.pnurbsObjectSets
      }
      if (sets.has(name)) objects.push(root)
      const entries = root.userData.pnurbsComponentSets || []
      let members = entries.find(set => set.name === name)?.members || []
      if (action === 'Save' || action === 'Clear') members = []
      const picked = captured.get(root)
      if (picked?.length) {
        const unique = new Map([...members, ...picked].map(member => [member.kind + '/' + member.id, member]))
        members = [...unique.values()]
      }
      if (action !== 'Load') {
        const next = entries.filter(set => set.name !== name)
        if (members.length) next.push({ name, members })
        if (next.length) root.userData.pnurbsComponentSets = next
        else delete root.userData.pnurbsComponentSets
      }
      if (members.length) components.push({ root, members })
    }
    if (action === 'Load' && components.length) {
      const focus = components.find(item => selected.has(item.root)) || components[0]
      const multiGrip = components.length > 1 && components.every(item => item.members.every(member => member.kind === 'points'))
      const restored = multiGrip ? await this.restoreMultiGripSet(components) : await this.restoreSetMembers(focus.root, focus.members)
      const focused = components.length > 1 && !multiGrip ? ' · editing 1 of ' + components.length + ' component groups' : ''
      const componentRoots = multiGrip ? components.map(item => item.root) : [focus.root]
      return { objects, componentRoots, bounds: restored.bounds, focus: focus.root, status: name + ' · ' + restored.count + ' component(s)' +
        (restored.missing ? ' · ' + restored.missing + ' changed or removed' : '') + focused }
    }
    return { objects: action === 'Load' ? objects : null, status: name + ' · ' + objects.length + ' object(s)' }
  }

  knifeProjection () {
    const camera = this.services.getCamera()
    camera.updateWorldMatrix(true, false)
    const { width, height } = this.services.domElement.getBoundingClientRect()
    // Screen XY in CSS pixels from the upper left. WebGL's near plane maps to zero.
    return new THREE.Matrix4().set(
      width/2,0,0,width/2, 0,-height/2,0,height/2, 0,0,0.5,0.5, 0,0,0,1
    ).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse)
  }

  pickKnifePoint (clientX, clientY) {
    const pick = this.knifePick
    if (!pick) return
    const rect = this.services.domElement.getBoundingClientRect()
    const point = new THREE.Vector2(clientX-rect.left, clientY-rect.top)
    if (!pick.start) {
      pick.start = point
      this.services.clearModelingPreview()
      this.services.status('Pick the end of the knife stroke. Esc cancels.')
    } else if (pick.start.distanceTo(point) >= 1) {
      this.knifePick = null
      this.services.clearModelingPreview()
      // Use the viewport in which the user confirmed the displayed screen-space stroke.
      pick.resolve({ projection: this.knifeProjection(), stroke: [...pick.start.toArray(), ...point.toArray()] })
    }
  }

  async appendFace (object) {
    if (this.busy) return
    const root = this.target(object)
    const doc = this.documentFor(root)
    this.assertEditable(doc, root)
    this.stop(false)
    const loading = this.loading = new AbortController()
    let grips, tolerance, revision
    try {
      const source = await this.services.source.read(doc, root, loading)
      revision = source.geometry.data
      grips = await this.services.source.request('geometry.pnurbsGripPositions', { geometry: source.geometry }, loading)
      tolerance = await this.services.source.modelTolerance(doc)
      if (this.loading !== loading) return
    } finally { if (this.loading === loading) this.loading = null }
    root.updateWorldMatrix(true, false)
    const matrix = root.matrixWorld.clone()
    const sites = grips.points.map(p => new THREE.Vector3(...p).applyMatrix4(matrix))
    this.services.domElement.focus()
    this.services.status('Pick the first corner of the new face. Esc cancels.')
    const polygon = await new Promise(resolve => { this.appendPick = { sites, points: [], tolerance, resolve } })
    if (!polygon) return
    const changed = await this.editPNurbsObjects([root], 'geometry.appendPNurbsFace', 'Append PNurbs face', (root, source) => {
      if (!matrix.equals(root.matrixWorld) || source.geometry.data !== revision) throw aborted()
      return { points: polygon.flatMap(p => p.toArray()), placement: matrix.toArray(), tolerance }
    })
    this.services.status(changed ? 'Appended one PNurbs face.' : 'The polygon did not add a face.')
  }

  appendSnapPoint (clientX, clientY) {
    const pick = this.appendPick
    const rect = this.services.domElement.getBoundingClientRect()
    const projection = this.knifeProjection()
    const projected = new THREE.Vector3()
    let closest, distance = 10
    const consider = site => {
      projected.copy(site).applyMatrix4(projection)
      if (projected.z < 0 || projected.z > 1) return
      const pixels = Math.hypot(clientX - rect.left - projected.x, clientY - rect.top - projected.y)
      if (pixels < distance) { closest = site; distance = pixels }
    }
    if (pick.points.length >= 3) consider(pick.points[0])
    pick.sites.forEach(consider)
    return closest
  }

  pickAppendPoint (point) {
    const pick = this.appendPick
    if (!pick || !point) return
    if (pick.points.length >= 3 && point.distanceTo(pick.points[0]) <= pick.tolerance) {
      this.finishAppend()
      return
    }
    if (pick.points.some(p => p.distanceTo(point) <= pick.tolerance)) return
    pick.points.push(point.clone())
    this.services.status(pick.points.length >= 3 ? 'Pick another corner, click the first corner or press Enter to finish.' : 'Pick the next corner of the face.')
  }

  finishAppend () {
    const pick = this.appendPick
    if (!pick || pick.points.length < 3) return
    this.appendPick = null
    this.services.clearModelingPreview()
    pick.resolve(pick.points)
  }

  async knife (objects) {
    if (this.busy) return
    const roots = [...new Set(objects.map(o => this.target(o)))]
    if (!roots.length) throw new Error('Select a PNurbs control cage.')
    this.stop(false)
    for (const root of roots) this.assertEditable(this.documentFor(root), root)
    this.services.status('Pick the start of the knife stroke. Esc cancels.')
    this.services.domElement.focus()
    const picked = await new Promise(resolve => { this.knifePick = { resolve } })
    if (!picked) return
    const changed = await this.editPNurbsObjects(roots, 'geometry.knifePNurbs', 'Knife PNurbs', root => {
      const projection = picked.projection.clone().multiply(root.matrixWorld)
      if (!projection.determinant()) throw new Error('The current view or object transform is singular.')
      return { stroke: picked.stroke, screenToLocal: new THREE.Matrix4().getInverse(projection).toArray() }
    })
    this.services.status(changed ? 'Knife updated ' + changed + ' PNurbs object(s).' : 'The stroke did not cut the selected control cage.')
  }

  async editPNurbsObjects (objects, operation, label, placementInputs) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    const roots = new Set(objects.map(object => this.target(object)))
    if (!roots.size) throw new Error('Select one or more PNurbs objects.')
    this.applying = true
    let changed = 0
    const errors = []
    try {
      for (const root of roots) {
        try {
          const doc = this.documentFor(root)
          this.assertEditable(doc, root)
          const source = await this.services.source.read(doc, root)
          if (placementInputs) root.updateWorldMatrix(true, false)
          const placement = placementInputs && root.matrixWorld.clone()
          const geometry = await this.services.source.request(operation, {
            geometry: source.geometry, attributes: source.attributes, ...placementInputs?.(root, source)
          })
          if (geometry === null) continue
          this.assertEditable(doc, root)
          const current = await this.services.source.read(doc, root)
          if (placement) {
            root.updateWorldMatrix(true, false)
            if (!root.matrixWorld.equals(placement)) throw aborted()
          }
          if (current.geometry.data !== source.geometry.data) throw new Error('The selected geometry changed during the edit.')
          const state = { objectId: current.objectId, documentId: doc.documentId, attributes: current.attributes }
          if (Array.isArray(geometry)) {
            const [first, ...copies] = geometry
            const payload = { documentId: state.documentId, objectId: state.objectId, copies, present: true,
              replacement: { before: { geometry: source.geometry, attributes: current.attributes }, after: first } }
            await this.services.getOperations().apply({ type: 'scene.pnurbs_copy', payload }, { label })
          } else {
            await this.services.getOperations().executeControlPoints(
              { ...state, geometry: source.geometry }, { ...state, geometry }, label)
          }
          changed++
        } catch (error) { errors.push(error.message) }
      }
    } finally { this.applying = false }
    if (errors.length) throw new Error(changed + ' modified, ' + errors.length + ' failed. ' + errors[0])
    return changed
  }

  async convertObjects (objects, copy = true) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    const roots = [...new Set(objects.map(object => this.target(object)))]
    if (!roots.length) throw new Error('Select one or more PNurbs objects.')
    if (this.active) this.stop(false)
    this.applying = true
    const converted = [], errors = []
    try {
      for (const root of roots) {
        try {
          const doc = this.documentFor(root)
          this.assertEditable(doc, root)
          const source = await this.services.source.read(doc, root)
          const copyId = copy ? THREE.MathUtils.generateUUID() : null
          const result = await this.services.source.request('geometry.convertPNurbs', { geometry: source.geometry, attributes: source.attributes, copyId })
          this.assertEditable(doc, root)
          const current = await this.services.source.read(doc, root)
          if (current.geometry.data !== source.geometry.data) throw new Error('The geometry changed during conversion.')
          const target = { documentId: doc.documentId, objectId: source.objectId }
          if (copy) {
            const payload = { ...target, ...result, copyId, present: true }
            await this.services.getOperations().apply({ type: 'scene.pnurbs_copy', payload }, { label: 'Copy PNurbs as NURBS' })
            converted.push(this.findStateTarget({ ...target, objectId: doc.documentId + ':object:' + copyId + ':0' }).root)
          } else {
            const originalTypes = {}
            for (const key of placementTypeKeys) originalTypes[key] = root.userData[key] ?? null
            await this.services.getOperations().executeControlPoints(
              { ...target, geometry: source.geometry, attributes: source.attributes, types: originalTypes },
              { ...target, ...result, types: { geometryType: 'Brep', originalType: 'Brep', definitionObjectType: 'Brep', subdDisplayMode: null } }, 'Replace PNurbs with NURBS')
            converted.push(root)
          }
        } catch (error) { errors.push(error.message) }
      }
      if (converted.length) this.services.selectConverted(converted)
      if (errors.length) throw new Error(converted.length + ' converted, ' + errors.length + ' failed. ' + errors[0])
      return converted.length
    } finally { this.applying = false }
  }

  async meshObjects (objects, { divisions = 4, useTolerance = false, tolerance = 0 } = {}) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    const roots = [...new Set(objects.map(object => this.target(object)))]
    if (!roots.length) throw new Error('Select one or more PNurbs objects.')
    if (useTolerance ? !Number.isFinite(tolerance) || tolerance < 0 : !Number.isInteger(divisions) || divisions < 1 || divisions > 64)
      throw new Error(useTolerance ? 'Enter a positive tolerance or zero for the document tolerance.' : 'Choose 1 to 64 divisions per face.')
    const doc = this.documentFor(roots[0])
    const copies = [], snapshots = []
    if (this.active) this.stop(false)
    this.applying = true
    try {
      for (const root of roots) {
        this.assertEditable(doc, root)
        const source = await this.services.source.read(doc, root)
        const copyId = THREE.MathUtils.generateUUID().toLowerCase()
        root.updateWorldMatrix(true,false)
        const matrix = root.matrixWorld.clone()
        if (useTolerance && !matrix.determinant()) throw new Error('The selected placement is not invertible.')
        const result = await this.services.source.request('geometry.meshPNurbs', {
          geometry: source.geometry, attributes: source.attributes, copyId,
          divisions: useTolerance ? 0 : divisions,
          tolerance: useTolerance ? tolerance || await this.services.source.modelTolerance(doc) : 0,
          placement: useTolerance ? matrix.toArray() : null,
          inverse: useTolerance ? new THREE.Matrix4().getInverse(matrix).toArray() : null
        })
        copies.push({ ...result, copyId, objectId: source.objectId })
        snapshots.push({ root, source, matrix })
      }
      for (const { root, source, matrix } of snapshots) {
        this.assertEditable(doc, root)
        const current = await this.services.source.read(doc,root)
        root.updateWorldMatrix(true,false)
        if (source.geometry.data !== current.geometry.data || !matrix.equals(root.matrixWorld)) throw aborted()
      }
      const payload = { documentId: doc.documentId, objectId: copies[0].objectId, copies, present: true }
      await this.services.getOperations().apply({ type: 'scene.pnurbs_copy', payload }, { label: 'Mesh selected PNurbs' })
      return copies.length
    } finally { this.applying = false }
  }

  async thickenObject (objects, distance, treatment) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    const roots = new Set(objects.map(object => this.target(object)))
    if (roots.size !== 1 || roots.has(null)) throw new Error('Select one editable PNurbs object.')
    if (!Number.isFinite(distance) || distance === 0) throw new Error('Enter a finite nonzero thickness.')
    if (!Number.isInteger(treatment) || treatment < 0 || treatment > 2) throw new Error('Choose a boundary treatment.')
    const [root] = roots
    const doc = this.documentFor(root)
    this.assertEditable(doc, root)
    root.updateWorldMatrix(true, false)
    const placement = root.matrixWorld.clone()
    if (!placement.determinant()) throw new Error('The object placement is not invertible.')
    if (this.active) this.stop(false)
    this.applying = true
    try {
      const source = await this.services.source.read(doc, root)
      const geometry = await this.services.source.request('geometry.thickenPNurbs', {
        geometry: source.geometry, distance, treatment, placement: placement.toArray(),
        inverse: new THREE.Matrix4().getInverse(placement).toArray()
      })
      const current = await this.services.source.read(doc, root)
      this.assertEditable(doc, root)
      root.updateWorldMatrix(true, false)
      if (!placement.equals(root.matrixWorld) || current.geometry.data !== source.geometry.data) throw aborted()
      const state = { documentId: doc.documentId, objectId: current.objectId, attributes: current.attributes }
      const originalTypes = Object.fromEntries(placementTypeKeys.map(key => [key, root.userData[key] ?? null]))
      const types = { geometryType: 'PNurbs', originalType: 'PNurbs', definitionObjectType: 'PNurbs', subdDisplayMode: root.userData.subdDisplayMode || 'smooth' }
      await this.services.getOperations().executeControlPoints(
        { ...state, geometry: source.geometry, types: originalTypes }, { ...state, geometry, types }, 'Thicken PNurbs')
    } finally { this.applying = false }
  }

  async fromCurveNetwork (objects, command, maxSides, radius) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    if (['skin', 'fromLines'].includes(command) && (!Number.isInteger(maxSides) || maxSides < 3 || maxSides > 64)) throw new Error('Choose a side limit between 3 and 64.')
    if (command === 'pipe' && (!Number.isFinite(radius) || radius <= 0)) throw new Error('Choose a positive pipe radius.')
    const roots = [...new Set(objects.flatMap(object => object.userData.curveNetworkId ? object.children : [object])
      .map(object => this.target(object)))]
    const doc = this.documentFor(roots[0])
    if (!doc || roots.includes(null)) throw new Error('Select a curve network in one editable document.')
    if (this.active) this.stop(false)
    this.applying = true
    try {
      const scene = doc.three.middleground
      scene.updateWorldMatrix(true, false)
      if (!scene.matrixWorld.determinant()) throw new Error('The document placement is not invertible.')
      const inverse = new THREE.Matrix4().getInverse(scene.matrixWorld)
      const placements = roots.map(root => {
        this.assertEditable(doc, root)
        root.updateWorldMatrix(true, false)
        return inverse.clone().multiply(root.matrixWorld)
      })
      const profiles = [], revisions = []
      let attributes
      for (const [i, root] of roots.entries()) {
        const source = await this.services.source.read(doc, root)
        attributes ||= source.attributes
        profiles.push({ geometry: source.geometry, matrix: placements[i].toArray() })
        revisions.push(doc.geometryEdits?.get(source.objectId))
      }
      const tolerance = command === 'loft' ? undefined : await this.services.source.modelTolerance(doc)
      const operation = { pipe: 'geometry.pnurbsPipe', loft: 'geometry.pnurbsLoft', skin: 'geometry.pnurbsSkin', fromLines: 'geometry.pnurbsFromLines' }[command]
      const copies = await this.services.source.request(operation, { profiles, maxSides, radius, tolerance, attributes })
      scene.updateWorldMatrix(true, false)
      const currentInverse = new THREE.Matrix4().getInverse(scene.matrixWorld)
      for (const [i, root] of roots.entries()) {
        this.assertEditable(doc, root)
        root.updateWorldMatrix(true, false)
        if (!currentInverse.clone().multiply(root.matrixWorld).equals(placements[i]) ||
            doc.geometryEdits?.get(root.userData.pandauiObjectId) !== revisions[i]) throw aborted()
      }
      const payload = { copies, documentSpace: true, present: true, documentId: doc.documentId, objectId: roots[0].userData.pandauiObjectId }
      const label = { pipe: 'Pipe selected curves', loft: 'Loft selected curves', skin: 'Skin curve network', fromLines: 'Create PNurbs from lines' }[command]
      await this.services.getOperations().apply({ type: 'scene.pnurbs_copy', payload }, { label })
      return copies.length
    } finally { this.applying = false }
  }

  async extrudeLines (objects, plane) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    if (!['Surface', 'XY', 'XZ', 'YZ'].includes(plane)) throw new Error('Choose a picking plane.')
    const roots = [...new Set(objects.map(object => {
      let root = object
      while (root && !root.userData?.sourceGeometryId) root = root.parent
      return root
    }))]
    const doc = this.documentFor(roots[0])
    if (!roots.length || !doc) throw new Error('Select curves in one editable document.')
    const profiles = roots.map(root => {
      this.assertEditable(doc, root)
      root.updateWorldMatrix(true, false)
      return { root, matrix: root.matrixWorld.clone(), revision: doc.geometryEdits?.get(root.userData.pandauiObjectId) }
    })
    if (this.active) this.stop(false)
    this.services.detachGumball()
    this.services.status('Pick the extrusion base point.')
    const points = await new Promise(resolve => { this.extrusionPick = { plane, resolve } })
    if (!points) return 0
    this.applying = true
    try {
      doc.three.middleground.updateWorldMatrix(true, false)
      const documentMatrix = doc.three.middleground.matrixWorld.clone()
      if (!documentMatrix.determinant()) throw new Error('The document placement is not invertible.')
      const inverse = new THREE.Matrix4().getInverse(documentMatrix)
      const offset = points[1].applyMatrix4(inverse).sub(points[0].applyMatrix4(inverse)).toArray()
      const sources = []
      let attributes
      for (const { root, matrix } of profiles) {
        const source = await this.services.source.read(doc, root, { allowDisplayPart: true })
        attributes ||= source.attributes
        sources.push({ geometry: source.geometry, matrix: inverse.clone().multiply(matrix).toArray() })
      }
      const { curves, layerIndex } = await this.services.source.request('geometry.extrudeLines', { profiles: sources, offset, attributes })
      for (const { root, matrix, revision } of profiles) {
        this.assertEditable(doc, root)
        root.updateWorldMatrix(true, false)
        if (!matrix.equals(root.matrixWorld) || revision !== doc.geometryEdits?.get(root.userData.pandauiObjectId)) throw aborted()
      }
      if (!documentMatrix.equals(doc.three.middleground.matrixWorld)) throw aborted()
      const edges = curves.map((geometry, i) => ({ id: THREE.MathUtils.generateUUID().toLowerCase(), geometry, number: i+1 }))
      const payload = { documentId: doc.documentId, groupId: THREE.MathUtils.generateUUID().toLowerCase(),
        edges, layer: roots[0].fullLayerPath, layerIndex, present: true }
      await this.services.getOperations().apply({ type: 'scene.control_polygon', payload }, { label: 'Extrude curves into a line network' })
      return edges.length
    } finally { this.applying = false }
  }

  async extractPolygon (objects) {
    if (this.busy) throw new Error('Wait for the active geometry edit to finish.')
    const roots = new Set(objects.map(object => this.target(object)))
    if (roots.size !== 1) throw new Error('Select one PNurbs object.')
    const [root] = roots
    const doc = this.documentFor(root)
    this.assertEditable(doc, root)
    this.applying = true
    try {
      const source = await this.services.source.read(doc, root)
      const result = await this.services.source.request('geometry.extractPNurbsEdges', { geometry: source.geometry, attributes: source.attributes })
      this.assertEditable(doc, root)
      const current = await this.services.source.read(doc, root)
      if (current.geometry.data !== source.geometry.data) throw new Error('The source changed during control edge extraction.')
      root.updateWorldMatrix(true, false)
      const placement = new THREE.Matrix4().getInverse(doc.three.middleground.matrixWorld).multiply(root.matrixWorld)
      const edges = Array.from(result.ids, (number, i) => {
        const start = new THREE.Vector3().fromArray(result.positions, 6*i).applyMatrix4(placement)
        const end = new THREE.Vector3().fromArray(result.positions, 6*i+3).applyMatrix4(placement)
        if (start.equals(end)) throw new Error('A control edge collapsed under the placement transform.')
        return { id: THREE.MathUtils.generateUUID().toLowerCase(), number, start: start.toArray(), end: end.toArray() }
      })
      if (edges.length) {
        const payload = { documentId: doc.documentId, edges, layer: root.fullLayerPath, layerIndex: result.layerIndex, present: true }
        await this.services.getOperations().apply({ type: 'scene.control_polygon', payload }, { label: 'Extract PNurbs control polygon' })
      }
      return { count: edges.length, collapsed: result.collapsed }
    } finally { this.applying = false }
  }

  async applyPolygon (payload, signal) {
    const doc = this.services.getModelDocuments().find(doc => doc.documentId === payload.documentId)
    if (!doc || doc.disposed || doc.localImportInProgress || doc.remeshStream) throw new Error('The document is unavailable for editing.')
    const { edges } = payload
    if (payload.present) {
      const group = await this.services.source.addControlEdges(doc, payload, signal)
      if (group) this.services.selectObject(group)
    } else {
      const targets = new Map(edges.map(edge => [edge.id, null]))
      doc.three.middleground.traverse(part => {
        if (part.userData.importedModelObject && targets.has(part.userData.sourceGeometryId)) targets.set(part.userData.sourceGeometryId, part)
      })
      const roots = [...targets.values()]
      if (roots.includes(null)) throw new Error('An extracted curve is missing from the document.')
      const group = payload.groupId && roots[0].parent
      if (group && (group.userData.curveNetworkId !== payload.groupId || roots.some(root => root.parent !== group) || roots.length !== group.children.length))
        throw new Error('The extrusion network group has changed.')
      if (group) await this.services.source.removeCurveGroup(doc, payload.groupId, signal)
      this.services.selectObject(null)
      removeDocumentDisplay(doc, group || roots)
      for (const part of roots) {
        doc.geometryEdits?.delete(part.userData.pandauiObjectId)
        this.services.source.forgetCopy(doc, part.userData.sourceGeometryId)
      }
    }
    doc.invalidateLayerObjectIndex()
    this.services.notifyDocumentTree()
    this.services.setDirtyFlag()
  }

  async applyCopy (payload, signal) {
    const { doc, root } = this.findStateTarget(payload)
    const pieces = payload.copies || [payload]
    const ids = pieces.map(piece => piece.copyId)
    if ((!ids.length && !payload.replacement) || ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('Invalid PNurbs copy IDs.')
    const removeCopies = targets => {
      removeDocumentDisplay(doc, targets)
      for (const copy of targets) {
        doc.geometryEdits?.delete(copy.userData.pandauiObjectId)
        this.services.source.forgetCopy(doc, copy.userData.sourceGeometryId)
      }
      doc.invalidateLayerObjectIndex()
    }
    const replacement = payload.replacement?.[payload.present ? 'after' : 'before']
    const replaceOriginal = prepared => {
      if (this.session?.root === root) this.stop(false, true)
      this.services.source.apply(doc, root, replacement, prepared)
      if (replacement.selectionSets) {
        const { before, after } = payload.replacement
        const names = new Set([before, after].flatMap(state => [
          ...state.selectionSets.objects, ...state.selectionSets.components.map(entry => entry.name)
        ]))
        applySelectionSets(root, replacement.selectionSets, names)
      }
    }
    if (!payload.present) {
      const targets = ids.map(id => this.findStateTarget({
        documentId: doc.documentId, objectId: doc.documentId + ':object:' + id + ':0'
      }).root)
      if (replacement) {
        const prepared = await this.services.source.prepare(doc, root, replacement, { signal })
        try { replaceOriginal(prepared) } finally { prepared.dispose() }
      }
      this.services.selectObject(root)
      removeCopies(targets)
    } else {
      if (ids.some(id => doc.importedGeometrySources.has(id))) throw new Error('A PNurbs copy already exists.')
      const prepared = [], added = []
      let first
      try {
        if (replacement) first = await this.services.source.prepare(doc, root, replacement, { signal })
        for (const piece of pieces) {
          const original = piece.objectId ? this.findStateTarget({ documentId: doc.documentId, objectId: piece.objectId }).root : root
          prepared.push(await this.services.source.prepare(doc, original, piece, { signal }))
        }
        for (let i = 0; i < pieces.length; i++) {
          added.push(this.services.source.addConvertedCopy(doc, prepared[i].root, ids[i], prepared[i], payload.documentSpace, pieces[i].name))
          if (pieces[i].selectionSets) applySelectionSets(added[i], pieces[i].selectionSets, new Set())
        }
        if (first) {
          replaceOriginal(first)
          this.services.selectConverted([root, ...added])
        } else if (payload.copies) this.services.selectConverted(added)
        else this.services.selectObject(added[0])
      } catch (error) {
        if (added.length) removeCopies(added)
        throw error
      } finally {
        first?.dispose()
        for (const item of prepared) item.dispose()
      }
    }
    this.services.notifyDocumentTree()
    this.services.setDirtyFlag()
  }

  async editSurfaceLayout (action, command = 'surface-layout') {
    const session = this.session
    const curvature = command === 'curvature-graph-edges'
    const label = curvature ? 'curvature graph edges' : 'surface layout'
    if (this.busy || session?.mode !== 'edges') throw new Error('Start Pick edges on an editable PNurbs object.')
    if (!Number.isInteger(action) || action < 0 || action > (curvature ? 2 : 3)) throw new Error('Choose a valid edge set action.')
    if (action === 1 && !session.edgeIds.size) throw new Error('Pick at least one edge.')
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    this.applying = true
    try {
      const layout = await this.services.source.request(curvature ? 'geometry.pnurbsCurvatureGraphEdges' : 'geometry.pnurbsSurfaceLayout', {
        geometry: source.geometry, action, ids: [...session.edgeIds]
      })
      if (this.session !== session || session.source !== source) throw aborted()
      this.assertEditable(doc, root)
      if (layout.geometry) {
        const state = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, attributes: source.attributes }
        await this.services.getOperations().executeControlPoints(
          { ...state, geometry: source.geometry }, { ...state, geometry: layout.geometry }, 'Set PNurbs ' + label)
      }
      if (this.session === session) {
        session.edgeIds = new Set(layout.ids)
        this.draw()
        this.services.status('Selected PNurbs edge IDs: ' + (layout.ids.join(', ') || 'none'))
      }
      return layout.ids.length
    } finally { this.applying = false }
  }

  get creaseGripSelection () {
    const session = this.session
    const grid = session?.data.creaseGrid
    if (session?.mode !== 'points' || !grid || !session.savedGrips?.size) return null
    const ids = new Set()
    const local = session.data.container === 'pnurbs-local'
    const polygonIds = grid.vertexIds && new Set(grid.vertexIds)
    for (const grip of session.savedGrips) {
      if (polygonIds) {
        const id = session.data.vertexIds[grip]
        if (!polygonIds.has(id)) return null
        ids.add(id)
        continue
      }
      const owner = session.data.gripOwner[grip]
      if (!Number.isInteger(owner)) return null
      const u = local ? owner % grid.countU : Math.floor(owner / grid.countV)
      const v = local ? Math.floor(owner / grid.countU) : owner % grid.countV
      if (u < 2 || v < 2 || u >= grid.countU - 2 || v >= grid.countV - 2) return null
      ids.add(u * grid.countV + v)
    }
    const marked = new Set(grid.markedIndices)
    const added = [...ids].filter(id => !marked.has(id)).length
    return { ids: [...ids], canAdd: added > 0, canRemove: ids.size > added }
  }

  async editVertexCrease (crease) {
    const session = this.session
    const selection = this.creaseGripSelection
    if (this.busy || !selection) throw new Error('Pick interior PNurbs vertices.')
    if (!(crease ? selection.canAdd : selection.canRemove)) return 0
    const { doc, root, source } = session
    this.assertEditable(doc, root)
    this.applying = true
    try {
      const geometry = await this.services.source.request('geometry.setVertexCrease', {
        geometry: source.geometry, ids: selection.ids, crease
      })
      if (this.session !== session || session.source !== source) throw aborted()
      this.assertEditable(doc, root)
      const state = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, attributes: source.attributes }
      await this.services.getOperations().executeControlPoints({ ...state, geometry: source.geometry },
        { ...state, geometry }, crease ? 'Crease PNurbs vertex' : 'Remove PNurbs vertex crease')
      return 1
    } finally { this.applying = false }
  }

  async editEdges (command, options = {}) {
    const session = this.session
    if (this.busy || session?.mode !== 'edges' || !session.edgeIds.size) throw new Error('Pick PNurbs control-net edges first.')
    const { doc, root, source, edgeIds } = session
    this.assertEditable(doc, root)
    this.applying = true
    try {
      const expand = command === 'loop' || command === 'ring'
      const editCrease = command === 'crease' || command === 'uncrease'
      const input = { geometry: source.geometry, ids: [...edgeIds] }
      let result
      if (expand) result = await this.services.source.request('geometry.expandEdges', { ...input, ring: command === 'ring' })
      else if (command === 'discover-axial') result = await this.services.source.request('geometry.discoverAxialSymmetry', input)
      else if (command === 'fill-hole') result = await this.services.source.request('geometry.fillPNurbsHole', input)
      else if (command === 'insert-point-exact') result = await this.services.source.request('geometry.insertPNurbsPointExact', { ...input, position: options.position })
      else if (command === 'insert-edge') result = await this.services.source.request('geometry.insertPNurbsEdge', { ...input, position: options.position, exact: options.exact, faces: false })
      else if (command === 'slide') result = await this.services.source.request('geometry.slidePNurbsEdges', { ...input, amount: options.amount, percentage: options.percentage, roundness: options.roundness })
      else if (editCrease) result = await this.services.source.request('geometry.setEdgeCreases', { ...input, crease: command === 'crease' })
      else throw new Error('Unknown edge command.')
      if (this.session !== session || this.session.source !== source) throw aborted()
      this.assertEditable(doc, root)
      if (expand) {
        session.edgeIds = new Set(result)
        this.attachComponentHandle()
        this.draw()
        this.services.status('Selected PNurbs edge IDs: ' + result.join(', '))
        return session.edgeIds.size
      }
      const state = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId, attributes: source.attributes }
      if (editCrease && !result.changed) return 0
      await this.services.getOperations().executeControlPoints({ ...state, geometry: source.geometry },
        { ...state, geometry: editCrease ? result.geometry : result },
        editCrease ? (command === 'crease' ? 'Crease PNurbs edges' : 'Remove PNurbs edge creases') : undefined)
      return editCrease ? result.changed : edgeIds.size
    } finally { this.applying = false }
  }

  handleChanged () {
    if (this.session?.handleIndices?.length) {
      const { data } = this.session
      const points = data.points
      const updates = this.transformedComponentGrips(this.session)
      data.points = points.slice()
      try {
        for (const {index, point} of updates) data.points[index] = point
        this.draw()
      } finally { data.points = points }
      return
    }
    if (!this.session || this.session.selected < 0) return
    const { root, data, selected } = this.session
    root.updateWorldMatrix(true, false)
    const local = root.worldToLocal(this.handle.getWorldPosition(new THREE.Vector3()))
    const original = data.points[selected]
    // Only the helper net moves during a drag; one real geometry transaction is
    // submitted at pointer release. This avoids queuing a remesh per mousemove.
    data.points[selected] = local.toArray()
    this.draw()
    data.points[selected] = original
  }

  async commit ({ object }) {
    const session = this.session
    if (object === this.handle && session?.handleIndices?.length && !this.busy) {
      this.assertEditable(session.doc,session.root)
      const updates = this.transformedComponentGrips(session).filter(({index,point}) =>
        point.some((x,k) => Math.abs(x-session.data.points[index][k]) > 1e-10))
      if (updates.length) await this.updateGrips(session,updates)
      return { object: this.session === session ? this.handle : null }
    }
    if (object !== this.handle || !session || session.selected < 0 || this.busy) throw new Error('No control point is ready for editing.')
    const { root, doc, selected, data } = session
    this.assertEditable(doc, root)
    root.updateWorldMatrix(true, false)
    if (Math.abs(root.matrixWorld.determinant()) < 1e-12) throw new Error('The object transform is not invertible.')
    const point = root.worldToLocal(object.getWorldPosition(new THREE.Vector3())).toArray()
    if (point.every((value, index) => Math.abs(value - data.points[selected][index]) < 1e-10)) return { object: this.handle }
    await this.updateGrips(session, [{ index: selected, point }])
    this.services.status('Control point updated. Ctrl+Z: undo.')
    return { object: this.session === session ? this.handle : null }
  }

  async updateGrips (session, updates) {
    const { doc, root, source } = session
    this.applying = true
    try {
      const result = await this.services.client.run('geometry.setControlPoints', { geometry: source.geometry, updates })
      if (this.session !== session || session.source !== source) throw aborted()
      this.assertEditable(doc, root)
      const target = { documentId: doc.documentId, objectId: root.userData.pandauiObjectId }
      await this.services.getOperations().executeControlPoints(
        { ...target, geometry: source.geometry, attributes: source.attributes },
        { ...target, geometry: result.geometry, attributes: source.attributes })
    } finally { this.applying = false }
  }

  findStateTarget (state) {
    const doc = this.services.getModelDocuments().find(item => item.documentId === state?.documentId)
    let root
    doc?.three?.middleground?.traverse(item => {
      if (item.userData.importedModelObject && item.userData.pandauiObjectId === state.objectId) root = item
    })
    this.assertEditable(doc, root)
    return { doc, root }
  }

  async applyState (state, { signal } = {}) {
    const { doc, root } = this.findStateTarget(state)
    if (this.session?.parts?.some(part => part.root === root)) this.stop(false, true)
    const prepared = await this.services.source.prepare(doc, root, state, { signal })
    let applied = false
    try {
      if (state.types && this.session?.root === root) this.stop(false, true)
      const data = state.types ? null : await this.services.client.run('geometry.controlPoints', {
        geometry: state.geometry, editMode: this.session?.root === root && (this.session.transformComponents || ['edges','faces'].includes(this.session.mode)),
        includeFaces: this.session?.root === root && this.session.mode === 'faces',
        includeEdges: this.session?.root === root && this.session.mode === 'edges',
        includeGripKeys: this.session?.root === root && ['points', 'weights'].includes(this.session.mode)
      }, { signal })
      if (signal?.aborted) throw aborted()
      if (this.disposed) throw aborted()
      this.assertEditable(doc, root)
      this.services.source.apply(doc, root, state, prepared)
      if (state.types) {
        for (const key of placementTypeKeys) {
          const value = state.types[key]
          if (value == null) delete root.userData[key]
          else root.userData[key] = value
        }
        this.services.selectObject(root)
        this.services.notifyDocumentTree()
      }
      applied = true
      if (data && this.session?.root === root) {
        this.session.source = { geometry: state.geometry, attributes: state.attributes }
        this.session.bridgeFirst = null
        if (this.session.mode === 'points' && this.session.transformComponents && this.session.savedGrips) {
          const before = this.session.data.vertexIds
          const selectedIds = new Set(Array.from(this.session.savedGrips, index => before[index]))
          this.session.selected = data.vertexIds.indexOf(before[this.session.selected])
          this.session.savedGrips = new Set()
          data.vertexIds.forEach((id, i) => { if (selectedIds.has(id)) this.session.savedGrips.add(i) })
        }
        this.session.data = data
        if (this.session.mode === 'faces') {
          this.session.facePick = null
          const live = new Set(data.faces.map(face => face.id))
          this.session.faceIds = new Set([...this.session.faceIds].filter(id => this.session.transformComponents && live.has(id)))
          this.services.status('Pick a PNurbs face. Shift-click to toggle additional faces.')
        }
        if (this.session.mode === 'edges') {
          const live = new Set(data.edgeIds)
          this.session.edgeIds = new Set([...this.session.edgeIds].filter(id => live.has(id)))
        }
        this.attachComponentHandle()
        this.draw()
        const index = this.session.selected
        if (this.session.mode === 'weights') {
          this.session.weightGrips = new Set([...this.session.weightGrips].filter(i => i < data.count))
          this.showWeightSelection()
        } else if (index >= 0 && !this.session.handleIndices) {
          this.handle.position.fromArray(data.points[index]).applyMatrix4(root.matrixWorld)
          this.handle.updateMatrixWorld(true)
          this.services.attachGumball(this.handle)
        }
      }
      this.services.refreshSelectionHighlight()
      this.services.setDirtyFlag()
      return true
    } finally { if (!applied) prepared.dispose?.() }
  }

  selectionChanged (object) {
    if (this.active && object !== this.session?.root) this.stop(false, true)
  }

  stop (restore = true, force = false) {
    if (this.applying && !force) return false
    if (this.appendPick) {
      this.appendPick.resolve(null)
      this.appendPick = null
      this.services.clearModelingPreview()
    }
    if (this.knifePick) {
      this.knifePick.resolve(null)
      this.knifePick = null
      this.services.clearModelingPreview()
    }
    if (this.extrusionPick) {
      this.extrusionPick.resolve(null)
      this.extrusionPick = null
      this.services.clearModelingPreview()
    }
    this.generation++
    this.loading?.abort()
    this.loading = null
    const root = this.session?.root
    this.session = null
    this.clearDisplay()
    this.services.detachGumball()
    if (restore && root?.parent) this.services.attachGumball(root)
    this.services.status('')
    this.services.setDirtyFlag(false)
    return true
  }

  dispose () {
    this.disposed = true
    this.applying = false
    this.stop(false)
    this.group.parent?.remove(this.group)
    this.handle.parent?.remove(this.handle)
    this.services.client.dispose()
    this.services.source.dispose?.()
  }
}
