import * as THREE from 'three'
import { releaseBrepSelection } from '../BrepDisplayRanges'
import { createFeatureEdgeGeometry, EDGE_LAYER_NAKED, EDGE_LAYER_UNWELDED, EDGE_LAYER_CREASE, usesMeshFeatureEdges } from './MeshFeatureEdges'
import { createPointMaterial } from '../PointDisplaySettings'
import { isDisplayOnlySharedObject } from './SharedSelectionPolicy'
import { sceneObjectLocked } from '../GeometryDocumentViewState'

export default class SceneSelection {
  #services
  #selectedObject = null
  #multiple = []
  #selectionHighlight = null
  #selectedLabels = new Set()

  constructor (services) {
    this.#services = services
  }

  highlightCurve (curveId) {
    const activeModel = this.#services.getActiveModel()
    let curve = null
    if (activeModel != null) {
      activeModel.three.middleground.traverse(object => {
        if (curve == null && object.isLine && object.userData.pandauiObjectId === curveId) curve = object
      })
    }
    this.setSelectedObject(curve)
    return curve != null
  }

  setSelectedObject (object, clientX = null, clientY = null) {
    if (sceneObjectLocked(object)) object = null
    if (isDisplayOnlySharedObject(object)) object = null
    for (let ancestor = object; ancestor; ancestor = ancestor.parent) {
      if (ancestor.userData?.nodePreview || ancestor.userData?.nonselectable) { object = null; break }
    }
    if (!this.#multiple.length && this.#selectedObject === object) {
      if (object != null && Number.isFinite(clientX) && Number.isFinite(clientY)) this.showSelectionInfo(object, clientX, clientY)
      if (object != null) this.#services.notifySelectionChanged(this.#services.getSelectedMaterialSettings(), { reason: 'object-selection' })
      return
    }
    this.restoreSelectedObject()
    this.#selectedObject = object
    if (object == null) {
      this.#services.notifySelectionChanged(null, { reason: 'object-selection' })
      this.#services.setDirtyFlag()
      return
    }

    // A hit from a merged render batch must become a real source object before
    // it can receive a gumball, material edits, or a tree marker.
    this.#services.materializeRenderObject?.(object)
    this.#services.captureSelection(object)

    this.#selectionHighlight = this.createSelectionHighlight(object, true)
    if (this.#selectionHighlight != null) this.addSelectionHighlight()
    const transformTarget = this.#services.getTransformTarget(object)
    if (!this.#services.isPicking() && transformTarget != null) this.#services.attachGumball(transformTarget, !transformTarget.userData?.readOnly)
    if (Number.isFinite(clientX) && Number.isFinite(clientY)) this.showSelectionInfo(object, clientX, clientY)
    this.#services.notifySelectionChanged(this.#services.getSelectedMaterialSettings(), { reason: 'object-selection' })
    this.#services.setDirtyFlag()
  }

  showSelectionInfo (object, clientX, clientY) {
    if (object == null) return
    const position = object.geometry?.getAttribute('position')
    const index = object.geometry?.getIndex()
    const root = this.#services.getTransformTarget(object)
    const type = String(object.userData?.originalType || object.userData?.geometryType || object.type || 'geometry').toLowerCase()
    const pnurbs = /^(subd|pnurbs)$/i.test(root?.userData?.geometryType) || type === 'subd' || type === 'pnurbs'
    const rows = [
      ['Name', object.userData?.originalName || object.name || 'unnamed'],
      ['Type', pnurbs ? 'PNurbs' : type]
    ]
    const shared = root?.userData?.sharedObject || root?.userData?.sharedDocument
    if (shared?.ownerUsername && shared.publicationState !== 'published') rows.push(['Owner', shared.ownerUsername])
    if (object.fullLayerPath) rows.push(['Layer', object.fullLayerPath])
    if (Number.isInteger(object.userData?.sourceObject)) rows.push(['Source Index', String(object.userData.sourceObject)])
    if (position != null) rows.push(['Vertices', position.count.toLocaleString()])
    if (object.isMesh && index != null) rows.push(['Triangles', Math.floor(index.count / 3).toLocaleString()])
    else if (object.isLine && index != null) rows.push(['Segments', Math.floor(index.count / 2).toLocaleString()])

    this.#services.ui.showSelection(rows, clientX, clientY)
  }

  setSelectedObjects (objects) {
    if (objects.length < 2) return this.setSelectedObject(objects[0] || null)
    this.restoreSelectedObject()
    this.#multiple = objects.slice()
    this.refreshSelectionHighlight()
    this.#services.ui.state.status = objects.length + ' objects selected'
    this.#services.notifySelectionChanged(null, { reason: 'object-selection', count: objects.length })
  }

  get objects () {
    return this.#multiple.length ? this.#multiple.slice() : this.#selectedObject ? [this.#selectedObject] : []
  }

  createSelectionHighlight (object, highlightLabels = false) {
    let highlight = null
    const color = 0xffff00
    const root = this.#services.getTransformTarget(object)
    if (root?.userData?.clippingPlaneId != null) {
      const highlight = new THREE.Group()
      highlight.userData.worldSpaceHighlight = true
      root.children.filter(child => child.isLine).forEach(edge => {
        const material = new THREE.LineBasicMaterial({ color, toneMapped: false, transparent: false, opacity: 1, depthTest: false, depthWrite: false })
        const line = edge.isLineSegments ? new THREE.LineSegments(edge.geometry, material) : new THREE.LineLoop(edge.geometry, material)
        line.userData.selectionHighlight = true
        line.raycast = () => {}
        highlight.add(line)
      })
      highlight.renderOrder = 2493
      highlight.traverse(child => { child.renderOrder = 2493; child.userData.selectionHighlight = true; child.userData.nonselectable = true })
      highlight.userData.selectionHighlight = true
      return highlight
    }
    const edgeObjects = []
    const bakedWires = []
    const annotationFills = []
    const pointObjects = []
    const dimension = root.userData.geometryType === 'Dimension'
    const pnurbs = /^(pnurbs|subd)$/i.test(root.userData.geometryType)
    root.traverseVisible(child => {
      if (child.userData?.selectionHighlight || child.userData?.nonselectable || child.userData?.renderBatch) return
      if (highlightLabels && child.userData.annotationDot && child.element) {
        child.element.style.outline = '2px solid #ffff00'
        this.#selectedLabels.add(child.element)
      }
      if (child.isPoints) pointObjects.push(child)
      if (pnurbs && child.isLine && !child.userData.pnurbsTopologyEdges) return
      if (child.isMesh && (child.userData.cadText || root.userData.modelAnnotation)) {
        annotationFills.push(child)
        return
      }
      if (child.isMesh && dimension) {
        const geometry = createFeatureEdgeGeometry(child.geometry, EDGE_LAYER_NAKED)
        if (geometry) edgeObjects.push({ source: child, geometry })
        return
      }
      if (!child.isLine || child.userData.meshFaceEdges) return
      const edgeLayer = child.userData.edgeLayer
      if (dimension ? edgeLayer && edgeLayer !== 'annotation' : child.userData.surfaceWires) {
        if (!dimension && child.userData.edgeLines) bakedWires.push({ source: child })
        return
      }
      if (child.userData.meshGeometryEdges && !child.userData.edgeLayer && !child.userData.surfaceWires) return
      edgeObjects.push({ source: child })
    })
    const visibleEdges = edgeObjects.length ? edgeObjects : bakedWires
    if (visibleEdges.length > 0 || pointObjects.length > 0 || annotationFills.length > 0) {
      highlight = new THREE.Group()
      highlight.userData.worldSpaceHighlight = true
      const addPart = (part, source) => {
        source.updateWorldMatrix(true, false)
        part.matrixAutoUpdate = false
        part.matrix.copy(source.matrixWorld)
        part.matrixWorldNeedsUpdate = true
        highlight.add(part)
      }
      annotationFills.forEach(source => addPart(new THREE.Mesh(source.geometry, new THREE.MeshBasicMaterial({
        color, side: THREE.DoubleSide, toneMapped: false, depthTest: false, depthWrite: false
      })), source))
      visibleEdges.forEach(({ source: edge, geometry }) => {
        const material = new THREE.LineBasicMaterial({ color, toneMapped: false, transparent: false, opacity: 1, depthTest: false, depthWrite: false })
        const Line = geometry || edge.isLineSegments ? THREE.LineSegments : edge.isLineLoop ? THREE.LineLoop : THREE.Line
        const line = new Line(geometry || edge.geometry, material)
        if (geometry) line.userData.ownedSelectionGeometry = true
        addPart(line, edge)
      })
      pointObjects.forEach(points => addPart(new THREE.Points(points.geometry, createPointMaterial({
        color,
        size: Math.max(Number(points.material?.size) || 1, 7),
        sizeAttenuation: false,
        transparent: false,
        opacity: 1,
        depthTest: false,
        depthWrite: false,
        toneMapped: false
      })), points))
    } else if (object.isLine && !object.userData?.meshFaceEdges && !object.userData?.meshGeometryEdges) {
      const material = new THREE.LineBasicMaterial({ color, toneMapped: false, transparent: false, opacity: 1, depthTest: false, depthWrite: false })
      highlight = object.isLineSegments
        ? new THREE.LineSegments(object.geometry, material)
        : new THREE.Line(object.geometry, material)
    }
    // Mesh-only members (including progressive import packets) have no analytic edge
    // object. Draw the SAME edges the mesh shows at rest: boundary plus creases above 30
    // degrees, from the shared extractor.
    //
    // This used to call THREE.EdgesGeometry. That is a different rule - it quantises
    // positions and pairs triangles by nearest vertex, so a mesh displayed one set of edges
    // and, once selected, a visibly different set on top of it. Selecting an object must not
    // change which edges it has, only their colour.
    if (highlight == null) {
      const outlines = new THREE.Group()
      outlines.userData.worldSpaceHighlight = true
      root.traverseVisible(child => {
        if (!child.isMesh || !child.geometry || child.userData?.selectionHighlight || child.userData?.nonselectable || child.userData?.renderBatch) return
        if (child.userData.localDocumentId || child.userData.topologyMesh || !usesMeshFeatureEdges(child)) return
        // The extractor honours drawRange itself, so no compaction copy is needed here.
        // Both edge layers are highlighted, matching whatever the mesh is currently showing:
        // naked edges and creases are separate display layers, and a selected object must not
        // gain or lose either one.
        const geometry = createFeatureEdgeGeometry(child.geometry, EDGE_LAYER_UNWELDED) ||
          createFeatureEdgeGeometry(child.geometry, EDGE_LAYER_CREASE)
        if (!geometry) return
        const outline = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, depthTest: false, depthWrite: false, toneMapped: false }))
        child.updateWorldMatrix(true, false)
        outline.matrixAutoUpdate = false
        outline.matrix.copy(child.matrixWorld)
        outline.matrixWorld.copy(child.matrixWorld)
        outline.userData.ownedSelectionGeometry = true
        outline.raycast = () => {}
        outlines.add(outline)
      })
      if (outlines.children.length) highlight = outlines
    }
    if (highlight == null) {
      const bounds = new THREE.Box3().setFromObject(root)
      if (bounds.isEmpty()) return null
      highlight = new THREE.Box3Helper(bounds, color)
      highlight.material.depthTest = false
      highlight.material.depthWrite = false
      highlight.material.toneMapped = false
      highlight.userData.ownedSelectionGeometry = true
      highlight.userData.worldSpaceHighlight = true
    }
    if (highlight.userData.worldSpaceHighlight !== true) {
      object.updateWorldMatrix(true, false)
      highlight.matrixAutoUpdate = false
      highlight.matrix.copy(object.matrixWorld)
      highlight.matrixWorld.copy(object.matrixWorld)
      highlight.matrixWorldNeedsUpdate = true
    }
    highlight.renderOrder = 1001
    highlight.traverse(child => { child.renderOrder = 1001; child.userData.selectionHighlight = true; child.userData.nonselectable = true })
    highlight.userData.selectionHighlight = true
    return highlight
  }

  restoreSelectedObject () {
    this.clearLabelHighlight()
    this.#services.detachGumball()
    this.#services.clearMaterialSelection()
    const previous = this.#selectedObject
    this.#selectedObject = null
    if (this.#multiple.length) this.#services.ui.state.status = ''
    this.#multiple = []
    this.#services.ui.clearSelection()
    if (this.#selectionHighlight != null) {
      this.#selectionHighlight.parent?.remove(this.#selectionHighlight)
      this.#selectionHighlight.traverse(object => { object.material?.dispose(); if (object.userData.ownedSelectionGeometry) object.geometry?.dispose() })
      this.#selectionHighlight = null
    }
    releaseBrepSelection(previous)
    this.#services.restoreRenderBatches?.()
  }

  refreshSelectionHighlight () {
    this.clearLabelHighlight()
    if (this.#selectionHighlight != null) {
      this.#selectionHighlight.parent?.remove(this.#selectionHighlight)
      this.#selectionHighlight.traverse(object => { object.material?.dispose(); if (object.userData.ownedSelectionGeometry) object.geometry?.dispose() })
      this.#selectionHighlight = null
    }
    if (this.#multiple.length) {
      const group = new THREE.Group()
      group.userData.selectionHighlight = true
      for (const object of this.#multiple) {
        const highlight = this.createSelectionHighlight(object, true)
        if (highlight) group.add(highlight)
      }
      this.#selectionHighlight = group
      this.addSelectionHighlight()
    } else {
      if (this.#selectedObject == null) return
      this.#selectionHighlight = this.createSelectionHighlight(this.#selectedObject, true)
      if (this.#selectionHighlight != null) this.addSelectionHighlight()
    }
    this.#services.setDirtyFlag()
  }

  addSelectionHighlight () {
    const scene = this.#services.getSelectionScene?.(this.#selectedObject) || this.#services.getPreviewScene()
    scene.add(this.#selectionHighlight)
  }

  clearLabelHighlight () {
    this.#selectedLabels.forEach(element => element.style.removeProperty('outline'))
    this.#selectedLabels.clear()
  }

  updateSelectionHighlightForTransform (dragging) {
    if (dragging) {
      if (this.#selectionHighlight != null) this.#selectionHighlight.visible = false
    } else {
      this.refreshSelectionHighlight()
    }
    this.#services.setDirtyFlag()
  }

  getSelectedObjectRoot () {
    return this.#selectedObject == null ? null : this.#services.getTransformTarget(this.#selectedObject)
  }
  get object () { return this.#selectedObject }
  get highlight () { return this.#selectionHighlight }
}
