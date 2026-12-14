import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'
import { createPointMaterial } from './PointDisplaySettings'
import { textDotElement } from './import/CadTextDisplay'
import { renderPreviewSurfaceDepth } from './PreviewSurfaceRendering'
import GlslLineList from './GlslLineList'
import { curvatureCombLines } from './modeling/PNurbsEditDisplay'
import { archivePreviewParts, sampleCurve } from './display/ArchivePreviewParts.js'
import { curveSnapArc } from './display/ObjectSnaps.js'
import { brepWireParts } from './display/BrepWireDisplay.js'
import { requestArchivePreview, throwIfPreviewAborted } from './display/ArchivePreviewClient.js'

/* global Rhino3d */

// RhinoGeometryConverter.js
// 鐏忓棗鎮楃粩?Rhino 閸戠姳缍嶆担鎾存殶閹诡喛娴嗛幑顫礋 Three.js 閸欘垱妯夌粈铏规畱鐎电钖勯妴?// 閺€顖涘瘮: Mesh, Brep, SubD, Curve, Point, Vector, Plane, Line, Box, Circle, Arc, Rectangle, Transform, Matrix, Surface

const GEOMETRY_TYPES = {
  MESH: 'panda.mesh',
  BREP: 'panda.brep',
  PNURBS: 'panda.pnurbs',
  // Legacy packet spelling. normalizeGeometryType() upgrades it on read.
  SUBD: 'panda.pnurbs',
  CURVE: 'panda.curve',
  POLYLINE: 'panda.polyline',
  SURFACE: 'panda.surface',
  LINE: 'panda.line',
  CIRCLE: 'panda.circle',
  ARC: 'panda.arc',
  RECTANGLE: 'panda.rectangle',
  MESHFACE: 'panda.meshface',
  POINT: 'panda.point',
  VECTOR: 'panda.vector',
  PLANE: 'panda.plane',
  BOX: 'panda.box',
  TRANSFORM: 'panda.transform',
  MATRIX: 'panda.matrix',
  OTHER: 'panda.geometry'
}

export function normalizeGeometryType (type) {
  if (typeof type !== 'string') return type
  const normalized = type.replace(/^rhino\./, 'panda.')
  return normalized === 'panda.subd' ? GEOMETRY_TYPES.PNURBS : normalized
}

// NodeC is the only rhino3dm binding this build ships. There is no global
// Rhino3d object with a fromBase64() method, so archive packets must be decoded
// through an explicitly supplied module.
let rhinoModuleProvider = null

export function setRhinoModuleProvider (provider) {
  rhinoModuleProvider = typeof provider === 'function' ? provider : null
}

function rhinoModule () {
  if (rhinoModuleProvider != null) {
    try {
      const module = rhinoModuleProvider()
      if (module != null && typeof module.CommonObject === 'function') return module
    } catch (_) { /* the runtime is not ready yet */ }
  }
  if (typeof Rhino3d !== 'undefined' && Rhino3d && typeof Rhino3d.fromBase64 === 'function') return Rhino3d
  return null
}

function deleteQuietly (object) {
  if (object != null && typeof object.delete === 'function') {
    try { object.delete() } catch (_) { /* already released */ }
  }
}

function isObject (value) {
  return value != null && typeof value === 'object'
}

function isGeometryPacket (value) {
  return isObject(value) && typeof value.__geo === 'string' && Object.prototype.hasOwnProperty.call(value, 'data')
}

function isLegacyTreeData (value) {
  return isObject(value) && Array.isArray(value.path) && Array.isArray(value.datas)
}

function isWireTreeData (value) {
  return isObject(value) && Object.keys(value).some(key => /^path\d+$/.test(key))
}

