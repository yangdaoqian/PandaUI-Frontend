import { Box3, Color, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import app from '../PandaUIApp'
import SceneUtilities from '../SceneUtilities'
import releaseTable from '../import/releaseTable'
import { documentGeometryLocked, sceneObjectLocked } from '../GeometryDocumentViewState'
import { editableLayers, moveObjectsToLayer, findLayer, layerReference } from './LayerCommands'
import { writeAnnotation } from '../modeling/ModelAnnotation'
import { setTextDotColor } from '../import/CadTextDisplay'

export function propertySelection () {
  const pipeline = app.getDisplayPipeline()
  const selected = pipeline?.getSelectedObjects() || []
  if (selected.length !== 1) return { count: selected.length }
  let root = pipeline.getSelectedObjectRoot()
  // Block editing selects the placement wrapper. Its display root owns the model properties.
  while (root?.isGroup && !root.userData.instanceDefinitionId && !root.userData.sourceGeometryId &&
    !root.userData.importedModelObject && root.children.length === 1 && pipeline.getCurrentGroupEditContext()) root = root.children[0]
  let owner = root, locked = false
  while (owner && !owner.isScene) {
    const data = owner.userData
    locked ||= data.readOnly || data.sharedObject || data.sharedDocument || data.nodePreview || sceneObjectLocked(owner)
    owner = owner.parent
  }
  const doc = owner && app.modelDocuments().find(d => owner === d.three.middleground || owner === d.three.foreground)
  return { root, doc, count: 1, editable: !!doc && editableLayers(doc) && !locked }
}

function shadeColor (root) {
  let result = root.userData.objectDisplayColor || root.userData.modelAnnotation?.color
  root.traverse(part => {
    if (result || part.userData.selectionHighlight) return
    if (part.userData.annotationDot?.color) {
      result = '#' + new Color(part.userData.annotationDot.color).getHexString()
      return
    }
    const mat = part.userData.displayMaterials?.shading || part.material
    const color = (Array.isArray(mat) ? mat[0] : mat)?.color
    if (color) result = '#' + color.getHexString()
  })
  return result || '#ffffff'
}

export function describeObject (root) {
  const data = root.userData
  const spec = data.modelAnnotation || data.annotationProperties
  const block = !!(data.importedBlockInstance || data.instanceDefinitionId)
  const type = spec?.kind || (block ? 'Block instance' : data.originalType || data.geometryType || root.type)
  return {
    name: root.name,
    layer: root.fullLayerPath || 'Default',
    type,
    blockMember: !!containingDefinition(root),
    color: shadeColor(root),
    userText: JSON.stringify(data.objectUserText || {}, null, 2),
    annotation: spec && { kind: spec.kind, text: spec.text, fontFamily: spec.fontFamily || 'Arial', height: spec.height, scale: spec.scale ?? 1, style: spec.style, scaleEnabled: spec.scaleEnabled },
    block: block && {
      definition: data.instanceDefinitionName || data.instanceDefinitionId || '',
      position: root.position.toArray(),
      rotation: root.rotation.toArray().slice(0, 3).map(n => n * 180 / Math.PI),
      scale: root.scale.toArray()
    }
  }
}

// Each placement owns its override. Templates, sibling instances and the render material library can share the originals.
function setDisplayColor (root, color, resources) {
  const copies = new Map()
  const clone = material => {
    if (!material?.color) return material
    if (!copies.has(material)) {
      const target = material.userData.propertiesColorOwner === root.uuid ? material : material.clone()
      target.userData.propertiesColorOwner = root.uuid
      delete target.userData.pandauiPooledMaterial
      target.color.set(color)
      copies.set(material, target)
    }
    return copies.get(material)
  }
  const colored = material => Array.isArray(material) ? material.map(clone) : clone(material)
  root.traverse(part => {
    if (part.userData.annotationDot && part.element) {
      setTextDotColor(part.element, color)
      part.userData.annotationDot = { ...part.userData.annotationDot, color }
    }
    if (!part.material || part.userData.selectionHighlight) return
    const bag = part.userData.displayMaterials
    if (bag?.shading) {
      const next = { ...bag, shading: colored(bag.shading) }
      if (bag.edge) next.edge = colored(bag.edge)
      if (part.material === bag.shading) part.material = next.shading
      else if (bag.edge && part.material === bag.edge) part.material = next.edge
      part.userData.displayMaterials = next
    } else part.material = colored(part.material)
    resources.track(part)
  })
  root.userData.objectDisplayColor = color
}

async function withImportedAnnotation (doc, root, action) {
  const module = app.getNodeC(), id = root.userData.sourceGeometryId, objectId = root.userData.pandauiObjectId
  const source = doc.geometryEdits?.get(objectId) || await doc.loadLocalGeometryEdit?.(objectId) ||
    doc.importedGeometrySources?.get(id) || await doc.loadLocalGeometry?.(id)
  if (!source || !doc.importedGeometryHeader) throw new Error('Reopen the original model to edit its annotation geometry.')
  const model = module.File3dm.fromByteArray(doc.importedGeometryHeader)
  let geometry, attributes, styles, style
  try {
    geometry = module.CommonObject.decode(source.geometry)
    attributes = module.nodecDecodeAttributes(Uint8Array.from(source.attributes))
    if (geometry instanceof module.AnnotationBase) {
      styles = model.dimstyles()
      style = styles.findId(geometry.dimensionStyleId) || new module.DimensionStyle()
    } else if (!(geometry instanceof module.TextDot)) throw new Error('The stored object has no editable annotation geometry.')
    return action(geometry, attributes, model, style, source)
  } finally { style?.delete(); releaseTable(styles); attributes?.delete(); geometry?.delete(); model?.delete() }
}

// Older Panda documents have native geometry but no cached property fields.
export function readArchivedAnnotation (doc, root) {
  return withImportedAnnotation(doc, root, (geometry, attributes, model, style) => ({
    kind: geometry.constructor.name,
    text: style ? geometry.editableText : geometry.text,
    fontFamily: style ? geometry.fontFamily(style) : geometry.fontFace,
    height: style ? geometry.textHeight(style) : geometry.fontHeight,
    scale: style ? geometry.modelSpaceScale(style, model, attributes) : 1,
    style: style?.name || '',
    scaleEnabled: !!style && geometry.usesModelScale(model, attributes)
  }))
}

function prepareImportedAnnotation (doc, root, spec, color) {
  return withImportedAnnotation(doc, root, (geometry, attributes, model, style, source) => {
    if (style) {
      if (!geometry.editText(style, model, spec.text, spec.height, spec.scaleEnabled === false ? 0 : spec.scale)) throw new Error('OpenNURBS could not update this annotation.')
      if (spec.fontFamily && geometry.fontFamily(style) !== spec.fontFamily && !geometry.setFontFamily(style, spec.fontFamily)) throw new Error('OpenNURBS could not apply the font family.')
    } else {
      geometry.text = spec.text
      geometry.fontHeight = spec.height
      geometry.fontFace = spec.fontFamily
    }
    const rgb = new Color(color), resources = []
    let bounds
    try {
      const result = SceneUtilities.annotationDisplay(geometry, attributes, model, { r: rgb.r * 255, g: rgb.g * 255, b: rgb.b * 255 }, resources)
      if (!result) throw new Error('The annotation has no visible content.')
      const [display, box] = result
      bounds = box
      return {
        display,
        bounds: new Box3(new Vector3(...box.min), new Vector3(...box.max)),
        resources,
        edit: { geometry: geometry.encode(), attributes: Array.from(source.attributes) }
      }
    } catch (error) {
      resources.forEach(resource => resource.dispose())
      throw error
    } finally { bounds?.delete() }
  })
}

function assertSelection (doc, root) {
  const current = propertySelection()
  if (current.doc !== doc || current.root !== root || !current.editable) throw new Error('Select an editable object in a loaded local document.')
}

function containingDefinition (part) {
  let owner = part.parent
  while (owner && !owner.userData.instanceDefinitionId) owner = owner.parent
  return owner?.userData.instanceDefinitionId
}

function definitionMembers (doc, root) {
  const definition = containingDefinition(root)
  const { blockMemberKey, sourceGeometryId } = root.userData
  if (!definition || (!blockMemberKey && !sourceGeometryId)) return [root]
  const targets = []
  for (const scene of [doc.three.middleground, doc.three.foreground]) {
    scene.traverse(part => {
      const matches = blockMemberKey ? part.userData.blockMemberKey === blockMemberKey : part.userData.sourceGeometryId === sourceGeometryId
      if (matches && containingDefinition(part) === definition) targets.push(part)
    })
  }
  return targets
}

export async function applyObjectProperties (doc, root, before, form) {
  assertSelection(doc, root)
  const pipeline = app.getDisplayPipeline()
  const changedLayer = form.layer !== before.layer
  if (changedLayer && !root.fullLayerPath) throw new Error('This selection cannot be moved to another layer.')
  if (changedLayer && (!findLayer(doc.layers, form.layer) || documentGeometryLocked(layerReference(doc, form.layer)))) throw new Error('Choose an unlocked layer in this document.')
  const userText = JSON.parse(form.userText)
  if (!userText || Array.isArray(userText) || typeof userText !== 'object' ||
      Object.entries(userText).some(([key, value]) => !key.trim() || typeof value !== 'string')) throw new Error('User text requires a JSON object with string keys and values.')
  const annotation = form.annotation
  const annotationChanged = annotation && ['height', 'scale', 'text', 'fontFamily'].some(key => annotation[key] !== before.annotation[key])
  if (annotationChanged && (![annotation.height, annotation.scale].every(n => Number.isFinite(n) && n > 0) ||
      (annotation.kind === 'TextDot' && !Number.isInteger(annotation.height)))) throw new Error('Enter a positive height and scale. Text dot height is in whole pixels.')
  const block = form.block
  if (block && (!block.position.every(Number.isFinite) || !block.rotation.every(Number.isFinite) || !block.scale.every(n => Number.isFinite(n) && n !== 0))) throw new Error('Enter finite block coordinates and angles, and nonzero scale values.')
  const placementChanged = block && ['position', 'rotation', 'scale'].some(key => block[key].some((n, i) => n !== before.block[key][i]))
  if (placementChanged && before.block.scale.some(n => n === 0)) throw new Error('Cannot edit a singular block transform.')
  const prepared = annotationChanged && root.userData.annotationProperties
    ? await prepareImportedAnnotation(doc, root, annotation, form.color) : null
  try { assertSelection(doc, root) } catch (error) { prepared?.resources.forEach(r => r.dispose()); throw error }

  const targets = definitionMembers(doc, root)
  const editingGroup = pipeline.getCurrentGroupEditContext()
  if (prepared && pipeline.getSelectedObjects().some(part => part !== root && pipeline.isDescendantOf(part, root))) {
    pipeline.setSelectedObject(root)
  }
  if (editingGroup) pipeline.restoreGroupEditIsolation()
  doc.beginRenderBatchUpdate()
  try {
    for (const root of targets) {
      if (prepared) {
        for (const child of [...root.children]) {
          root.remove(child)
          child.traverse(p => { doc.disposableResources.untrack(p); if (p.geometry) doc.disposableResources.releaseGeometry(p.geometry) })
        }
        const display = prepared.display.clone(true)
        root.add(...display.children.slice())
        root.boundingBox = prepared.bounds.clone()
        root.userData.annotationProperties = prepared.display.userData.annotationProperties
        doc.geometryEdits ||= new Map()
        doc.geometryEdits.set(root.userData.pandauiObjectId, prepared.edit)
        doc.configureImportedObject(root, root.fullLayerPath, false)
      } else if (annotationChanged) {
        writeAnnotation(doc, app.getNodeC(), { ...root.userData.modelAnnotation, ...annotation, color: form.color }, root)
      }
      if (form.name !== before.name) root.name = form.name
      if (form.userText !== before.userText) root.userData.objectUserText = userText
      if (prepared || (block && form.userText !== before.userText)) {
        root.traverse(part => {
          if (part.userData.blockTextField) SceneUtilities.updateBlockText(part, doc.disposableResources, !!prepared)
        })
      }
      if (form.color !== before.color || (annotationChanged && root.userData.objectDisplayColor)) {
        setDisplayColor(root, form.color, doc.disposableResources)
        if (root.userData.modelAnnotation) root.userData.modelAnnotation = { ...root.userData.modelAnnotation, color: form.color }
      }
      if (placementChanged) {
        if (root.matrixAutoUpdate) root.updateMatrix()
        const ratios = block.scale.map((n, i) => n / before.block.scale[i])
        if (block.rotation.some((n, i) => n !== before.block.rotation[i])) {
          const angles = block.rotation.map(n => n * Math.PI / 180)
          const rotation = new Quaternion().setFromEuler(new Euler(...angles, root.rotation.order))
          rotation.multiply(root.quaternion.clone().inverse())
          root.matrix.premultiply(new Matrix4().makeRotationFromQuaternion(rotation))
        }
        root.matrix.multiply(new Matrix4().makeScale(...ratios)).setPosition(...block.position)
        root.matrix.decompose(root.position, root.quaternion, root.scale)
        root.matrixWorldNeedsUpdate = true
        root.updateMatrixWorld(true)
      }
    }
    if (changedLayer) moveObjectsToLayer(doc, targets, form.layer)
    if (prepared) {
      prepared.display.traverse(part => {
        if (part.userData.blockTextField) doc.disposableResources.releaseGeometry(part.geometry)
      })
    }
  } finally {
    doc.endRenderBatchUpdate()
    if (editingGroup) pipeline.refreshGroupEditIsolation()
  }
  if (changedLayer) app.refreshLayerTree()
  pipeline.refreshSelectionHighlight()
  pipeline.setDirtyFlag()
  window.PandaUISceneWorkspace?.notify()
}
