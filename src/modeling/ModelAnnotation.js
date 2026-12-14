import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { createCadTextLayout, textDotElement } from '../import/CadTextDisplay'

const layoutText = createCadTextLayout()
const vector = xyz => new THREE.Vector3().fromArray(xyz)
const styledResources = new WeakSet()

// Use the same definition points and plane for the native object and its viewport representation.
function buildAnnotation (module, spec) {
  const { kind, text, plane } = spec
  if (kind === 'TextDot') {
    const origin = spec.points?.[0]
    if (spec.points?.length !== 1 || !Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite)) throw new Error('Supply a finite dot location.')
    if (!text?.trim()) throw new Error('Enter the dot text.')
    if (!Number.isSafeInteger(spec.height) || spec.height < 3 || spec.height > 2147483647) throw new Error('Dot height must be a whole number from 3 to 2147483647.')
    const native = new module.TextDot(text, origin)
    try {
      native.fontHeight = spec.height
      if (spec.fontFamily) native.fontFace = spec.fontFamily
      return { archive: native.encode(), label: text, segments: [], dot: {
        text, color: spec.color, fontFamily: native.fontFace || 'Arial', fontSize: native.fontHeight + 'px'
      } }
    } finally { native.delete() }
  }
  const height = spec.height * (spec.scale ?? 1)
  if (!['Distance', 'Text', 'Leader', 'Hatch'].includes(kind)) throw new Error('Unknown annotation kind.')
  if (spec.points.length !== (kind === 'Text' ? 1 : 2)) throw new Error('Supply the annotation definition points.')
  if (!(Number.isFinite(height) && height > 0)) throw new Error('Enter a positive text height in model units.')
  if ((kind === 'Leader' || kind === 'Text') && !text.trim()) throw new Error('Enter the annotation text.')
  const points = spec.points.map(vector)
  if (points.some(p => !p.toArray().every(Number.isFinite))) throw new Error('Invalid annotation coordinates.')
  const origin = points[0], end = points[1]
  let x = plane === 'YZ' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
  let y = plane === 'XY' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)
  if (!['XY', 'XZ', 'YZ'].includes(plane)) {
    if (![plane?.xAxis, plane?.yAxis].every(a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite))) throw new Error('Supply two finite annotation plane axes.')
    x = vector(plane.xAxis).normalize()
    y = vector(plane.yAxis).normalize()
  }
  const normal = x.clone().cross(y)
  if (normal.lengthSq() < 1e-18) throw new Error('The annotation plane axes must be nonzero and independent.')
  normal.normalize()
  y.crossVectors(normal, x).normalize()
  let label = text, anchor = origin, fill, vertices = points
  const segments = []
  const segment = (a, b) => segments.push(a, b)
  const arrow = (tip, direction, size) => {
    const tail = tip.clone().addScaledVector(direction, size)
    const side = normal.clone().cross(direction)
    segment(tip, tail.clone().addScaledVector(side, size * 0.3))
    segment(tip, tail.clone().addScaledVector(side, -size * 0.3))
  }
  if (end) {
    const delta = end.clone().sub(origin)
    const distance = delta.length()
    if (distance < 1e-9) throw new Error('Pick two distinct points.')
    if (kind === 'Distance' || kind === 'Leader') {
      x = delta.clone().normalize()
      if (Math.abs(normal.dot(x)) > 0.99) normal.copy(y)
      y = normal.clone().cross(x).normalize()
      normal.crossVectors(x, y)
      const arrowSize = Math.min(height, distance / 4)
      if (kind === 'Distance') {
        const a = origin.clone().addScaledVector(y, height * 1.5)
        const b = end.clone().addScaledVector(y, height * 1.5)
        segment(origin, a); segment(end, b); segment(a, b)
        arrow(a, x, arrowSize); arrow(b, x.clone().negate(), arrowSize)
        anchor = a.clone().lerp(b, 0.5).addScaledVector(y, height * 0.25)
        vertices = [origin, end, a]
        label = (text || '<>').replace(/<>/g, String(Number(distance.toFixed(4))))
      } else {
        segment(origin, end); arrow(origin, x, arrowSize)
        anchor = end
      }
    } else if (kind === 'Hatch') {
      const dx = delta.dot(x), dy = delta.dot(y)
      if (Math.min(Math.abs(dx), Math.abs(dy)) < 1e-9) throw new Error('The rectangle needs width and height in the selected plane.')
      const b = origin.clone().addScaledVector(x, dx), d = origin.clone().addScaledVector(y, dy)
      vertices = [origin, b, b.clone().addScaledVector(y, dy), d]
      fill = new THREE.BufferGeometry().setFromPoints(vertices)
      fill.setIndex([0, 1, 2, 0, 2, 3])
      label = ''
    }
  }
  if (label) {
    const layout = layoutText(label, kind === 'Distance' ? 0.5 : 0, 'baseline', 1.4, 0, spec.fontFamily || 'Arial')
    const coords = []
    for (let i = 0; i < layout.positions.length; i += 2) {
      coords.push(...anchor.clone().addScaledVector(x, height * layout.positions[i]).addScaledVector(y, height * layout.positions[i + 1]).toArray())
    }
    fill = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coords, 3))
    fill.setIndex(layout.indices)
  }
  const frame = { origin: origin.toArray(), xAxis: x.toArray(), yAxis: y.toArray(), zAxis: normal.toArray() }
  const native = module.nodecCreateModelAnnotation(kind, text, frame, vertices.map(p => p.toArray()), spec.height, spec.scale ?? 1)
  if (!native) { fill?.dispose(); throw new Error('openNURBS could not create the annotation.') }
  try {
    if (spec.fontFamily && native.setFontFamily) {
      const style = new module.DimensionStyle()
      try {
        if (!native.setFontFamily(style, spec.fontFamily)) throw new Error('Cannot apply the annotation font.')
      } finally { style.delete() }
    }
    const archive = native.encode()
    if (!archive?.data) throw new Error('Failed to archive the annotation.')
    return { archive, label, fill, segments }
  } catch (error) {
    fill?.dispose()
    throw error
  } finally { native.delete() }
}