function treeValues (value) {
  if (isLegacyTreeData(value)) return value.datas.slice()
  if (!isWireTreeData(value)) return []
  return Object.keys(value)
    .filter(key => /^path\d+$/.test(key))
    .sort((left, right) => Number(left.slice(4)) - Number(right.slice(4)))
    .reduce((result, key) => {
      const tuple = Array.isArray(value[key]) ? value[key] : []
      const values = Array.isArray(tuple[1]) ? tuple[1] : []
      return result.concat(values)
    }, [])
}

function unwrapDualData (value) {
  if (isObject(value) && value._isDualData === true && value.display && value.display.treeData != null) {
    return value.display.treeData
  }
  return value
}

function unpackValue (value) {
  value = unwrapDualData(value)
  if (isGeometryPacket(value)) return value.data
  if (isLegacyTreeData(value) || isWireTreeData(value)) return treeValues(value).map(item => unpackValue(item))
  if (Array.isArray(value)) return value.map(item => unpackValue(item))
  return value
}

export default class RhinoGeometryConverter {
  static isGeometryPacket (value) {
    return isGeometryPacket(value)
  }

  static wrap (geoType, data, metadata = {}) {
    geoType = normalizeGeometryType(geoType)
    if (isGeometryPacket(data) && (geoType == null || normalizeGeometryType(data.__geo) === geoType)) {
      if (data.__geo === normalizeGeometryType(data.__geo) && Object.keys(metadata).length === 0) return data
      return { ...data, ...metadata, __geo: normalizeGeometryType(data.__geo) }
    }
    return { data, ...metadata, __geo: geoType || GEOMETRY_TYPES.OTHER }
  }

  static unpack (value) {
    return unpackValue(value)
  }

  static packMany (geoType, values, metadata = {}) {
    const items = Array.isArray(values) ? values : (values == null ? [] : [values])
    return items.map(value => this.wrap(geoType, value, metadata))
  }

  static unpackMany (value) {
    const unpacked = unpackValue(value)
    if (unpacked == null) return []
    return Array.isArray(unpacked) ? unpacked : [unpacked]
  }

  static packetData (value) {
    if (!isGeometryPacket(value)) return null
    return value.data
  }

  static needsArchiveWorker (payload, displayInfo = {}) {
    const type = normalizeGeometryType(payload?.__geo)
    if (!archiveTypes.has(type) || !isArchivePacket(archiveData(payload, type))) return false
    if (canBuildPreview(payload.preview, displayInfo.previewRole)) return false
    return !(Array.isArray(payload.renderParts) && payload.renderParts.some(part =>
      canBuildPreview(part?.preview, displayInfo.previewRole || (part?.role === 'edge' ? 'wire' : 'mesh'))))
  }

  static async buildAsync (payload, displayInfo = {}, signal) {
    throwIfPreviewAborted(signal)
    if (!this.needsArchiveWorker(payload, displayInfo)) return this.build(payload, displayInfo)
    const parts = await requestArchivePreview(archiveData(payload, normalizeGeometryType(payload.__geo)), signal)
    throwIfPreviewAborted(signal)
    const group = createGroup(payload, displayInfo)
    renderArchiveParts(group, parts, displayInfo.color ?? 0xcccccc)
    applyPickTransform(group, payload)
    return group.children.length ? group : null
  }

