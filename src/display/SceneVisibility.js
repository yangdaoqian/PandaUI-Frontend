import { documentIsolationActive, documentItemLocked, documentItemVisible, hasDocumentLocks, hasDocumentVisibilityOverrides, setDocumentItemVisible, applySharedDocumentVisibility, applyLocalDocumentVisibility, sceneDocumentReference, sceneObjectLocked, setDocumentItemLocked, documentViewSnapshot, restoreDocumentViewSnapshot, setDocumentIsolation, documentReferenceContains } from '../GeometryDocumentViewState'
import { materializeBrepSelection } from '../BrepDisplayRanges'

import { filterOptions, filterSelection, propertyRoot } from './SelectionFilter'
import { isDisplayOnlySharedObject } from './SharedSelectionPolicy'

export default class SceneVisibility {
  #services
  #hiddenObjects = new Set()

  constructor (services) {
    this.#services = services
  }

  treeObjects () {
    const objects = new Map()
    for (const document of this.#services.getModelDocuments()) {
      for (const scene of [document.three?.middleground, document.three?.foreground]) {
        scene?.traverse(object => {
          const data = object.userData || {}
          if (data.renderBatch || data.nodePreview || data.selectionHighlight || data.groupEditBounds || object.isLight || object.isCamera || object.isScene) return
          if (data.importedModelObject || data.importedBlockInstance || (data.blockMemberKey && !object.parent?.userData.blockMemberKey) || data.sharedObject || data.sharedDocument || data.selectionRole === 'whole' || (object.parent === scene && data.pandauiObjectId)) objects.set(object, document)
        })
      }
      document.objectsByGeometryId?.forEach(object => objects.set(object, document))
    }
    this.#services.getPreviewScene?.()?.traverse(object => {
      if (object.userData?.sharedObject || object.userData?.sharedDocument) objects.set(object, null)
    })
    return objects
  }

  refreshDocumentView () {
    this.#services.refreshModelVisibility?.()
    this.treeObjects().forEach((document, object) => {
      if (object.userData.sharedObject || object.userData.sharedDocument) applySharedDocumentVisibility(object)
      else applyLocalDocumentVisibility(object, document)
    })
    const selected = this.#services.getSelectedObjects?.() || [this.#services.getSelectedObjectRoot()].filter(Boolean)
    const remaining = selected.filter(object => {
      for (let part = object; part; part = part.parent) if (!part.visible) return false
      return !sceneObjectLocked(object)
    })
    if (remaining.length !== selected.length) {
      this.#services.controlPoints?.stop?.(false)
      if (remaining.length) this.#services.setSelectedObjects(remaining)
      else this.#services.setSelectedObject(null)
    }
    this.#services.getModelDocuments().forEach(document => document.rebuildRenderBatches?.())
    this.#services.setDirtyFlag(false)
    window.dispatchEvent(new CustomEvent('pandaui-document-view-changed'))
  }

  applyDocumentViewState (state) {
    restoreDocumentViewSnapshot(state)
    this.refreshDocumentView()
    return true
  }

  changeDocumentView (label, change) {
    const before = documentViewSnapshot()
    change()
    const after = documentViewSnapshot()
    this.refreshDocumentView()
    this.#services.getOperations().recordState('scene.document_view', before, after, label)
  }

  childReferences (reference, candidate) {
    if (!documentReferenceContains(reference, candidate)) return []
    const targets = [candidate]
    if (candidate.objectId && candidate.nativeDocumentId && candidate.geometryId) targets.push({ documentId: candidate.nativeDocumentId, geometryId: candidate.geometryId, poolGeneration: candidate.poolGeneration })
    if (reference.geometryId || reference.objectId || reference.nodeInstanceId) return targets
    const ids = [...new Set([reference.documentId, candidate.documentId, candidate.nativeDocumentId, candidate.privateDocumentId, candidate.publicDocumentId].filter(Boolean))]
    for (const documentId of ids) {
      // A private branch must not clear the state of its public ancestor.
      if (documentId === candidate.publicDocumentId && reference.documentId !== documentId) continue
      const document = { documentId, poolGeneration: documentId === candidate.nativeDocumentId || documentId === candidate.documentId ? candidate.poolGeneration : null }
      if (!reference.layerPath) targets.push(document, { ...document, poolGeneration: null })
      const parts = (candidate.layerPath || '').split('::').filter(Boolean)
      parts.forEach((part, index) => {
        const path = parts.slice(0, index + 1).join('::')
        if (reference.layerPath && path !== reference.layerPath && !path.startsWith(reference.layerPath + '::')) return
        targets.push({ ...document, layerPath: path }, { ...document, poolGeneration: null, layerPath: path })
      })
    }
    return targets
  }

  showDocumentTreeChildren (reference) {
    this.changeDocumentView('Show all children', () => {
      setDocumentItemVisible(reference, true)
      this.treeObjects().forEach((document, object) => {
        const candidate = sceneDocumentReference(object, document?.localFileLoaded ? document.documentId : null)
        this.childReferences(reference, candidate).forEach(target => setDocumentItemVisible(target, true))
      })
    })
  }

  setDocumentTreeLocked (reference, locked, descendants = false) {
    this.changeDocumentView(locked ? 'Lock tree item' : descendants ? 'Unlock all children' : 'Unlock tree item', () => {
      setDocumentItemLocked(reference, locked)
      if (descendants) {
        this.treeObjects().forEach((document, object) => {
          const candidate = sceneDocumentReference(object, document?.localFileLoaded ? document.documentId : null)
          this.childReferences(reference, candidate).forEach(target => setDocumentItemLocked(target, locked))
        })
      }
    })
  }

  isolateDocumentTreeItem (reference) {
    this.changeDocumentView(reference ? 'Isolate tree item' : 'End isolation', () => setDocumentIsolation(reference))
  }

  setDocumentTreeVisibility (reference, visible, record = true) {
    const objects = this.#services.documentTreeObjects(reference)
    const before = documentItemVisible(reference)
    setDocumentItemVisible(reference, visible)
    objects.forEach(object => {
      if (reference.geometryId && visible && !object.userData.nodePreview) object.userData.pandauiHidden = false
      const objectVisible = object.userData.nodePreview ? object.userData.documentTreeBaseVisible !== false : object.userData.pandauiHidden !== true
      if (object.userData.sharedObject || object.userData.sharedDocument) applySharedDocumentVisibility(object)
      else {
        const document = this.#services.getModelDocuments().find(doc => doc.documentId === reference.documentId)
        applyLocalDocumentVisibility(object, document, objectVisible)
      }
      if (object.visible) this.#hiddenObjects.delete(object)
    })
    const selected = this.#services.getSelectedObjectRoot()
    let selectedVisible = true
    for (let ancestor = selected; ancestor; ancestor = ancestor.parent) if (!ancestor.visible) selectedVisible = false
    if (selected && !selectedVisible) this.#services.setSelectedObject(null)
    this.refreshDocumentView()
    if (record && before !== visible) this.#services.getOperations().recordState('scene.document_visibility', { reference, visible: before }, { reference, visible }, visible ? 'Show document object' : 'Hide document object')
  }

  contextObjectName (object) {
    return object?.userData?.originalName || object?.name || object?.userData?.originalType || object?.userData?.geometryType || 'unnamed'
  }

  getHiddenObjects () {
    const hidden = new Set()
    const checkOverrides = hasDocumentVisibilityOverrides()
    const visited = new Set()
    const inspect = object => {
      if (!object || visited.has(object)) return
      visited.add(object)
      const data = object.userData
      if (data.nodePreview || data.nonselectable || data.kukaPreview || data.kukaNonSelectable) return
      const reference = checkOverrides && this.objectReference(object)
      if (data.pandauiHidden === true || (reference && !documentItemVisible({ ...reference, visible: true })) ||
          (data.selectionRole === 'whole' && data.documentId && data.geometryId && !documentItemVisible(data))) hidden.add(object)
      object.children.forEach(inspect)
    }
    this.#services.getModelDocuments().forEach(document => {
      inspect(document.three?.middleground)
      inspect(document.three?.foreground)
    })
    inspect(this.#services.getPreviewScene())
    this.#hiddenObjects = hidden
    return Array.from(hidden)
  }

  selectionRoots () {
    return [...new Set(this.#services.getSelectedObjects().map(object => this.selectionTarget(object)))].filter(Boolean)
  }

  selectionTarget (object) {
    const root = this.#services.getTransformTarget(object)
    return root && this.#services.getCurrentGroupEditContext() && !root.userData.pandauiObjectId ? propertyRoot(root) : root
  }

  objectReference (object) {
    const reference = sceneDocumentReference(object)
    if (reference.objectId || (reference.documentId && reference.geometryId)) return reference
    return null
  }

  applyFilter ({ choices, scope }) {
    if (!choices?.length) return
    const group = this.#services.getCurrentGroupEditContext()
    const roots = scope === 'selection' ? this.selectionRoots() : [...new Set(
      [...this.treeObjects().keys(), ...this.selectionRoots()].filter(object => {
        if (!group) return true
        for (let part = object.parent; part; part = part.parent) if (part === group) return true
        return false
      })
        .map(object => this.selectionTarget(object))
    )]
    const candidates = roots.filter(object => {
      if (!object || isDisplayOnlySharedObject(object) || sceneObjectLocked(object)) return false
      for (let part = object; part; part = part.parent) {
        if ((!part.visible && !part.userData.renderBatched) || part.userData.pandauiHidden || part.userData.nonselectable || part.userData.nodePreview) return false
      }
      return true
    })
    this.#services.setSelectedObjects(filterSelection(candidates, choices))
  }

  selectedReferences () {
    return this.selectionRoots().map(object => this.objectReference(object)).filter(Boolean)
  }

  isolateSelection () {
    const refs = this.selectedReferences()
    if (refs.length) this.changeDocumentView('Isolate selected objects', () => setDocumentIsolation(refs))
  }

  lockSelection () {
    const refs = this.selectedReferences()
    if (!refs.length) return
    this.#services.setSelectedObject(null)
    this.changeDocumentView('Lock selected objects', () => refs.forEach(ref => setDocumentItemLocked(ref, true)))
  }

  lockedObjects () {
    if (!hasDocumentLocks()) return []
    return [...this.treeObjects().keys()].filter(object => {
      const ref = this.objectReference(object)
      return ref && documentItemLocked(ref)
    })
  }

  unlockObjects (id) {
    const objects = this.lockedObjects().filter(object => !id || object.uuid === id)
    if (objects.length) this.changeDocumentView('Unlock objects', () => objects.forEach(object => setDocumentItemLocked(this.objectReference(object), false)))
  }

  showContextMenu (clientX, clientY) {
    const hidden = this.getHiddenObjects()
    const locked = this.lockedObjects()
    const roots = this.selectionRoots()
    if (!roots.length && !hidden.length && !locked.length && !documentIsolationActive()) return false
    const selected = roots.length === 1 ? roots[0] : null
    const manageable = roots.length > 0 && roots.every(root => this.objectReference(root))
    const items = []
    if (roots.length) {
      const filters = filterOptions(roots)
      items.push(
        { type: 'zoom-selected', label: 'Zoom Selected', disabled: !selected },
        { label: 'Selection Filter', filters, scope: selected ? 'scene' : 'selection' },
        { type: 'isolate-selected', label: 'Isolate Selected', disabled: !manageable },
        { type: 'lock-selected', label: 'Lock Selected', disabled: !manageable },
        { type: 'hide-selected', label: 'Hide Selected', disabled: roots.some(root => root.userData.readOnly) || (!selected && !manageable) },
        { type: 'control-points-on', label: 'Control Points On · F10', disabled: !selected || !this.#services.controlPoints?.canStart(selected) },
        { type: 'control-points-off', label: 'Control Points Off · F11', disabled: !this.#services.controlPoints?.active || this.#services.controlPoints?.busy }
      )
    } else items.push({ type: 'add-node-menu', label: 'Add Node', x: clientX, y: clientY })
    if (documentIsolationActive()) items.push({ type: 'end-isolation', label: 'End Isolation' })
    items.push({ separator: true },
      { label: 'Unhide',
        disabled: !hidden.length,
        children: [
          { type: 'show-all', label: 'Unhide All (' + hidden.length + ')' },
          ...hidden.map(object => ({ type: 'unhide-object', label: this.contextObjectName(object), id: object.uuid }))
        ] },
      { label: 'Unlock',
        disabled: !locked.length,
        children: [
          { type: 'unlock-objects', label: 'Unlock All (' + locked.length + ')' },
          ...locked.map(object => ({ type: 'unlock-objects', label: this.contextObjectName(object), id: object.uuid }))
        ] })
    this.#services.ui.showMenu(items, clientX, clientY)
    return true
  }

  hideSelectedObject () {
    const roots = this.selectionRoots()
    if (!roots.length) return
    if (roots.length > 1) {
      const refs = this.selectedReferences()
      if (refs.length !== roots.length || roots.some(root => root.userData.readOnly)) return
      this.#services.setSelectedObject(null)
      this.changeDocumentView('Hide selected objects', () => refs.forEach(ref => setDocumentItemVisible(ref, false)))
      return
    }
    const root = roots[0]
    if (root?.userData?.readOnly) return
    if (root.userData.selectionRole === 'brepFace' || root.userData.selectionRole === 'brepEdge') {
      materializeBrepSelection(root)
      const apply = visible => { root.visible = visible; root.userData.pandauiHidden = !visible; this.#services.setDirtyFlag() }
      apply(false)
      this.#services.getOperations().recordState('scene.visibility', { marker: this.#services.createSceneObjectMarker(root), visible: true }, { marker: this.#services.createSceneObjectMarker(root), visible: false }, 'Hide subobject')
      this.#services.setSelectedObject(null)
      return
    }
    if (root.userData.documentId && root.userData.geometryId) {
      this.#hiddenObjects.add(root)
      this.setDocumentTreeVisibility({ documentId: root.userData.documentId, geometryId: root.userData.geometryId, poolGeneration: root.userData.poolGeneration }, false)
      return
    }
    this.#services.getOperations().recordState('scene.visibility',
      { marker: this.#services.createSceneObjectMarker(root), visible: root.visible },
      { marker: this.#services.createSceneObjectMarker(root), visible: false }, 'Hide object')
    this.#services.setSelectedObject(null)
    this.#services.setDirtyFlag()
  }

  showHiddenObject (object) {
    if (object == null) return
    const reference = this.objectReference(object)
    if (reference && !documentItemVisible({ ...reference, visible: true })) {
      this.setDocumentTreeVisibility(reference, true)
      return
    }
    if (object.userData.selectionRole === 'brepFace' || object.userData.selectionRole === 'brepEdge') {
      const apply = visible => { object.visible = visible; object.userData.pandauiHidden = !visible; this.#services.setDirtyFlag() }
      apply(true)
      this.#services.getOperations().recordState('scene.visibility', { marker: this.#services.createSceneObjectMarker(object), visible: false }, { marker: this.#services.createSceneObjectMarker(object), visible: true }, 'Show subobject')
      this.#hiddenObjects.delete(object)
      return
    }
    if (object.userData.documentId && object.userData.geometryId) {
      object.userData.pandauiHidden = false
      this.setDocumentTreeVisibility({ documentId: object.userData.documentId, geometryId: object.userData.geometryId, poolGeneration: object.userData.poolGeneration }, true)
      return
    }
    this.#services.getOperations().recordState('scene.visibility',
      { marker: this.#services.createSceneObjectMarker(object), visible: object.visible },
      { marker: this.#services.createSceneObjectMarker(object), visible: true }, 'Show object')
    this.#services.setDirtyFlag()
  }

  showAllHiddenObjects () {
    const references = [], individual = []
    this.getHiddenObjects().forEach(object => {
      const ref = this.objectReference(object)
      if (ref && !object.userData.pandauiHidden && !documentItemVisible({ ...ref, visible: true })) references.push(ref)
      else individual.push(object)
    })
    if (references.length) this.changeDocumentView('Unhide objects', () => references.forEach(ref => setDocumentItemVisible(ref, true)))
    individual.forEach(object => this.showHiddenObject(object))
  }

  applyObjectVisibilityState (state) {
    const objects = this.#services.resolveSceneObjects(state.marker)
    if (objects.some(object => object.userData?.readOnly)) return false
    if (!objects.length) return false
    objects.forEach(object => {
      materializeBrepSelection(object)
      object.visible = state.visible !== false
      object.userData.pandauiHidden = !object.visible
      if (object.visible) this.#hiddenObjects.delete(object)
      else this.#hiddenObjects.add(object)
    })
    this.#services.setDirtyFlag()
    return true
  }
  reset () { this.#hiddenObjects.clear() }
}
