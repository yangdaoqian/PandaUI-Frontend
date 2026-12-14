import { documentGeometryLocked, sceneObjectLocked, remapLayerView } from '../GeometryDocumentViewState'

const within = (path, parent) => path === parent || path?.startsWith(parent + '::')
const childPath = (parent, name) => parent ? parent + '::' + name : name

export function findLayer (nodes, path) {
  for (const node of nodes || []) {
    if (node.fullPath === path) return node
    if (within(path, node.fullPath)) return findLayer(node.children, path)
  }
}

export function layerReference (doc, path) {
  return { documentId: doc.documentId, poolGeneration: doc.poolGeneration, layerPath: path }
}

export function editableLayers (doc) {
  return !!doc.invalidateLayerObjectIndex && !doc.localImportInProgress && !doc.remeshStream && !doc.disposed
}

function visitScene (doc, visit) {
  function descend (object, top) {
    const data = object.userData
    if (object.isScene || object.isLight || object.isCamera || data.nodePreview || data.nonselectable ||
      data.sharedScene || data.renderBatch || data.selectionHighlight || object === doc.displayLighting?.render || object === doc.displayLighting?.shading) return
    visit(object, top)
    object.children.forEach(child => descend(child, false))
  }
  for (const scene of [doc.three.middleground, doc.three.foreground]) {
    scene?.children.forEach(root => descend(root, true))
  }
}

function objectRoot (object, top) {
  return object.fullLayerPath && (top || object.userData.importedModelObject || object.userData.importedBlockInstance || object.userData.selectionRole === 'whole')
}

function outermost (roots) {
  const set = new Set(roots)
  return [...set].filter(root => {
    for (let parent = root.parent; parent; parent = parent.parent) if (set.has(parent)) return false
    return true
  })
}

export function layerObjects (doc, path, descendants) {
  const roots = []
  visitScene(doc, (object, top) => {
    if (!objectRoot(object, top) || sceneObjectLocked(object)) return
    if (descendants ? !within(object.fullLayerPath, path) : object.fullLayerPath !== path) return
    for (let parent = object; parent; parent = parent.parent) {
      if ((!parent.visible && !parent.userData.renderBatched) || parent.userData.readOnly) return
    }
    roots.push(object)
  })
  return outermost(roots)
}

export function selectedLayerObjects (doc, pipeline) {
  const roots = outermost(pipeline.getSelectedObjects().map(object => pipeline.getTransformTarget(object)))
  return roots.length && roots.every(root => {
    if (!root?.fullLayerPath || sceneObjectLocked(root)) return false
    for (let part = root; part; part = part.parent) {
      if (part.userData.readOnly || part.userData.nodePreview || part.userData.sharedObject || part.userData.sharedDocument) return false
      if (part.isScene) return part === doc.three.middleground || part === doc.three.foreground
    }
    return false
  }) ? roots : []
}

function walkLayers (layer, visit) {
  visit(layer)
  for (const child of layer.children || []) walkLayers(child, visit)
}

function setPath (object, path) {
  object.fullLayerPath = path
  if (object.userData.layerPath != null) object.userData.layerPath = path
}

export function moveObjectsToLayer (doc, roots, path) {
  for (const root of roots) root.traverse(part => setPath(part, path))
  doc.invalidateLayerObjectIndex()
}

function copyToLayer (doc, source, path) {
  const view = Object.create(source)
  view.userData = {}
  const copy = view.clone(false)
  copy.userData = { ...source.userData, pandauiObjectId: copy.uuid, localDocumentId: doc.documentId }
  delete copy.userData.featureEdgeQueued
  const oldId = source.userData.pandauiObjectId
  const edit = doc.geometryEdits?.get(oldId)
  if (edit) doc.geometryEdits.set(copy.uuid, structuredClone(edit))
  const editRef = doc.localGeometryEditRefs?.get(oldId)
  if (editRef) doc.localGeometryEditRefs.set(copy.uuid, editRef)
  if (source.boundingBox) copy.boundingBox = source.boundingBox.clone()
  setPath(copy, path)
  for (const child of source.children) {
    if (!child.userData.selectionHighlight && !child.userData.renderBatch) copy.add(copyToLayer(doc, child, path))
  }
  return copy
}

export function editLayer (doc, path, action, input, pipeline) {
  if (!editableLayers(doc)) throw new Error('Layer editing requires a loaded local document.')
  const layer = path && findLayer(doc.layers, path)
  if (path && !layer) throw new Error('This layer is no longer in the document.')
  const parentPath = path.split('::').slice(0, -1).join('::')
  const parent = parentPath && findLayer(doc.layers, parentPath)
  const container = parent ? parent.children : doc.layers
  const destinationParent = action === 'child' ? path : parentPath
  const lockPath = action === 'new' ? parentPath : path
  if (documentGeometryLocked(layerReference(doc, lockPath))) throw new Error('Unlock the layer or its parent first.')
  if (action === 'move' || action === 'copy') {
    const roots = selectedLayerObjects(doc, pipeline)
    if (!roots.length) throw new Error('Select editable objects in this document.')
    doc.beginRenderBatchUpdate()
    try {
      if (action === 'copy') {
        const copies = roots.map(root => copyToLayer(doc, root, path))
        copies.forEach((copy, i) => {
          roots[i].parent.add(copy)
          doc.configureImportedObject(copy, path, false)
        })
      } else {
        moveObjectsToLayer(doc, roots, path)
      }
      if (action === 'copy') doc.invalidateLayerObjectIndex()
    } finally { doc.endRenderBatchUpdate() }
    return
  }

  const name = String(input || '').trim()
  if (action !== 'delete') {
    if (!name || name.includes('::')) throw new Error('Enter a layer name without the path separator (::).')
    const siblings = action === 'child' ? layer.children || [] : container
    if (siblings.some(other => (action !== 'rename' || other !== layer) && other.label.toLowerCase() === name.toLowerCase())) {
      throw new Error('A layer with this name already exists here.')
    }
  }
  if (action === 'new' || action === 'child') {
    const siblings = action === 'child' ? (layer.children ||= []) : container
    siblings.push({ label: name, fullPath: childPath(destinationParent, name), visible: true, children: [] })
    return
  }
  if (!['rename', 'delete'].includes(action)) throw new Error('Unknown layer command.')
  let destination = childPath(parentPath, name)
  if (action === 'delete') {
    destination = parentPath || (path === 'Default' ? 'Unlayered' : 'Default')
  }
  walkLayers(layer, child => {
    if (documentGeometryLocked(layerReference(doc, child.fullPath))) throw new Error('Unlock the sublayers first.')
  })
  const targets = []
  visitScene(doc, object => {
    if (within(object.fullLayerPath, path)) {
      if (object.userData.readOnly || sceneObjectLocked(object)) throw new Error('Unlock the objects on this layer first.')
      targets.push(object)
    }
  })
  if (action === 'delete') {
    if (targets.length && documentGeometryLocked(layerReference(doc, destination))) throw new Error('The receiving layer is locked.')
    if (targets.length && !findLayer(doc.layers, destination)) doc.layers.push({ label: destination, fullPath: destination, visible: true, children: [] })
    container.splice(container.indexOf(layer), 1)
  } else {
    layer.label = name
    walkLayers(layer, child => { child.fullPath = destination + child.fullPath.slice(path.length) })
  }
  for (const object of targets) setPath(object, action === 'delete' ? destination : destination + object.fullLayerPath.slice(path.length))
  remapLayerView(layerReference(doc, path), action === 'delete' ? null : destination)
  doc.invalidateLayerObjectIndex()
}