  static build (payload, displayInfo = {}) {
    if (payload == null) return null
    const geoType = normalizeGeometryType(payload.__geo)
    const data = payload.data
    if (geoType == null) return null

    const color = displayInfo.color != null ? displayInfo.color : 0xcccccc
    const edgesColor = displayInfo.edgesColor != null ? displayInfo.edgesColor : 0x888888

    const group = createGroup(payload, displayInfo)
    const builtParts = buildRenderParts(group, payload.renderParts, color, edgesColor, displayInfo.previewRole)
    const partsContainMesh = Array.isArray(payload.renderParts) && payload.renderParts.some(part => part?.preview?.type === 'mesh')
    const builtPreview = (!builtParts || (payload.preview?.type === 'mesh' && !partsContainMesh)) &&
      buildPreview(group, payload.preview, color, builtParts ? null : edgesColor, displayInfo.previewRole)
    if (builtParts || builtPreview) {
      if ((geoType === GEOMETRY_TYPES.CIRCLE || geoType === GEOMETRY_TYPES.ARC) && Array.isArray(data) && data.length >= 10) {
        group.children.forEach(child => { if (child.isLine) child.userData.curveSnaps = { arc: data } })
      }
      return group
    }
    if (data == null) return null

    switch (geoType) {
      case GEOMETRY_TYPES.MESH:
      case GEOMETRY_TYPES.BREP:
      case GEOMETRY_TYPES.PNURBS:
        buildMeshLike(group, data, color, edgesColor, geoType)
        break
      case GEOMETRY_TYPES.CURVE:
      case GEOMETRY_TYPES.LINE:
        buildCurveLike(group, data, color, geoType, edgesColor)
        break
      case GEOMETRY_TYPES.POLYLINE:
        if (!Array.isArray(data) || data.length < 2 || data.length > 4096 || !data.every(point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite))) return null
        buildPreview(group, { type: 'polyline', positions: data.flat() }, color, null, displayInfo.previewRole)
        break
      case GEOMETRY_TYPES.POINT:
        buildPoint(group, data, color)
        break
      case GEOMETRY_TYPES.VECTOR:
        buildVector(group, data, color)
        break
      case GEOMETRY_TYPES.PLANE:
        buildPlane(group, data, color)
        break
      case GEOMETRY_TYPES.BOX:
        buildBox(group, data, color)
        break
      case GEOMETRY_TYPES.CIRCLE:
        buildCircle(group, data, color, edgesColor)
        break
      case GEOMETRY_TYPES.ARC:
        buildArc(group, data, color, edgesColor)
        break
      case GEOMETRY_TYPES.RECTANGLE:
        buildRectangle(group, data, color, edgesColor)
        break
      case GEOMETRY_TYPES.TRANSFORM:
      case GEOMETRY_TYPES.MATRIX:
        buildAxes(group, data, color)
        break
      case GEOMETRY_TYPES.SURFACE:
        buildSurface(group, payload.trimmedFace || data, color, edgesColor)
        break
      case GEOMETRY_TYPES.MESHFACE:
        buildMeshFace(group, data, color, edgesColor)
        break
      case GEOMETRY_TYPES.OTHER:
        try { buildMeshLike(group, data, color, edgesColor, geoType) } catch (e) { console.warn('Generic geometry display failed:', e) }
        break
      default:
        console.warn('Unknown geometry type:', geoType)
        return null
    }

    applyPickTransform(group, payload)
    return group
  }

  static get supportedTypes () {
    return Object.values(GEOMETRY_TYPES)
  }
}

// Packet types whose synchronous builders can fall through to native decode.
const archiveTypes = new Set([
  GEOMETRY_TYPES.BREP, GEOMETRY_TYPES.SURFACE, GEOMETRY_TYPES.PNURBS, GEOMETRY_TYPES.MESH,
  GEOMETRY_TYPES.OTHER, GEOMETRY_TYPES.CURVE, GEOMETRY_TYPES.LINE, GEOMETRY_TYPES.CIRCLE,
  GEOMETRY_TYPES.ARC, GEOMETRY_TYPES.RECTANGLE, GEOMETRY_TYPES.MESHFACE
])

function archiveData (payload, type) {
  return type === GEOMETRY_TYPES.SURFACE ? payload.trimmedFace || payload.data : payload.data
}

function createGroup (payload, displayInfo) {
  const group = new THREE.Group()
  group.name = displayInfo.nodeId ? `node_${displayInfo.nodeId}_p${displayInfo.portIndex}` : 'geometry'
  group.userData.pandauiObjectId = group.name
  group.userData.isGraphGeometry = true
  if (displayInfo.annotationPreview || payload.modelAnnotation) group.userData.annotationPreview = true
  return group
}

