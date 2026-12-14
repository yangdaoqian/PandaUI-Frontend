import * as THREE from 'three'
import { viewportSnap } from './ObjectSnaps'
import ParameterScenePicker, { drawingPreviewColor, scenePickAccessError } from '../ParameterScenePicker.js'
import { isDisplayOnlySharedObject } from './SharedSelectionPolicy'
import { rangeAtIntersection, createBrepSelection, materializeBrepSelection } from '../BrepDisplayRanges'
import GumballController from '../modeling/GumballController'
import { sceneObjectLocked } from '../GeometryDocumentViewState'

const cursorCross = 'M8.5 1v15M1 8.5h15'
const drawingCursor = 'url("data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" fill="none"><path d="' + cursorCross + '" stroke="white" stroke-width="3"/><path d="' + cursorCross + '" stroke="#203039"/></svg>'
) + '") 8 8, crosshair'

// Refine boundary hits against the displayed primitives. A long diagonal line
// or a hollow mesh can have a bounding box covering a large empty screen area.
function intersectsSelection (part, planes) {
  const geometry = part.geometry
  const position = geometry.attributes.position
  if (!position) return false
  const index = geometry.index
  const start = geometry.drawRange.start
  const end = Math.min(index ? index.count : position.count, start + geometry.drawRange.count)
  if (end <= start) return false
  const box = geometry.boundingBox
  const corner = new THREE.Vector3()
  const inverse = new THREE.Matrix4().getInverse(part.matrixWorld)
  const boundary = []
  for (const world of planes) {
    const plane = world.clone().applyMatrix4(inverse)
    const { x, y, z } = plane.normal
    corner.set(x >= 0 ? box.max.x : box.min.x, y >= 0 ? box.max.y : box.min.y, z >= 0 ? box.max.z : box.min.z)
    if (plane.distanceToPoint(corner) < 0) return false
    corner.set(x >= 0 ? box.min.x : box.max.x, y >= 0 ? box.min.y : box.max.y, z >= 0 ? box.min.z : box.max.z)
    if (plane.distanceToPoint(corner) < 0) boundary.push(plane)
  }
  if (!boundary.length) return true
  const count = part.isMesh ? 3 : part.isLine ? 2 : 1
  const step = part.isLine && !part.isLineSegments ? 1 : count
  const limit = part.isLineLoop ? end : end - count + 1
  for (let i = start; i < limit; i += step) {
    let polygon = []
    for (let j = 0; j < count; j++) {
      const n = i + j === end ? start : i + j
      polygon.push(new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(n) : n))
    }
    for (const plane of boundary) {
      const inside = []
      let previous = polygon[polygon.length - 1]
      let a = plane.distanceToPoint(previous)
      for (const vertex of polygon) {
        const b = plane.distanceToPoint(vertex)
        if ((a < 0) !== (b < 0)) inside.push(previous.clone().lerp(vertex, a / (a - b)))
        if (b >= 0) inside.push(vertex)
        previous = vertex
        a = b
      }
      polygon = inside
      if (!polygon.length) break
    }
    if (polygon.length) return true
  }
  return false
}

export default class SceneInteraction {
  #services
  #raycaster = new THREE.Raycaster()
  #pointer = new THREE.Vector2()
  #pointerDown = null
  #windowDrag = null
  #contextPointerDown = null
  #curvePickHandler = null
  #objectPickHandler = null
  #objectSelection = null
  #modelingTool = null
  #modelingPreviewLine = null
  #gumballController = null
  #deleting = false

  constructor (services) {
    this.#services = services
    const createGumball = services.createGumball || (options => new GumballController(options))
    this.#gumballController = createGumball({
      camera: this.#services.getCamera(),
      domElement: this.#services.domElement,
      parentElement: this.#services.parentElement,
      scene: this.#services.helperScene,
      orbitControls: this.#services.controls,
      onModeChange: services.onGumballMode,
      getMarker: object => this.createSceneObjectMarker(object),
      onChange: () => {
        this.#services.controlPoints?.handleChanged()
        if (!this.#services.syncClippingPlaneTransform?.(this.#services.getSelectedObject())) this.#services.setDirtyFlag()
      },
      onDragState: dragging => {
        if (dragging) materializeBrepSelection(this.#services.getSelectedObject())
        this.#services.updateSelectionHighlightForTransform(dragging)
      },
      onCommit: transform => this.commitGumballTransform(transform)
    })
    this.#gumballController.setViewportSize(...this.#services.getViewportSize())
  }

  setModelingTool (tool) {
    if (tool) this.#services.controlPoints?.stop()
    this.#services.ui.state.snapHit = null
    this.#modelingTool = tool || null
    this.#services.domElement.style.cursor = this.#modelingTool == null ? '' : drawingCursor
    if (this.#modelingTool == null) this.clearModelingPreview()
    this.updateModelingPanel()
  }

  updateModelingPanel () {
    const settings = this.#modelingTool?.getSnapSettings?.() || {}
    this.#services.ui.state.modeling = this.#modelingTool ? {
      title: this.#modelingTool.title,
      pickModelSurface: !!this.#modelingTool.pickModelSurface,
      plane: this.#modelingTool.getConstructionPlane?.() || 'XY',
      gridSnap: settings.gridSnap !== false,
      gridSize: Number(settings.gridSize) || 1,
      endpointSnap: this.#services.ui.state.snaps?.End === true
    } : null
  }