export function annotationPacket (module, spec) {
  const { archive, fill, segments, dot } = buildAnnotation(module, spec)
  try {
    const renderParts = []
    if (dot) renderParts.push({ role: 'edge', preview: { type: 'textDots', positions: spec.points[0], texts: [dot.text], dotHeight: spec.height } })
    if (fill) renderParts.push({ role: 'surface', preview: { type: 'mesh', positions: Array.from(fill.attributes.position.array), indices: Array.from(fill.index.array) } })
    if (segments.length) renderParts.push({ role: 'edge', preview: { type: 'lineSegments', positions: segments.flatMap(p => p.toArray()) } })
    return { __geo: 'panda.geometry', data: archive, modelAnnotation: spec, renderParts }
  } finally { fill?.dispose() }
}

export function writeAnnotation (doc, module, spec, existing = null) {
  const { kind, color } = spec
  const { archive, label, fill, segments, dot } = buildAnnotation(module, spec)
  const sourceId = doc.retainImportedMesh(module, archive, label || kind)
  const root = existing || new THREE.Group()
  if (existing) {
    doc.invalidateRenderObject(root)
    for (const child of [...root.children]) {
      root.remove(child)
      doc.disposableResources.untrack(child)
      if (styledResources.has(child) && child.geometry) {
        doc.disposableResources.releaseGeometry(child.geometry)
        doc.disposableResources.delete(child.material)
        child.material.dispose()
      }
    }
    const previousId = root.userData.sourceGeometryId
    let shared = false
    for (const scene of [doc.three.middleground, doc.three.foreground]) scene.traverse(part => { if (part !== root && part.userData.sourceGeometryId === previousId) shared = true })
    if (!shared) doc.importedGeometrySources.delete(previousId)
  }
  root.name = label || kind
  root.fullLayerPath ||= 'Default'
  Object.assign(root.userData, { modelAnnotation: spec, importedModelObject: true, geometryType: kind === 'Distance' ? 'DimLinear' : kind, sourceGeometryId: sourceId })
  root.userData.pandauiObjectId ||= root.uuid
  root.userData.localDocumentId = doc.documentId
  if (dot) {
    const display = new CSS2DObject(textDotElement(dot))
    display.position.fromArray(spec.points[0])
    display.userData.annotationDot = dot
    root.add(display)
  }
  if (fill) {
    const mesh = new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }))
    mesh.userData.cadText = true
    root.add(mesh)
  }
  if (segments.length) root.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segments), new THREE.LineBasicMaterial({ color })))
  for (const child of root.children) { styledResources.add(child); doc.disposableResources.track(child) }
  if (!existing) {
    const scene = dot ? doc.three.foreground : doc.three.middleground
    scene.add(root)
  }
  root.boundingBox = dot ? new THREE.Box3().setFromPoints([vector(spec.points[0])]) : new THREE.Box3().setFromObject(root)
  return root
}