function applyPickTransform (group, payload) {
  // Archived scene picks are in object space.
  if (Array.isArray(payload.pickTransform) && payload.pickTransform.length === 16 &&
      payload.pickTransform.every(Number.isFinite)) {
    group.matrixAutoUpdate = false
    group.matrix.fromArray(payload.pickTransform)
    group.matrix.decompose(group.position, group.quaternion, group.scale)
  }
}

// ========== 閺嬪嫬缂撻崙鑺ユ殶 ==========

function buildRenderParts (group, parts, color, edgesColor, previewRole) {
  if (!Array.isArray(parts) || parts.length === 0) return false
  let built = false
  parts.forEach(part => {
    if (part == null || part.preview == null) return
    const start = group.children.length
    const partColor = part.role === 'edge' ? edgesColor : color
    if (!buildPreview(group, part.preview, partColor, null, previewRole || (part.role === 'edge' ? 'wire' : 'mesh'))) return
    group.children.slice(start).forEach(object => { object.userData.selectionRole = part.role || 'surface' })
    built = true
  })
  return built
}

export function createPreviewMesh (geometry, color) {
  const shadingColor = new THREE.Color(color)
  const shadingMaterial = new THREE.MeshPhongMaterial({ color: shadingColor, emissive: shadingColor.clone().multiplyScalar(0.045), specular: new THREE.Color(0x8a949c), shininess: 42, toneMapped: false, side: THREE.DoubleSide })
  const renderMaterial = new THREE.MeshPhysicalMaterial({ color: shadingColor, metalness: 0.08, roughness: 0.48, clearcoat: 0.08, clearcoatRoughness: 0.28, reflectivity: 0.5, side: THREE.DoubleSide })
  const mesh = new THREE.Mesh(geometry, shadingMaterial)
  mesh.onBeforeRender = renderPreviewSurfaceDepth
  mesh.userData.displayMaterials = { shading: shadingMaterial, render: renderMaterial }
  return mesh
}

// NodeC geometry packets carry { data, archive3dm, opennurbs, version }. The
// binding decodes that whole record, not a bare base64 string.
function isArchivePacket (data) {
  return isObject(data) && typeof data.data === 'string' && data.data.length > 0
}

function decodeArchiveGeometry (module, data) {
  if (module == null || !isArchivePacket(data)) return null
  if (typeof module.CommonObject.decode === 'function') return module.CommonObject.decode(data)
  if (typeof Rhino3d !== 'undefined' && Rhino3d && typeof Rhino3d.fromBase64 === 'function') return Rhino3d.fromBase64(data.data)
  return null
}

function addSampledWires (group, preview, color, pnurbs = false) {
  if (preview?.brepRuns) {
    for (const { kind, positions, edgeEnds } of brepWireParts(preview)) {
      addSampledWires(group, { positions, origin: preview.origin, kind, edgeEnds }, color)
    }
    return true
  }
  const positions = preview && preview.positions
  const comb = curvatureCombLines(preview?.curvatureComb)
  if (comb) group.add(comb)
  if (positions == null || positions.length < 6) return false
  const buffer = new THREE.BufferGeometry()
  buffer.setAttribute('position', new THREE.BufferAttribute(positionArray(positions, previewOffset(preview)), 3))
  const wires = new THREE.LineSegments(buffer, GlslLineList.getBiasLinesMaterial(new THREE.Color(color)))
  wires.userData.surfaceWires = true
  if (preview.edgeEnds) wires.userData.snapEdgeEnds = preview.edgeEnds
  if (preview.kind) Object.assign(wires.userData, { edgeLines: true, brepWireKind: preview.kind })
  if (pnurbs && preview.edgeRanges) {
    wires.userData.pnurbsTopologyEdges = true
    wires.userData.pnurbsEdgeRanges = Array.from(preview.edgeRanges)
  }
  group.add(wires)
  return true
}

