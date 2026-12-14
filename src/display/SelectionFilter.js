export function propertyRoot (root) {
  let object = root
  while (object.isGroup && !object.userData.instanceDefinitionId && !object.userData.sourceGeometryId &&
    !object.userData.geometryType && !object.userData.importedModelObject && object.children.length === 1) object = object.children[0]
  return object
}

// Use model properties and shading materials even when the viewport is in wire or render mode.
export function selectionProperties (root) {
  const object = propertyRoot(root), data = object.userData
  const properties = new Map()
  const add = (key, value) => {
    if (value == null || value === '' || typeof value === 'object') return
    if (!properties.has(key)) properties.set(key, new Set())
    properties.get(key).add(String(value))
  }
  const annotation = data.annotationProperties || data.modelAnnotation
  const block = data.instanceDefinitionId || data.importedBlockInstance
  add('Type', annotation?.kind || (block ? 'Block instance' : data.geometryType || data.originalType || object.type))
  add('Layer', object.fullLayerPath || root.fullLayerPath)
  add('Name', object.name || data.originalName)
  add('Block definition', data.instanceDefinitionName || data.instanceDefinitionId)
  add('Document', data.localDocumentId || data.documentId)
  add('Display mode', data.subdDisplayMode)
  add('Object ID', data.pandauiObjectId || data.geometryId)
  add('Source geometry ID', data.sourceGeometryId)
  if (block) {
    for (const axis of ['x', 'y', 'z']) {
      add('Position ' + axis.toUpperCase(), object.position[axis])
      add('Rotation ' + axis.toUpperCase() + ' (degrees)', object.rotation[axis] * 180 / Math.PI)
      add('Scale ' + axis.toUpperCase(), object.scale[axis])
    }
  }
  for (const [key, value] of Object.entries(data.objectUserText || {})) properties.set('User Text · ' + key, new Set([String(value)]))
  if (annotation) {
    for (const [key, label] of Object.entries({ text: 'Content', fontFamily: 'Font family', height: 'Text height', scale: 'Annotation scale', style: 'Annotation style' })) add(label, annotation[key])
  }
  add('Color', data.objectDisplayColor)
  object.traverse(part => {
    if (!part.material || part.userData.selectionHighlight || part.userData.renderBatch) return
    const materials = part.userData.displayMaterials || {}
    const shading = materials.shading || part.material
    for (const material of Array.isArray(shading) ? shading : [shading]) {
      if (!data.objectDisplayColor && material.color) add('Color', '#' + material.color.getHexString())
    }
    const render = materials.render || shading
    for (const material of Array.isArray(render) ? render : [render]) add('Material', material.name || material.userData?.pandauiMaterialId || part.userData.renderMaterialId)
  })
  return properties
}

export function filterOptions (objects) {
  const options = new Map()
  for (const object of objects) {
    for (const [key, values] of selectionProperties(object)) {
      if (!options.has(key)) options.set(key, new Set())
      values.forEach(value => options.get(key).add(value))
    }
  }
  return [...options].map(([key, values]) => ({ key, values: [...values].sort() }))
}

export function filterSelection (objects, choices) {
  const groups = new Map()
  for (const [key, value] of choices) {
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(value)
  }
  return objects.filter(object => {
    const properties = selectionProperties(object)
    for (const [key, values] of groups) if (!values.some(value => properties.get(key)?.has(value))) return false
    return true
  })
}