  setModelingLinePreview (start, end, corners = null) {
    if (start == null || end == null) return
    if (this.#modelingPreviewLine == null) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3))
      const material = new THREE.LineDashedMaterial({ color: drawingPreviewColor, dashSize: 0.8, gapSize: 0.4, depthTest: false, depthWrite: false })
      this.#modelingPreviewLine = new THREE.Line(geometry, material)
      this.#modelingPreviewLine.userData.nonselectable = true
      this.#modelingPreviewLine.frustumCulled = false
      this.#modelingPreviewLine.renderOrder = 2000
      this.#services.getPreviewScene().add(this.#modelingPreviewLine)
    }
    const geometry = this.#modelingPreviewLine.geometry
    const count = (corners?.length || 1) + 1
    let position = geometry.getAttribute('position')
    if (position.count !== count) {
      geometry.dispose()
      position = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3)
      geometry.setAttribute('position', position)
    }
    if (corners) corners.forEach((point, i) => position.setXYZ(i, point.x, point.y, point.z))
    else position.setXYZ(0, start.x, start.y, start.z)
    position.setXYZ(count - 1, end.x, end.y, end.z)
    position.needsUpdate = true
    this.#modelingPreviewLine.geometry.computeBoundingSphere()
    this.#modelingPreviewLine.computeLineDistances()
    this.#services.setDirtyFlag()
  }

  clearModelingPreview () {
    if (this.#modelingPreviewLine == null) return
    this.#services.getPreviewScene().remove(this.#modelingPreviewLine)
    this.#modelingPreviewLine.geometry.dispose()
    this.#modelingPreviewLine.material.dispose()
    this.#modelingPreviewLine = null
    this.#services.setDirtyFlag()
  }

  onContextMenu = (event) => {
    event.preventDefault()
    event.stopPropagation()
    const dragDistance = this.#contextPointerDown == null
      ? 0
      : Math.hypot(event.clientX - this.#contextPointerDown.x, event.clientY - this.#contextPointerDown.y)
    this.#contextPointerDown = null
    if (dragDistance > 4) {
      this.hideContextMenu()
      return
    }
    if (this.parameterPicker) { this.parameterPicker.finish(false); return }
    if (this.#objectSelection) { this.finishObjectSelection(false); return }
    if (this.#services.showContextMenu(event.clientX, event.clientY) === false) {
      this.hideContextMenu()
      window.dispatchEvent(new CustomEvent('pandaui-switch-editor-mode', {
        detail: { active: true, addNodeMenu: { clientX: event.clientX, clientY: event.clientY } }
      }))
    }
  }

  onDocumentPointerDown = (event) => {
    if (this.#services.ui.state.menu && !event.target?.closest?.('[data-viewport-menu]')) this.hideContextMenu()
  }

  onDocumentKeyDown = (event) => {
    if (event.key === 'Escape' && this.#services.ui.state.menu) {
      this.hideContextMenu()
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (event.key === 'Escape' && this.#windowDrag) {
      this.cancelWindowSelection()
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    const points = this.#services.controlPoints
    const textInput = event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || '')
    if (event.key === 'Enter' && points?.appendPick && !textInput) {
      event.preventDefault()
      event.stopImmediatePropagation()
      points.finishAppend()
      return
    }
    if (event.key === 'Escape' && points?.active && !textInput) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!points.applying && !this.#gumballController?.isTransforming()) points.stop()
      return
    }
    if (event.key === 'F10' && !textInput && event.target === this.#services.domElement) {
      event.preventDefault()
      points?.start(this.#services.getSelectedObject())
      return
    }
    if (event.key === 'F11' && points?.active && !textInput) { event.preventDefault(); points.stop(); return }
    if (event.key === 'Delete' && points?.active && !textInput) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.#services.ui.state.status = 'Finish control point editing before deleting the object.'
      return
    }
    if (event.key === 'Escape' && this.#objectSelection) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.finishObjectSelection(true)
      return
    }
    if (event.key === 'Escape' && this.parameterPicker) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.parameterPicker.finish(true)
      return
    }
    const editable = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || event.target?.isContentEditable === true
    if (event.key === 'Delete' && !editable && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey && event.target === this.#services.domElement) {
      if (!this.deletionTarget() || this.isPicking() || this.#objectPickHandler || this.#curvePickHandler || this.#modelingTool || this.#gumballController?.isTransforming()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) this.deleteSelectedObject()
      return
    }
    const modelingPanelInput = event.target?.closest?.('[data-viewport-modeling]') != null || this.#gumballController?.containsElement(event.target) === true
    if (event.key === 'Escape' && this.#modelingTool != null) {
      event.preventDefault()
      event.stopPropagation()
      this.#modelingTool.cancel?.()
      return
    }
    if ((editable && !modelingPanelInput) || !(event.ctrlKey || event.metaKey)) return
    const key = event.key.toLowerCase()
    if (points?.active && ['z', 'y'].includes(key) && (points.busy || this.#gumballController?.isTransforming())) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (key === 'z' && event.shiftKey) {
      event.preventDefault()
      event.stopPropagation()
      this.#services.executeModelingHistory('modeling.redo')
    } else if (key === 'z') {
      event.preventDefault()
      event.stopPropagation()
      this.#services.executeModelingHistory('modeling.undo')
    } else if (key === 'y') {
      event.preventDefault()
      event.stopPropagation()
      this.#services.executeModelingHistory('modeling.redo')
    }
  }

  hideContextMenu = () => {
    this.#services.ui.hideMenu()
  }

  async deleteSelectedObject () {
    if (this.#deleting) return false
    const selected = this.#services.getSelectedObject()
    const root = this.deletionTarget()
    if (!root) return false
    if (selected.userData.selectionRole === 'brepFace' || selected.userData.selectionRole === 'brepEdge') {
      this.#services.ui.state.status = 'Select the whole object to delete it.'
      return false
    }
    this.#deleting = true
    this.hideContextMenu()
    try {
      return await this.#services.deleteSceneObject(root)
    } catch (error) {
      this.#services.ui.state.status = error.message || 'Could not delete the selected object.'
      return false
    } finally { this.#deleting = false }
  }

  deletionTarget () {
    const selected = this.#services.getSelectedObject()
    if (!selected) return null
    if (sceneObjectLocked(selected)) return null
    for (let object = selected; object; object = object.parent) {
      if (object.userData?.nodePreview || object.userData?.nonselectable || object.userData?.readOnly || object.userData?.clippingHelper) return null
    }
    const root = this.#services.getTransformTarget(selected)
    return root?.parent && !root.isScene && root.userData.clippingPlaneId == null ? root : null
  }

  onAuxiliaryClick = (event) => {
    if (event.button >= 1) event.preventDefault()
  }

  onNavigationMouseButton = (event) => {
    if (event.button !== 3 && event.button !== 4) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  canStartNodeGraphGesture (event) {
    if (this.#services.controlPoints?.active) return false
    if (this.parameterPicker || this.#objectSelection || this.#modelingTool || this.#objectPickHandler || this.#curvePickHandler) return false
    this.#gumballController?.handlePointerMove(event)
    return !this.#gumballController?.isTransforming() && !this.#gumballController?.isHoveringHandle()
  }

  onPointerDown = (event) => {
    this.#services.domElement.focus?.({ preventScroll: true })
    if (event.button === 2) {
      this.#contextPointerDown = { x: event.clientX, y: event.clientY }
      return
    }
    if (event.button !== 0) return
    this.#pointerDown = { x: event.clientX, y: event.clientY }
  }

  startWindowSelection (event) {
    if (event.button !== 1 || this.#windowDrag || this.isPicking() || this.#modelingTool ||
      this.#objectPickHandler || this.#curvePickHandler || this.#services.controlPoints?.active ||
      this.#gumballController?.isTransforming()) return
    const element = this.#services.domElement
    const box = element.ownerDocument.createElement('div')
    Object.assign(box.style, {
      position: 'fixed',
      pointerEvents: 'none',
      display: 'none',
      boxSizing: 'border-box',
      border: '1px solid #347da0',
      background: 'rgba(64,155,204,.15)',
      zIndex: '1001'
    })
    element.setPointerCapture(event.pointerId)
    element.focus({ preventScroll: true })
    element.ownerDocument.body.appendChild(box)
    this.#windowDrag = { x: event.clientX, y: event.clientY, id: event.pointerId, box }
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  windowRectangle (event) {
    const bounds = this.#services.domElement.getBoundingClientRect()
    const x = THREE.MathUtils.clamp(event.clientX, bounds.left, bounds.right)
    const y = THREE.MathUtils.clamp(event.clientY, bounds.top, bounds.bottom)
    const drag = this.#windowDrag
    return { left: Math.min(x, drag.x), top: Math.min(y, drag.y), width: Math.abs(x - drag.x), height: Math.abs(y - drag.y) }
  }

  cancelWindowSelection (pointerId) {
    const drag = this.#windowDrag
    if (!drag || (pointerId != null && drag.id !== pointerId)) return
    this.#windowDrag = null
    drag.box.remove()
    const element = this.#services.domElement
    if (element.hasPointerCapture(drag.id)) element.releasePointerCapture(drag.id)
  }

  selectWindow (rect) {
    const bounds = this.#services.domElement.getBoundingClientRect()
    const sx = bounds.width / rect.width, sy = bounds.height / rect.height
    const cx = 2 * (rect.left + rect.width / 2 - bounds.left) / bounds.width - 1
    const cy = 1 - 2 * (rect.top + rect.height / 2 - bounds.top) / bounds.height
    // Crop the current camera projection into a selection frustum, including
    // its near and far planes. This also works for orthographic views.
    const camera = this.#services.getCamera()
    camera.updateMatrixWorld(true)
    const projection = new THREE.Matrix4().set(sx, 0, 0, -sx * cx, 0, sy, 0, -sy * cy, 0, 0, 1, 0, 0, 0, 0, 1)
    projection.multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse)
    const frustum = new THREE.Frustum().setFromProjectionMatrix(projection)
    const planes = frustum.planes.concat(this.#services.getClippingPlanes())
    const box = new THREE.Box3()
    const selected = new Set()
    const visit = part => {
      if (!part.geometry || part.userData.renderBatch || !this.isSelectable(part)) return
      const geometry = part.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      if (!geometry.boundingBox || geometry.boundingBox.isEmpty()) return
      box.copy(geometry.boundingBox).applyMatrix4(part.matrixWorld)
      if (!frustum.intersectsBox(box)) return
      const target = this.#services.getTransformTarget(part)
      if (target && !selected.has(target) && intersectsSelection(part, planes)) selected.add(target)
    }
    for (const root of [this.#services.getActiveModel()?.three.middleground, this.#services.getPreviewScene()]) {
      root?.updateMatrixWorld(true)
      root?.traverseVisible(visit)
    }
    for (const hit of this.textDotHits(rect)) selected.add(this.#services.getTransformTarget(hit.object))
    this.#services.setWindowSelection([...selected])
  }

  onPointerCancel = () => {
    this.cancelWindowSelection()
    this.#pointerDown = null
    this.#contextPointerDown = null
  }

  onPointerMove = (event) => {
    if (this.#windowDrag && this.#windowDrag.id === event.pointerId) {
      const rect = this.windowRectangle(event)
      Object.assign(this.#windowDrag.box.style, { display: 'block', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' })
      return
    }
    if (this.parameterPicker) { this.parameterPicker.move(event); return }
    const append = this.#services.controlPoints?.appendPick
    if (append?.points.length) {
      const point = this.appendPointAtPointer(event)
      if (point) this.setModelingLinePreview(append.points[0], point, append.points)
      return
    }
    const knife = this.#services.controlPoints?.knifePick
    if (knife?.start) {
      const rect = this.#services.domElement.getBoundingClientRect()
      const camera = this.#services.getCamera()
      const world = (x, y) => new THREE.Vector3(x * 2 / rect.width - 1, 1 - y * 2 / rect.height, 0).unproject(camera)
      this.setModelingLinePreview(world(knife.start.x, knife.start.y), world(event.clientX - rect.left, event.clientY - rect.top))
      return
    }
    const extrusion = this.#services.controlPoints?.extrusionPick
    if (extrusion?.base) {
      const point = this.modelingPointAtPointer(event.clientX, event.clientY, extrusion.plane)
      if (point) this.setModelingLinePreview(extrusion.base, point)
      else this.clearModelingPreview()
      return
    }
    if (!this.#modelingTool) return
    const point = this.modelingPointAtPointer(event.clientX, event.clientY)
    if (point != null) {
      this.updateModelingCoordinateReadout(point)
      this.#modelingTool.pointerMove?.(point, event)
    }
  }

  onPointerUp = (event) => {
    if (this.#windowDrag && this.#windowDrag.id === event.pointerId) {
      const rect = this.windowRectangle(event)
      this.cancelWindowSelection(event.pointerId)
      if (rect.width >= 3 && rect.height >= 3) this.selectWindow(rect)
      return
    }
    if (this.#objectSelection) {
      if (event.button !== 0 || !this.#pointerDown) return
      const distance = Math.hypot(event.clientX - this.#pointerDown.x, event.clientY - this.#pointerDown.y)
      this.#pointerDown = null
      if (distance <= 4) this.selectAtPointer(event.clientX, event.clientY)
      return
    }
    if (this.parameterPicker) {
      if (event.button !== 0 || !this.#pointerDown) return
      const distance = Math.hypot(event.clientX - this.#pointerDown.x, event.clientY - this.#pointerDown.y)
      this.#pointerDown = null
      if (distance <= 4) this.parameterPicker.click(event)
      return
    }
    if (event.button === 0 && (this.#gumballController?.isTransforming() || this.#gumballController?.isHoveringHandle())) {
      this.#pointerDown = null
      return
    }
    if (event.button === 0 && this.#gumballController?.consumesPointerUp()) {
      this.#pointerDown = null
      return
    }
    if (event.button !== 0 || this.#pointerDown == null) return
    const distance = Math.hypot(event.clientX - this.#pointerDown.x, event.clientY - this.#pointerDown.y)
    this.#pointerDown = null
    if (distance > 4) return
    if (this.#services.controlPoints?.active) {
      const editor = this.#services.controlPoints
      if (editor.appendPick) {
        editor.pickAppendPoint(this.appendPointAtPointer(event))
        return
      }
      if (editor.knifePick) {
        editor.pickKnifePoint(event.clientX, event.clientY)
        return
      }
      if (editor.extrusionPick && !editor.extrusionPick.alongPath) {
        editor.pickExtrusionPoint(this.modelingPointAtPointer(event.clientX, event.clientY, editor.extrusionPick.plane))
        return
      }
      if (editor.extrusionPick?.alongPath || (editor.session?.targets && !editor.busy)) {
        const hits = this.intersectionsAtPointer(event.clientX, event.clientY)
          .map(hit => this.#services.resolveRenderBatchHit?.(hit) || hit)
          .filter(hit => this.isSelectable(hit.object))
        if (editor.extrusionPick?.alongPath) editor.pickExtrusionPath(hits.filter(hit => !scenePickAccessError(hit.object)))
        else editor.pickPullTarget(hits, event.shiftKey)
        return
      }
      this.#services.controlPoints.pick(event.clientX, event.clientY, event.shiftKey, event.altKey)
      return
    }
    if (this.#modelingTool != null && typeof this.#modelingTool.pointerClick === 'function') {
      const point = this.modelingPointAtPointer(event.clientX, event.clientY)
      if (point != null) this.#modelingTool.pointerClick(point, event)
      return
    }
    this.selectAtPointer(event.clientX, event.clientY)
  }

  parameterPointAtPointer (clientX, clientY, plane) {
    return this.modelingPointAtPointer(clientX, clientY, plane)
  }

  // The parameter picker reaches geometry through this object. Forward the curve builder so a drawn
  // Curve parameter can store a NURBS curve instead of a polyline; null when this host has no
  // compiled node runtime, which the picker treats as "use the polyline".
  buildDrawnCurve (points) {
    const build = this.#services.buildDrawnCurve
    return typeof build === 'function' ? build(points) : Promise.resolve(null)
  }

  beginParameterPick (options, complete) {
    this.finishObjectSelection(true)
    this.parameterPicker?.finish(true)
    this.#modelingTool?.deactivate?.()
    this.hideContextMenu()
    this.clearCurveHighlight()
    const viewport = this.#services.domElement
    const previousCursor = viewport.style.cursor
    const picker = new ParameterScenePicker(this, options, result => {
      if (this.parameterPicker === picker) this.parameterPicker = null
      if (options.mode === 'draw') viewport.style.cursor = previousCursor
      this.#services.ui.state.snapHit = null
      this.setSelectedObject(null)
      complete(result)
    })
    this.parameterPicker = picker
    if (options.mode === 'draw') viewport.style.cursor = drawingCursor
  }

  resolvePickedGeometry (value, signal) { return this.#services.resolvePickedGeometry(value, signal) }

  resolvePackageCurve (value, signal) {
    return this.#services.resolvePackageCurve(value, signal)
  }

  beginObjectSelection (complete) {
    this.finishObjectSelection(true)
    this.parameterPicker?.finish(true)
    this.#modelingTool?.deactivate?.()
    this.hideContextMenu()
    this.#curvePickHandler = null
    this.#objectPickHandler = null
    this.#pointerDown = null
    this.#objectSelection = { complete, original: this.#services.getSelectedObject(), cursor: this.#services.domElement.style.cursor }
    this.#gumballController?.detach()
    this.#services.domElement.style.cursor = 'crosshair'
  }

  finishObjectSelection (cancelled = false) {
    const selection = this.#objectSelection
    if (!selection) return
    this.#objectSelection = null
    this.#pointerDown = null
    this.#contextPointerDown = null
    this.#services.domElement.style.cursor = selection.cursor
    if (cancelled) this.setSelectedObject(selection.original?.parent ? selection.original : null)
    if (this.#services.getSelectedObject()) {
      const target = this.#services.getTransformTarget(this.#services.getSelectedObject())
      this.#gumballController?.attach(target, !target?.userData?.readOnly)
    }
    selection.complete?.({ cancelled })
  }

  appendPointAtPointer ({ clientX, clientY }) {
    return this.#services.controlPoints.appendSnapPoint(clientX, clientY) ||
      this.modelingPointAtPointer(clientX, clientY, 'Surface') || this.modelingPointAtPointer(clientX, clientY)
  }

  modelingPointAtPointer (clientX, clientY, planeOverride = null) {
    const rect = this.#services.domElement.getBoundingClientRect()
    this.#pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    )
    this.#raycaster.setFromCamera(this.#pointer, this.#services.getCamera())
    const activePlane = this.#modelingTool?.getConstructionPlane?.() || this.parameterPicker?.plane || 'XY'
    const constructionPlane = planeOverride && planeOverride !== 'Surface' ? planeOverride : activePlane
    const modes = this.#services.ui.state.snaps
    if (modes) {
      const previous = this.#modelingTool?.getSnapAnchor?.() || this.#modelingTool?.startPoint || this.parameterPicker?.points.slice(-1)[0]
      const anchor = Array.isArray(previous) ? new THREE.Vector3(...previous) : previous
      const hit = this.objectSnapAtPointer(clientX, clientY, modes, anchor)
      if (hit) {
        if (modes.Project) hit.point[constructionPlane === 'XZ' ? 'y' : constructionPlane === 'YZ' ? 'x' : 'z'] = 0
        const projected = hit.point.clone().project(this.#services.getCamera())
        this.#services.ui.state.snapHit = { mode: hit.mode, x: rect.left + (1 + projected.x) * rect.width / 2, y: rect.top + (1 - projected.y) * rect.height / 2 }
        return hit.point
      }
      this.#services.ui.state.snapHit = null
    }
    if (planeOverride === 'Surface' || (this.#modelingTool?.pickModelSurface && !planeOverride)) {
      const hit = this.intersectionsAtPointer(clientX, clientY).find(hit => !hit.object.userData.clippingHelper && this.isSelectable(hit.object))
      if (hit) return hit.point.clone()
      if (planeOverride === 'Surface') return null
    }
    const normal = constructionPlane === 'XZ'
      ? new THREE.Vector3(0, 1, 0)
      : constructionPlane === 'YZ'
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 0, 1)
    const point = new THREE.Vector3()
    if (this.#raycaster.ray.intersectPlane(new THREE.Plane(normal, 0), point) == null) return null
    return this.snapModelingPoint(point, clientX, clientY, constructionPlane, this.#modelingTool?.getSnapSettings?.() || {})
  }

  snapModelingPoint (point, clientX, clientY, constructionPlane, settings) {
    const snapped = point.clone()
    const gridSize = Number(settings.gridSize)
    if (settings.gridSnap !== false && Number.isFinite(gridSize) && gridSize > 0) {
      if (constructionPlane !== 'YZ') snapped.x = Math.round(snapped.x / gridSize) * gridSize
      if (constructionPlane !== 'XZ') snapped.y = Math.round(snapped.y / gridSize) * gridSize
      if (constructionPlane !== 'XY') snapped.z = Math.round(snapped.z / gridSize) * gridSize
    }
    return snapped
  }

  endpointAtPointer (clientX, clientY, pixelRadius) {
    return this.objectSnapAtPointer(clientX, clientY, { End: true }, null, pixelRadius)?.point || null
  }

  objectSnapAtPointer (clientX, clientY, modes, anchor, radius) {
    const model = this.#services.getActiveModel()
    return viewportSnap([model?.three.middleground, this.#services.getPreviewScene()], this.#services.getCamera(),
      this.#services.domElement.getBoundingClientRect(), clientX, clientY, modes, anchor, this.#services.getClippingPlanes(), radius)
  }

  updateModelingCoordinateReadout (point) {
    if (point) this.#services.ui.state.pointer = 'Pointer: ' + [point.x, point.y, point.z].map(value => value.toFixed(3)).join(', ')
  }

  onDoubleClick = (event) => {
    if (this.parameterPicker || this.#objectSelection) return
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    if (this.#services.ui.state.menu?.kind === 'pick') this.hideContextMenu()
    const intersections = this.selectionHits(event.clientX, event.clientY)
    const hit = intersections.map(intersection => this.#services.resolveRenderBatchHit?.(intersection) || intersection).find(intersection => this.isSelectable(intersection.object))
    if (hit == null) {
      if (this.#services.getCurrentGroupEditContext() != null) this.#services.exitGroupEditLevel()
      else window.dispatchEvent(new CustomEvent('pandaui-switch-editor-mode', { detail: { active: true } }))
      return
    }
    const group = this.#services.findEnterableGroup(hit.object)
    if (group != null) this.#services.enterGroupEditLevel(group)
  }

  selectAtPointer (clientX, clientY) {
    const objectHandler = this.#objectPickHandler, curveHandler = this.#curvePickHandler
    const editGroup = this.#services.getCurrentGroupEditContext()
    const model = this.#services.getActiveModel()
    const byTarget = new Map(), parts = new Map()
    for (const intersection of this.selectionHits(clientX, clientY)) {
      const hit = this.#services.resolveRenderBatchHit?.(intersection) || intersection
      const part = hit.object
      if (!parts.has(part)) {
        const selectable = curveHandler ? this.isCurveSelectable(part) : this.isSelectable(part)
        parts.set(part, selectable ? this.#services.getTransformTarget(part) : null)
      }
      const target = parts.get(part)
      if (!target) continue
      const sub = !objectHandler && (curveHandler || editGroup === part.parent) ? rangeAtIntersection(hit) : null
      const key = sub ? part.uuid + ':' + sub.type + ':' + sub.index : target.uuid
      if (!byTarget.has(key)) byTarget.set(key, { part, target, sub })
    }
    const candidates = Array.from(byTarget.values())
    const select = candidate => {
      if (!candidate) {
        if (!objectHandler && !curveHandler) this.setSelectedObject(null, clientX, clientY)
        return
      }
      const { part, target, sub } = candidate
      const selected = sub ? createBrepSelection(part, sub) : target
      if (!selected) return
      this.setSelectedObject(selected, clientX, clientY)
      if (objectHandler) {
        this.#objectPickHandler = null
        objectHandler(this.createSceneObjectMarker(selected))
      } else if (curveHandler) {
        this.#curvePickHandler = null
        curveHandler(selected.userData.pandauiObjectId, selected.userData.sourceObject, this.getCurvePolyline(selected))
      }
    }
    if (candidates.length <= 1) { select(candidates[0]); return }
    const labels = candidates.map(({ target, sub }, index) => {
      const data = target.userData
      const type = data.modelAnnotation?.kind || data.annotationProperties?.kind || data.geometryType || data.originalType || target.type
      const name = target.name || data.originalName
      const component = sub && (sub.type === 'brepFace' ? 'Face ' : 'Edge ') + (sub.index + 1)
      return (index + 1) + '. ' + [name, type === name ? null : type, component, target.fullLayerPath].filter(Boolean).join(' · ')
    })
    this.#services.ui.showPickMenu(labels, clientX, clientY, index => {
      const candidate = candidates[index]
      if (!candidate || model !== this.#services.getActiveModel() || editGroup !== this.#services.getCurrentGroupEditContext() ||
          objectHandler !== this.#objectPickHandler || curveHandler !== this.#curvePickHandler) return
      const scenes = [model?.three?.middleground, model?.three?.foreground, this.#services.getPreviewScene(), this.#services.getClippingDisplayScene?.()]
      let owner = candidate.part
      while (owner && !scenes.includes(owner)) owner = owner.parent
      if (owner && this.isSelectable(candidate.part)) select(candidate)
    })
  }

  selectionTarget (hit, forceSubobject = false) {
    hit = this.#services.resolveRenderBatchHit?.(hit) || hit
    const subobject = rangeAtIntersection(hit)
    if (subobject && (forceSubobject || this.#services.getCurrentGroupEditContext() === hit.object.parent)) return createBrepSelection(hit.object, subobject)
    return this.#services.getTransformTarget(hit.object)
  }

  // CSS2D labels occupy screen pixels and have no triangles for the raycaster.
  selectionHits (clientX, clientY) {
    const geometry = this.intersectionsAtPointer(clientX, clientY)
    const dots = this.textDotHits({ left: clientX, top: clientY })
    if (!dots.length) return geometry
    const firstModel = geometry.findIndex(hit => !hit.object.userData.clippingHelper)
    geometry.splice(firstModel < 0 ? geometry.length : firstModel, 0, ...dots)
    return geometry
  }

  textDotHits ({ left, top, width = 0, height = 0 }) {
    const hits = []
    const foreground = this.#services.getActiveModel()?.three?.foreground
    if (!foreground) return hits
    const planes = this.#services.getClippingPlanes()
    foreground.traverseVisible(object => {
      if (!object.userData.annotationDot || !object.element?.isConnected || !this.isSelectable(object)) return
      const bounds = object.element.getBoundingClientRect()
      if (!bounds.width || !bounds.height || bounds.right < left || bounds.bottom < top ||
        bounds.left > left + width || bounds.top > top + height) return
      const point = object.getWorldPosition(new THREE.Vector3())
      if (planes.every(plane => plane.distanceToPoint(point) >= -1e-8)) {
        hits.push({ object, point, distance: point.distanceTo(this.#services.getCamera().position) })
      }
    })
    return hits.sort((a, b) => b.object.element.style.zIndex - a.object.element.style.zIndex || a.distance - b.distance)
  }

  intersectionsAtPointer (clientX, clientY, pixelRadius = 5) {
    const rect = this.#services.domElement.getBoundingClientRect()
    this.#pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    )
    this.#raycaster.setFromCamera(this.#pointer, this.#services.getCamera())
    this.#raycaster.params.Points.threshold = 0.5
    const lineThreshold = this.#raycaster.params.Line.threshold
    if (pixelRadius != null) {
      const span = this.#services.getCamera().isOrthographicCamera
        ? (this.#services.getCamera().top - this.#services.getCamera().bottom) / this.#services.getCamera().zoom
        : 2 * this.#services.getCamera().position.distanceTo(this.#services.controls.target) * Math.tan(THREE.MathUtils.degToRad(this.#services.getCamera().fov) / 2) / this.#services.getCamera().zoom
      const threshold = Math.max(1e-9, span * pixelRadius / Math.max(1, rect.height))
      this.#raycaster.params.Line.threshold = threshold
      this.#raycaster.params.Points.threshold = threshold
    }

    const roots = []
    const activeModel = this.#services.getActiveModel()
    if (activeModel != null) roots.push(activeModel.three.middleground)
    roots.push(this.#services.getPreviewScene())
    const clippingScene = this.#services.getClippingDisplayScene?.()
    if (clippingScene != null) roots.push(clippingScene)
    roots.forEach(root => root.updateMatrixWorld(true))
    try {
      const hits = this.#raycaster.intersectObjects(roots, true)
      const helpers = hits.filter(hit => hit.object.userData?.clippingHelper && this.isSelectable(hit.object))
      const geometry = hits.filter(hit => !hit.object.userData?.clippingHelper && this.#services.getClippingPlanes().every(plane => plane.distanceToPoint(hit.point) >= -1e-8))
      return [...helpers, ...geometry]
    } finally {
      this.#raycaster.params.Line.threshold = lineThreshold
      this.#raycaster.params.Points.threshold = 0.5
    }
  }

  isSelectable (object) {
    if (sceneObjectLocked(object)) return false
    if (isDisplayOnlySharedObject(object)) return false
    if (object === this.#services.getSelectionHighlight()) return false
    if ((this.#objectPickHandler || this.#curvePickHandler || this.isPicking()) && scenePickAccessError(object)) return false
    if (object.userData?.groupEditBounds === true) return false
    // The render shadow catcher is presentation-only and must never become
    // the active object when clicking the rendered viewport.
    if (object.userData.renderShadowGround === true) return false
    const meshEdgeDisplay = object.userData?.meshGeometryEdges === true || object.userData?.meshFaceEdges === true ||
      object.userData?.featureEdges === true || object.userData?.meshEdgeTint === true
    // Edge overlays are parameter-pick targets, while ordinary scene selection
    // continues to select their owning mesh.
    if (meshEdgeDisplay && !this.isPicking() && !this.#objectPickHandler && !this.#curvePickHandler) return false
    let current = object
    while (current != null) {
      if (current.userData?.pandauiGumball === true || current.isTransformControls === true) return false
      if (current.userData?.selectionHighlight === true) return false
      if (current.userData?.kukaPreview === true || current.userData?.kukaNonSelectable === true) return false
      if ((current.userData?.nodePreview === true && !this.parameterPicker) || current.userData?.nonselectable === true) return false
      if (!current.visible) return false
      current = current.parent
    }
    if (object.userData?.clippingHelper) return !this.isPicking() && !this.#objectPickHandler && !this.#curvePickHandler && !object.userData.selectionHighlight
    const editGroup = this.#services.getCurrentGroupEditContext()
    if (editGroup != null && !this.#services.isDescendantOf(object, editGroup)) return false
    return !!(object.isMesh || object.isPoints || object.isLine || object.userData.annotationDot)
  }

  isCurveSelectable (object) {
    return object.isLine && typeof object.userData.pandauiObjectId === 'string' && this.isSelectable(object)
  }

  getCurvePolyline (object) {
    const position = object.geometry?.getAttribute('position')
    if (position == null || position.count < 2) return []
    const indices = object.geometry.getIndex()
    const pointIndices = []
    if (indices != null) {
      for (let index = 0; index + 1 < indices.count; index += 2) {
        const start = indices.getX(index)
        const end = indices.getX(index + 1)
        if (pointIndices.length === 0) pointIndices.push(start, end)
        else if (pointIndices[pointIndices.length - 1] === start) pointIndices.push(end)
        else return []
      }
    } else {
      for (let index = 0; index < position.count; index++) pointIndices.push(index)
    }
    object.updateWorldMatrix(true, false)
    const point = new THREE.Vector3()
    return pointIndices.map(index => {
      point.fromBufferAttribute(position, index)
      object.localToWorld(point)
      return [point.x, point.y, point.z]
    })
  }

  pickCurve (handler) {
    this.#objectPickHandler = null
    this.#curvePickHandler = handler
  }

  pickObject (handler) {
    this.#curvePickHandler = null
    this.#objectPickHandler = handler
  }

  clearCurveHighlight () {
    this.finishObjectSelection(true)
    this.parameterPicker?.finish(true)
    this.#curvePickHandler = null
    this.#objectPickHandler = null
    this.setSelectedObject(null)
  }

  async commitGumballTransform ({ object, marker, startWorldMatrix, endWorldMatrix }) {
    if (object.userData?.controlPointHandle) return this.#services.controlPoints.commit({ object, marker, startWorldMatrix, endWorldMatrix })
    if (object.userData?.sharedObject) {
      await window.PandaUISceneWorkspace.transform(object, endWorldMatrix.toArray())
      this.#services.refreshSelectionHighlight()
      return { object }
    }
    const inverse = new THREE.Matrix4().getInverse(startWorldMatrix)
    const delta = new THREE.Matrix4().multiplyMatrices(endWorldMatrix, inverse)
    const identity = new THREE.Matrix4()
    if (delta.elements.every((value, index) => Math.abs(value - identity.elements[index]) <= 1.0e-10)) {
      this.#services.refreshSelectionHighlight()
      return { object }
    }

    if (marker?.source === 'clipping-plane') {
      this.#services.syncClippingPlaneTransform?.(object)
      const before = marker.clippingPlaneState
      const after = this.#services.captureClippingPlaneState?.(marker.clippingPlaneId)
      if (before && after) this.#services.getOperations().recordClippingPlaneTransform(before, after)
      this.#services.refreshSelectionHighlight()
      return { object }
    }

    const backendEditable = marker?.documentId != null && marker?.geometryId != null &&
      marker?.poolGeneration != null && !['step-native', 'skp-native'].includes(marker.poolGeneration)
    if (!backendEditable) {
      const parentInverse = new THREE.Matrix4().getInverse(object.parent?.matrixWorld || new THREE.Matrix4())
      this.#services.getOperations().recordState('scene.transform',
        { marker, matrix: new THREE.Matrix4().multiplyMatrices(parentInverse, startWorldMatrix).toArray() },
        { marker, matrix: new THREE.Matrix4().multiplyMatrices(parentInverse, endWorldMatrix).toArray() }, 'Transform object')
      this.#services.refreshSelectionHighlight()
      return { object }
    }

    const elements = delta.elements
    const matrix = [
      elements[0], elements[4], elements[8], elements[12],
      elements[1], elements[5], elements[9], elements[13],
      elements[2], elements[6], elements[10], elements[14],
      elements[3], elements[7], elements[11], elements[15]
    ]
    const parentInverse = new THREE.Matrix4().getInverse(object.parent?.matrixWorld || new THREE.Matrix4())
    await this.#services.getOperations().executeModeling({
      documentId: marker.documentId, command: 'modeling.transform_geometry', geometryRef: marker.geometryRef, matrix
    }, {
      before: { marker, matrix: new THREE.Matrix4().multiplyMatrices(parentInverse, startWorldMatrix).toArray() },
      after: { marker, matrix: new THREE.Matrix4().multiplyMatrices(parentInverse, endWorldMatrix).toArray() }
    })
    this.#services.setDirtyFlag()
    return { object }
  }
parameterPicker = null
isPicking () { return !!(this.parameterPicker || this.#objectSelection) }
attachGumball (object, editable = !object?.userData?.readOnly) {
  if (object?.userData?.controlPointHandle && !object.userData.componentHandle) this.#gumballController?.setMode('translate')
  this.#gumballController?.attach(object, editable)
}
detachGumball () { this.#gumballController?.detach() }
get gumballMode () { return this.#gumballController?.mode }
setGumballMode (mode) { this.#gumballController?.setMode(mode) }
setCamera (camera) { this.#gumballController?.setCamera(camera) }
setViewportSize (width, height) { this.#gumballController?.setViewportSize(width, height) }
updateModeling (action) {
  const methods = { plane: 'setConstructionPlane', grid: 'setGridSnap', 'grid-size': 'setGridSize', endpoint: 'setEndpointSnap', coordinates: 'submitCoordinates' }
  this.#modelingTool?.[methods[action.name]]?.(action.value)
  this.updateModelingPanel()
}
cancelPicking () { this.finishObjectSelection(true); this.parameterPicker?.finish(true) }
dispose () {
  this.cancelWindowSelection()
  this.cancelPicking()
  this.clearModelingPreview()
  this.#gumballController?.dispose()
  this.#gumballController = null
  this.#curvePickHandler = null
  this.#objectPickHandler = null
  this.#pointerDown = null
  this.#contextPointerDown = null
}
createSceneObjectMarker (...args) { return this.#services.createSceneObjectMarker(...args) }
getTransformTarget (...args) { return this.#services.getTransformTarget(...args) }
setGraphGeometry (...args) { return this.#services.setGraphGeometry(...args) }
removeGraphGeometry (...args) { return this.#services.removeGraphGeometry(...args) }
setSelectedObject (...args) { return this.#services.setSelectedObject(...args) }
}