function renderArchiveParts (group, parts, color) {
  let built = false
  for (const part of parts) {
    if (part.type === 'surfaceWires') {
      addSampledWires(group, part.wires, color, part.pnurbs)
    } else if (part.type === 'curvatureComb') {
      const comb = curvatureCombLines(part.comb)
      if (comb) group.add(comb)
    } else if (buildPreview(group, part, color, null)) {
      built = true
    }
  }
  return built
}

export function sampleArchivedPreviewCurve (archive, snapInfo) {
  const module = rhinoModule()
  if (!module?.nodecCurvePreview) return null
  let curve
  try {
    curve = decodeArchiveGeometry(module, archive)
    if (!(curve instanceof module.Curve)) return null
    if (snapInfo && curve.degree > 1) snapInfo.arc = curveSnapArc(curve)
    return sampleCurve(module, curve)
  } catch (_) {
    return null
  } finally { deleteQuietly(curve) }
}

function buildArchiveGeometry (group, data, color) {
  const module = rhinoModule()
  if (module == null) return false
  let geometry = null
  try {
    geometry = decodeArchiveGeometry(module, data)
    return renderArchiveParts(group, archivePreviewParts(module, geometry), color)
  } catch (error) {
    console.warn('[RhinoConverter] native geometry conversion failed:', error)
    return false
  } finally {
    deleteQuietly(geometry)
  }
}

// Mesher results can be stored relative to a local origin to keep precision.
// Importing applies that origin as the mesh position; previews must do the same
// or they render at the world origin while their wires stay in place.
function previewOffset (preview) {
  const origin = preview && preview.origin
  if (!Array.isArray(origin) && !ArrayBuffer.isView(origin)) return null
  if (origin.length < 3) return null
  const values = [Number(origin[0]), Number(origin[1]), Number(origin[2])]
  if (!values.every(Number.isFinite)) return null
  if (values[0] === 0 && values[1] === 0 && values[2] === 0) return null
  return values
}

function positionArray (positions, offset) {
  const values = new Float32Array(positions)
  if (offset == null) return values
  for (let i = 0; i + 2 < values.length; i += 3) {
    values[i] += offset[0]
    values[i + 1] += offset[1]
    values[i + 2] += offset[2]
  }
  return values
}

function canBuildPreview (preview, previewRole) {
  const positions = preview?.positions
  if (!Array.isArray(positions) && !ArrayBuffer.isView(positions)) return false
  if (preview.type === 'mesh') return positions.length >= 9
  if (previewRole === 'mesh' || positions.length < 3) return false
  if (preview.type === 'textDots') return Array.isArray(preview.texts) && preview.texts.length === positions.length / 3
  return preview.type === 'polyline' || preview.type === 'lineSegments' || preview.type === 'points'
}

function buildPreview (group, preview, color, edgesColor, previewRole) {
  if (!canBuildPreview(preview, previewRole)) return false
  const positions = preview.positions
  const offset = previewOffset(preview)
  if (preview.type === 'textDots') {
    for (let i = 0; i < preview.texts.length; i++) {
      const element = preview.dotHeight ? textDotElement({ text: preview.texts[i], color: '#' + new THREE.Color(color).getHexString(), fontFamily: 'Arial', fontSize: preview.dotHeight + 'px' }) : document.createElement('div')
      element.className = 'pandaui-component-preview-dot'
      element.textContent = String(preview.texts[i])
      if (!preview.dotHeight) Object.assign(element.style, { color: '#fff', background: '#' + new THREE.Color(color).getHexString(), borderRadius: '5px', padding: '2px 5px', fontFamily: 'sans-serif', fontSize: '12px', pointerEvents: 'none' })
      const dot = new CSS2DObject(element)
      dot.userData.componentPreviewDot = true
      dot.userData.componentPreviewBaseColor = element.style.background
      dot.onBeforeRender = () => {
        let visible = true
        for (let parent = dot.parent; parent; parent = parent.parent) if (!parent.visible || parent.userData.previewVisibility?.wireVisible === false) visible = false
        dot.visible = visible
      }
      dot.position.set(positions[i * 3] + (offset?.[0] || 0), positions[i * 3 + 1] + (offset?.[1] || 0), positions[i * 3 + 2] + (offset?.[2] || 0))
      group.add(dot)
    }
    return true
  }
  if (preview.type === 'mesh') {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positionArray(positions, offset), 3))
    if ((Array.isArray(preview.indices) || ArrayBuffer.isView(preview.indices)) && preview.indices.length > 0) {
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(preview.indices), 1))
    }
    if ((Array.isArray(preview.normals) || ArrayBuffer.isView(preview.normals)) && preview.normals.length === positions.length) {
      geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(preview.normals), 3))
    } else geometry.computeVertexNormals()
    if (previewRole === 'wire') {
      group.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color, toneMapped: false })))
      return true
    }
    const mesh = group.userData.annotationPreview
      ? new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false }))
      : createPreviewMesh(geometry, color)
    if (group.userData.annotationPreview) mesh.userData.cadText = true
    if (preview.faceRanges) mesh.userData.faceRanges = preview.faceRanges.map(r => ({ faceIndex: r.faceIndex, indexStart: r.firstIndex ?? r.indexStart, indexCount: r.indexCount }))
    group.add(mesh)
    if (previewRole == null && edgesColor != null) group.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: edgesColor })))
    return true
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positionArray(positions, offset), 3))
  if (preview.type === 'points') group.add(new THREE.Points(geometry, createPointMaterial({ color })))
  else if (preview.type === 'lineSegments') {
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, toneMapped: false }))
    if (preview.curveSnaps) lines.userData.curveSnaps = preview.curveSnaps
    group.add(lines)
  }
  else {
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color }))
    if (preview.curveSnaps) line.userData.curveSnaps = preview.curveSnaps
    group.add(line)
  }
  return true
}

function buildMeshLike (group, base64, color, edgesColor, geoType) {
  if (buildArchiveGeometry(group, base64, color)) return

  // Placeholder
  const placeholder = createPlaceholderMesh(geoType, color)
  group.add(placeholder)

  const box = new THREE.Box3().setFromObject(placeholder)
  const size = new THREE.Vector3().subVectors(box.max, box.min)
  if (size.x > 0.001 && size.y > 0.001 && size.z > 0.001) {
    const edgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z))
    const edges = new THREE.LineSegments(edgesGeo, new THREE.LineBasicMaterial({ color: edgesColor }))
    edges.position.copy(box.getCenter(new THREE.Vector3()))
    group.add(edges)
  }
}

function buildCurveLike (group, base64, color, geoType, edgesColor) {
  if (buildArchiveGeometry(group, base64, color)) return

  // A flat numeric array is a already-resolved polyline: panda.line carries six
  // numbers and panda.curve may carry any number of xyz triples.
  if ((Array.isArray(base64) || ArrayBuffer.isView(base64)) && base64.length >= 6 && base64.length % 3 === 0) {
    const numbers = Array.from(base64, Number)
    if (numbers.every(Number.isFinite)) {
      const points = []
      for (let i = 0; i + 2 < numbers.length; i += 3) points.push(new THREE.Vector3(numbers[i], numbers[i + 1], numbers[i + 2]))
      group.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ color, toneMapped: false })
      ))
      return
    }
  }

  if (geoType === GEOMETRY_TYPES.LINE) {
    group.add(new THREE.Line(

      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0)]),
      new THREE.LineBasicMaterial({ color })
    ))
  } else {
    const pts = []
    for (let i = 0; i <= 64; i++) {
      const t = (i / 64) * Math.PI * 2
      pts.push(new THREE.Vector3(Math.cos(t), Math.sin(t), 0))
    }
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })))
  }
}

function buildPoint (group, data, color) {
  const arr = Array.isArray(data) ? data : [0, 0, 0]
  const px = Number(arr[0]) || 0
  const py = Number(arr[1]) || 0
  const pz = Number(arr[2]) || 0
  console.log('[RhinoConverter] buildPoint at', px, py, pz, 'color=' + color.toString(16))
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([px, py, pz], 3))
  // Use sizeAttenuation: false so the point is always visible regardless of distance
  const material = createPointMaterial({ color })
  const points = new THREE.Points(geometry, material)
  points.renderOrder = 100
  group.add(points)
  console.log('[RhinoConverter] buildPoint added to group, group children:', group.children.length)
}

function buildVector (group, data, color) {
  const arr = Array.isArray(data) ? data : [0, 0, 0]
  const direction = new THREE.Vector3(arr[0] || 0, arr[1] || 0, arr[2] || 0)
  const length = direction.length()
  if (length > 0.001) {
    const arrow = new THREE.ArrowHelper(direction.normalize(), new THREE.Vector3(0, 0, 0), length, color, length * 0.2, length * 0.1)
    group.add(arrow)
  } else {
    buildPoint(group, [0, 0, 0], color)
  }
}

function buildPlane (group, data, color) {
  const arr = (Array.isArray(data) || ArrayBuffer.isView(data)) && data.length >= 9 ? data : [0, 0, 0, 1, 0, 0, 0, 1, 0]
  const origin = new THREE.Vector3(arr[0], arr[1], arr[2])
  const xAxis = new THREE.Vector3(arr[3], arr[4], arr[5])
  const yAxis = new THREE.Vector3(arr[6], arr[7], arr[8])
  const zAxis = arr.length >= 12 ? new THREE.Vector3(arr[9], arr[10], arr[11]) : new THREE.Vector3().crossVectors(xAxis, yAxis).normalize()

  const planeGeo = new THREE.PlaneBufferGeometry(10, 10)
  const planeMat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.3 })
  const plane = new THREE.Mesh(planeGeo, planeMat)
  const matrix = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis).setPosition(origin)
  plane.applyMatrix4(matrix)
  group.add(plane)
  const axes = new THREE.AxesHelper(3)
  axes.applyMatrix4(matrix)
  group.add(axes)
}

function buildBox (group, data, color) {
  const arr = Array.isArray(data) && data.length >= 6 ? data : [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5]
  const min = new THREE.Vector3(arr[0], arr[1], arr[2])
  const max = new THREE.Vector3(arr[3], arr[4], arr[5])
  const center = min.clone().add(max).multiplyScalar(0.5)
  const size = max.clone().sub(min)
  const geometry = new THREE.BoxBufferGeometry(Math.max(0.01, size.x), Math.max(0.01, size.y), Math.max(0.01, size.z))
  const material = new THREE.MeshBasicMaterial({ color, wireframe: true })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.copy(center)
  group.add(mesh)
}

function buildCircle (group, data, color, edgesColor) {
  if (buildArchiveGeometry(group, data, color)) return
  if ((Array.isArray(data) || ArrayBuffer.isView(data)) && data.length >= 10) {
    const origin = new THREE.Vector3(Number(data[0]), Number(data[1]), Number(data[2]))
    const xAxis = new THREE.Vector3(Number(data[3]), Number(data[4]), Number(data[5]))
    const yAxis = new THREE.Vector3(Number(data[6]), Number(data[7]), Number(data[8]))
    const radius = Math.abs(Number(data[9]))
    if ([origin.x, origin.y, origin.z, xAxis.x, xAxis.y, xAxis.z, yAxis.x, yAxis.y, yAxis.z, radius].every(Number.isFinite) && radius > 0) {
      const pts = []
      for (let i = 0; i <= 96; i++) {
        const angle = (i / 96) * Math.PI * 2
        pts.push(origin.clone().addScaledVector(xAxis, Math.cos(angle) * radius).addScaledVector(yAxis, Math.sin(angle) * radius))
      }
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color }))
      line.userData.curveSnaps = { arc: data }
      group.add(line)
      return
    }
  }
  const pts = []
  for (let i = 0; i <= 96; i++) {
    const t = (i / 96) * Math.PI * 2
    pts.push(new THREE.Vector3(Math.cos(t), Math.sin(t), 0))
  }
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })))
}

function buildArc (group, data, color, edgesColor) {
  if (buildArchiveGeometry(group, data, color)) return
  if ((Array.isArray(data) || ArrayBuffer.isView(data)) && data.length >= 12) {
    const origin = new THREE.Vector3(Number(data[0]), Number(data[1]), Number(data[2]))
    const xAxis = new THREE.Vector3(Number(data[3]), Number(data[4]), Number(data[5]))
    const yAxis = new THREE.Vector3(Number(data[6]), Number(data[7]), Number(data[8]))
    const radius = Math.abs(Number(data[9]))
    const startAngle = Number(data[10])
    const endAngle = Number(data[11])
    if ([origin.x, origin.y, origin.z, xAxis.x, xAxis.y, xAxis.z, yAxis.x, yAxis.y, yAxis.z, radius, startAngle, endAngle].every(Number.isFinite) && radius > 0) {
      const span = endAngle - startAngle
      const segmentCount = Math.max(8, Math.ceil(Math.abs(span) / (Math.PI * 2) * 96))
      const pts = []
      for (let i = 0; i <= segmentCount; i++) {
        const angle = startAngle + (i / segmentCount) * span
        pts.push(origin.clone().addScaledVector(xAxis, Math.cos(angle) * radius).addScaledVector(yAxis, Math.sin(angle) * radius))
      }
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color }))
      line.userData.curveSnaps = { arc: data }
      group.add(line)
      return
    }
  }
  const pts = []
  for (let i = 0; i <= 48; i++) {
    const t = Math.PI + (i / 48) * Math.PI
    pts.push(new THREE.Vector3(Math.cos(t), Math.sin(t), 0))
  }
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })))
}

function buildRectangle (group, data, color, edgesColor) {
  if (buildArchiveGeometry(group, data, color)) return
  if (!Array.isArray(data) || data.length !== 13 || !data.every(Number.isFinite)) return
  const origin = new THREE.Vector3(...data.slice(0, 3))
  const x = new THREE.Vector3(...data.slice(3, 6)), y = new THREE.Vector3(...data.slice(6, 9))
  const [u0, u1, v0, v1] = data.slice(9)
  const pts = [[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]].map(([u, v]) => origin.clone().addScaledVector(x, u).addScaledVector(y, v))
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })))
}

function buildAxes (group, data, color) {
  const length = typeof data === 'object' && data !== null ? 3 : 1
  group.add(new THREE.AxesHelper(length))
}

function buildSurface (group, data, color, edgesColor) {
  if (buildArchiveGeometry(group, data, color)) return
  const geo = new THREE.PlaneBufferGeometry(4, 4)
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.5 })
  const placeholder = new THREE.Mesh(geo, mat)
  // A placeholder is replaced by tryAsyncGeometryConversion once NodeC is ready.
  placeholder.userData.isPlaceholder = true
  group.add(placeholder)
}

function buildMeshFace (group, base64, color, edgesColor) {
  // MeshFace is a single face of a mesh 閳?display as a small mesh with edges
  if (buildArchiveGeometry(group, base64, color)) return
  // Placeholder: a small triangle
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0.5, 0
  ], 3))
  const mat = new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide })
  group.add(new THREE.Mesh(geo, mat))
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ color: edgesColor || 0x888888 })
  )
  group.add(edges)
}

function createPlaceholderMesh (geoType, color) {
  let geo
  if (geoType === GEOMETRY_TYPES.BREP) geo = new THREE.BoxBufferGeometry(1, 1, 1)
  else if (geoType === GEOMETRY_TYPES.SUBD) geo = new THREE.IcosahedronBufferGeometry(0.5)
  else geo = new THREE.BoxBufferGeometry(1, 1, 1)
  const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.1, roughness: 0.8 })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.userData.isPlaceholder = true
  return mesh
}
