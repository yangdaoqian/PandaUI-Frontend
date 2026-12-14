import * as THREE from 'three'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { PLYExporter } from 'three/examples/jsm/exporters/PLYExporter.js'
import { DRACOExporter } from 'three/examples/jsm/exporters/DRACOExporter.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { ColladaExporter } from 'three/examples/jsm/exporters/ColladaExporter.js'
import releaseTable from './import/releaseTable'

// The import catalogue contains formats that are deliberately read through
// native libraries. A browser-side writer is advertised only when this module
// can produce a valid file without a server or a proprietary desktop plug-in.
export const SCENE_EXPORT_TYPES = [
  { id: '3dm', label: 'Rhino 3DM (.3dm)', extension: '3dm', mime: 'application/octet-stream', materials: true },
  { id: '3mf', label: '3D Manufacturing (.3mf)', extension: '3mf', mime: 'application/vnd.ms-package.3mf', materials: true },
  { id: 'step', label: 'STEP faceted mesh (.step)', extension: 'step', mime: 'application/step', materials: false },
  { id: 'iges', label: 'IGES mesh curves (.iges)', extension: 'iges', mime: 'application/iges', materials: false },
  { id: '3dxml', label: '3DXML original source (.3dxml / .3dxmlw)', extension: '3dxml', sourceExtensions: ['3dxml', '3dxmlw'], mime: 'application/octet-stream', sourceOnly: true },
  { id: 'brep', label: 'OpenCascade BREP original source (.brep)', extension: 'brep', mime: 'application/octet-stream', sourceOnly: true },
  { id: 'dwg', label: 'AutoCAD DWG original source (.dwg)', extension: 'dwg', mime: 'application/acad', sourceOnly: true },
  { id: 'skp', label: 'SketchUp original source (.skp)', extension: 'skp', mime: 'application/octet-stream', sourceOnly: true },
  { id: 'fbx', label: 'FBX ASCII mesh (.fbx)', extension: 'fbx', mime: 'application/octet-stream', materials: true },
  { id: '3ds', label: '3D Studio mesh (.3ds)', extension: '3ds', mime: 'application/octet-stream', materials: true },
  { id: 'drc', label: 'Draco compressed mesh (.drc)', extension: 'drc', mime: 'application/octet-stream', materials: false },
  { id: 'glb', label: 'glTF binary (.glb)', extension: 'glb', mime: 'model/gltf-binary', materials: true },
  { id: 'gltf', label: 'glTF JSON (.gltf)', extension: 'gltf', mime: 'model/gltf+json', materials: true },
  { id: 'obj', label: 'Wavefront OBJ (.obj)', extension: 'obj', mime: 'text/plain', materials: false },
  { id: 'dae', label: 'COLLADA (.dae)', extension: 'dae', mime: 'model/vnd.collada+xml', materials: true },
  { id: 'stl', label: 'STL binary (.stl)', extension: 'stl', mime: 'model/stl', materials: false },
  { id: 'ply', label: 'PLY binary (.ply)', extension: 'ply', mime: 'application/octet-stream', materials: false },
  { id: 'amf', label: 'AMF ASCII (.amf)', extension: 'amf', mime: 'application/xml', materials: false },
  { id: 'vtk', label: 'VTK legacy ASCII (.vtk)', extension: 'vtk', mime: 'text/plain', materials: false },
  { id: 'vtp', label: 'VTP XML (.vtp)', extension: 'vtp', mime: 'application/xml', materials: false },
  { id: 'dxf', label: 'DXF ASCII (.dxf)', extension: 'dxf', mime: 'application/dxf', materials: false },
  { id: 'pcd', label: 'Point Cloud (.pcd)', extension: 'pcd', mime: 'text/plain', materials: false },
  { id: 'xyz', label: 'XYZ points (.xyz)', extension: 'xyz', mime: 'text/plain', materials: false },
  { id: 'off', label: 'Object File Format (.off)', extension: 'off', mime: 'text/plain', materials: false },
  { id: 'wrl', label: 'VRML 2 (.wrl)', extension: 'wrl', mime: 'model/vrml', materials: false }
]

const helperFlags = new Set([
  'selectionHighlight', 'meshGeometryEdges', 'meshFaceEdges', 'surfaceWires',
  'nodePreview', 'renderBatch', 'renderShadowGround', 'clippingHelper',
  'parameterPickPreview', 'kukaPreview', 'pandauiGumball', 'groupEditBounds',
  'controlPointHandle'
])

function isHelper (object) {
  if (!object || object.isLight || object.isCamera || object.isScene) return true
  const data = object.userData || {}
  return Array.from(helperFlags).some(flag => data[flag] === true)
}

function finitePositionAttribute (geometry) {
  const position = geometry?.getAttribute?.('position')
  if (!position || !position.count || !position.array) return null
  return position
}

function materialForExport (material) {
  if (Array.isArray(material)) return material.map(materialForExport)
  if (!material) return new THREE.MeshStandardMaterial({ color: 0xb8c1c8, roughness: 0.55, metalness: 0 })
  if (material.isLineBasicMaterial || material.isLineDashedMaterial) return material.clone()
  if (material.isPointsMaterial) return material.clone()
  const color = material.color?.clone() || new THREE.Color(0xb8c1c8)
  const texture = sourceTexture(material.map)
  const normalMap = sourceTexture(material.normalMap)
  const roughnessMap = sourceTexture(material.roughnessMap)
  const metalnessMap = sourceTexture(material.metalnessMap)
  const emissiveMap = sourceTexture(material.emissiveMap)
  const alphaMap = sourceTexture(material.alphaMap)
  const result = new THREE.MeshStandardMaterial({
    color,
    roughness: Number.isFinite(material.roughness) ? material.roughness : 0.55,
    metalness: Number.isFinite(material.metalness) ? material.metalness : 0,
    opacity: Number.isFinite(material.opacity) ? material.opacity : 1,
    transparent: material.transparent === true || material.opacity < 1,
    side: material.side ?? THREE.DoubleSide,
    map: texture,
    normalMap,
    roughnessMap,
    metalnessMap,
    emissiveMap,
    alphaMap
  })
  if (material.emissive && result.emissive) result.emissive.copy(material.emissive)
  result.name = material.name || ''
  return result
}

function sourceTexture (texture) {
  if (!texture?.image) return null
  const image = texture.image
  if (typeof image.getContext === 'function' || typeof image.getAttribute === 'function' || typeof image.src === 'string') return texture
  if (!(image.data instanceof Uint8Array) || !image.width || !image.height || typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  if (!context) return null
  const rgba = image.data.length === image.width * image.height * 4 ? image.data : null
  if (!rgba) return null
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), image.width, image.height), 0, 0)
  const copy = texture.clone()
  copy.image = canvas
  copy.needsUpdate = true
  return copy
}

function sourceMaterial (object) {
  const display = object.userData?.displayMaterials
  return display?.render || display?.shading || object.material
}

function annotationEntitiesFromRoots (roots) {
  const entities = []
  const visited = new Set()
  roots.forEach(root => root?.traverse?.(object => {
    const data = object.userData || {}
    const annotation = data.modelAnnotation || data.annotationProperties
    const dot = data.annotationDot
    if (visited.has(object)) return
    if (dot) {
      visited.add(object)
      object.updateWorldMatrix?.(true, true)
      entities.push({ type: 'TEXT', object, text: dot.text, point: object.getWorldPosition(new THREE.Vector3()), height: Number.parseFloat(dot.fontSize) || 1 })
      return
    }
    if (!annotation) return
    visited.add(object)
    object.updateWorldMatrix?.(true, true)
    const points = Array.isArray(annotation.points)
      ? annotation.points.filter(point => Array.isArray(point) && point.length >= 3).map(point => new THREE.Vector3().fromArray(point).applyMatrix4(object.matrixWorld))
      : []
    const point = points[0] || new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3())
    const text = annotation.text || annotation.label
    if (String(text || '').trim()) entities.push({ type: 'TEXT', object, text, point, height: Number(annotation.height) || 1 })
    for (let index = 1; index < points.length; index++) entities.push({ type: 'LINE', object, start: points[index - 1], end: points[index] })
  }))
  return entities
}

function flatExportScene (roots, allowAnnotations = false) {
  const scene = new THREE.Scene()
  const exported = []
  const seen = new Set()
  const add = source => {
    if (!source || seen.has(source) || isHelper(source)) return
    if (source.updateWorldMatrix) source.updateWorldMatrix(true, true)
    if (source.isMesh || source.isLine || source.isPoints) {
      if (!finitePositionAttribute(source.geometry)) return
      const copy = source.clone(false)
      copy.name = source.userData?.originalName || source.name || source.type
      copy.geometry = source.geometry
      copy.material = materialForExport(sourceMaterial(source))
      copy.matrixAutoUpdate = false
      copy.matrix.copy(source.matrixWorld)
      copy.matrixWorld.copy(source.matrixWorld)
      copy.matrixWorldNeedsUpdate = false
      copy.visible = true
      scene.add(copy)
      exported.push(copy)
      return
    }
    source.children?.forEach(add)
  }
  roots.forEach(add)
  const annotations = annotationEntitiesFromRoots(roots)
  if (!exported.length && (!allowAnnotations || !annotations.length)) throw new Error('No exportable geometry is present in the selected scope.')
  scene.updateMatrixWorld(true)
  return { scene, objects: exported, annotations }
}

function eachTriangle (scene, callback) {
  const position = new THREE.Vector3()
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  scene.traverse(object => {
    if (!object.isMesh) return
    const geometry = object.geometry
    const attribute = finitePositionAttribute(geometry)
    if (!attribute) return
    const index = geometry.getIndex()
    const start = geometry.drawRange?.start || 0
    const end = Math.min(index?.count || attribute.count, start + (geometry.drawRange?.count ?? Infinity))
    for (let i = start; i + 2 < end; i += 3) {
      const ia = index ? index.getX(i) : i
      const ib = index ? index.getX(i + 1) : i + 1
      const ic = index ? index.getX(i + 2) : i + 2
      position.fromBufferAttribute(attribute, ia); a.copy(position).applyMatrix4(object.matrixWorld)
      position.fromBufferAttribute(attribute, ib); b.copy(position).applyMatrix4(object.matrixWorld)
      position.fromBufferAttribute(attribute, ic); c.copy(position).applyMatrix4(object.matrixWorld)
      callback(a, b, c, object)
    }
  })
}

function eachPoint (scene, callback) {
  const point = new THREE.Vector3()
  scene.traverse(object => {
    if (!object.isPoints) return
    const position = finitePositionAttribute(object.geometry)
    if (!position) return
    for (let i = 0; i < position.count; i++) callback(point.fromBufferAttribute(position, i).clone().applyMatrix4(object.matrixWorld), object)
  })
}

function eachLineSegment (scene, callback) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), point = new THREE.Vector3()
  scene.traverse(object => {
    if (!object.isLine) return
    const position = finitePositionAttribute(object.geometry)
    if (!position) return
    const index = object.geometry.getIndex()
    const values = index ? Array.from(index.array) : Array.from({ length: position.count }, (_, i) => i)
    const step = object.isLineSegments ? 2 : 1
    const last = values.length
    for (let i = 0; i + 1 < last; i += step) {
      point.fromBufferAttribute(position, values[i]); a.copy(point).applyMatrix4(object.matrixWorld)
      point.fromBufferAttribute(position, values[i + 1]); b.copy(point).applyMatrix4(object.matrixWorld)
      callback(a, b, object)
    }
  })
}

function textBlob (text, mime) { return new Blob([text], { type: mime }) }

function collectMeshData (scene) {
  const triangles = []
  const points = []
  const lines = []
  eachTriangle(scene, (a, b, c) => triangles.push([a.clone(), b.clone(), c.clone()]))
  eachPoint(scene, point => points.push(point.clone()))
  eachLineSegment(scene, (a, b) => lines.push([a.clone(), b.clone()]))
  if (!triangles.length && !points.length && !lines.length) throw new Error('No exportable vertices are present in the selected scope.')
  return { triangles, points, lines }
}

let dracoEncoderPromise = null

function loadDracoEncoder () {
  if (typeof window !== 'undefined' && typeof window.DracoEncoderModule === 'function') return Promise.resolve(window.DracoEncoderModule)
  if (typeof document === 'undefined') return Promise.reject(new Error('Draco export requires a browser runtime.'))
  if (!dracoEncoderPromise) {
    dracoEncoderPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = new URL('shared/draco/draco_encoder.js', document.baseURI).href
      script.async = true
      script.onload = () => {
        const factory = window.DracoEncoderModule
        if (typeof factory === 'function') resolve(factory)
        else reject(new Error('Draco encoder runtime did not expose DracoEncoderModule.'))
      }
      script.onerror = () => reject(new Error('Unable to load the Draco encoder runtime.'))
      document.head.appendChild(script)
    }).catch(error => {
      dracoEncoderPromise = null
      throw error
    })
  }
  return dracoEncoderPromise
}

async function dracoExport (scene) {
  const { triangles } = collectMeshData(scene)
  if (!triangles.length) throw new Error('Draco export requires triangle mesh geometry.')
  const positions = new Float32Array(triangles.length * 9)
  triangles.forEach(([a, b, c], index) => {
    const offset = index * 9
    positions.set([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z], offset)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  try {
    const factory = await loadDracoEncoder()
    window.DracoEncoderModule = factory
    const encoded = new DRACOExporter().parse(geometry, {
      decodeSpeed: 5,
      encodeSpeed: 5,
      encoderMethod: DRACOExporter.MESH_EDGEBREAKER_ENCODING,
      quantization: [16, 8, 8, 8, 8],
      exportUvs: false,
      exportNormals: true,
      exportColor: false
    })
    return encoded
  } finally {
    geometry.dispose()
  }
}

function zipStore (entries) {
  const encoder = new TextEncoder()
  const crcTable = zipStore.crcTable || (zipStore.crcTable = (() => {
    const table = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
      let value = i
      for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      table[i] = value >>> 0
    }
    return table
  })())
  const crc32 = bytes => {
    let value = 0xffffffff
    for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8)
    return (value ^ 0xffffffff) >>> 0
  }
  const parts = []
  const central = []
  let offset = 0
  const write16 = (view, at, value) => view.setUint16(at, value, true)
  const write32 = (view, at, value) => view.setUint32(at, value >>> 0, true)
  entries.forEach(entry => {
    const name = encoder.encode(entry.name)
    const data = entry.data instanceof Uint8Array ? entry.data : encoder.encode(entry.data)
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length + data.length)
    const header = new DataView(local.buffer)
    write32(header, 0, 0x04034b50); write16(header, 4, 20); write16(header, 6, 0)
    write16(header, 8, 0); write16(header, 10, 0); write16(header, 12, 0)
    write32(header, 14, crc); write32(header, 18, data.length); write32(header, 22, data.length)
    write16(header, 26, name.length); write16(header, 28, 0)
    local.set(name, 30); local.set(data, 30 + name.length)
    parts.push(local)
    const record = new Uint8Array(46 + name.length)
    const centralHeader = new DataView(record.buffer)
    write32(centralHeader, 0, 0x02014b50); write16(centralHeader, 4, 20); write16(centralHeader, 6, 20)
    write16(centralHeader, 8, 0); write16(centralHeader, 10, 0); write16(centralHeader, 12, 0); write16(centralHeader, 14, 0)
    write32(centralHeader, 16, crc); write32(centralHeader, 20, data.length); write32(centralHeader, 24, data.length)
    write16(centralHeader, 28, name.length); write16(centralHeader, 30, 0); write16(centralHeader, 32, 0)
    write16(centralHeader, 34, 0); write16(centralHeader, 36, 0); write32(centralHeader, 38, 0); write32(centralHeader, 42, offset)
    record.set(name, 46); central.push(record); offset += local.length
  })
  const centralOffset = offset
  const centralBytes = central.reduce((sum, item) => sum + item.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  write32(endView, 0, 0x06054b50); write16(endView, 4, 0); write16(endView, 6, 0)
  write16(endView, 8, entries.length); write16(endView, 10, entries.length)
  write32(endView, 12, centralBytes); write32(endView, 16, centralOffset); write16(endView, 20, 0)
  return new Blob([...parts, ...central, end], { type: 'application/zip' })
}

function threeMfExport (scene) {
  const xml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[character]))
  const objects = scene.children.filter(object => object.isMesh && finitePositionAttribute(object.geometry)).map((object, index) => {
    const triangles = []
    const source = new THREE.Scene()
    const copy = object.clone()
    copy.matrixWorld.copy(object.matrixWorld)
    source.add(copy)
    eachTriangle(source, (a, b, c) => triangles.push([a, b, c]))
    const vertices = triangles.flat()
    const vertexXml = vertices.map(point => `<vertex x="${stepNumber(point.x)}" y="${stepNumber(point.y)}" z="${stepNumber(point.z)}"/>`).join('')
    const triangleXml = triangles.map((_, triangleIndex) => `<triangle v1="${triangleIndex * 3}" v2="${triangleIndex * 3 + 1}" v3="${triangleIndex * 3 + 2}"/>`).join('')
    const material = Array.isArray(object.material) ? object.material[0] : object.material
    const color = material?.color
    const colorValue = color ? `#${color.getHexString()}${Math.round((Number.isFinite(material.opacity) ? material.opacity : 1) * 255).toString(16).padStart(2, '0')}` : '#b8c1c8ff'
    return {
      id: index + 1,
      name: xml(object.name || `Object ${index + 1}`),
      materialName: xml(material?.name || `Material ${index + 1}`),
      colorValue,
      body: `<object id="${index + 1}" type="model" name="${xml(object.name || `Object ${index + 1}`)}" pid="1" pindex="${index}"><mesh><vertices>${vertexXml}</vertices><triangles>${triangleXml}</triangles></mesh></object>`
    }
  }).filter(object => object.body.includes('<triangle'))
  if (!objects.length) throw new Error('3MF export requires triangle mesh geometry.')
  const baseMaterials = objects.map(object => `<base name="${object.materialName}" displaycolor="${object.colorValue}"/>`).join('')
  const resources = objects.map(object => object.body).join('')
  const build = objects.map(object => `<item objectid="${object.id}"/>`).join('')
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><basematerials id="1">${baseMaterials}</basematerials>${resources}</resources><build>${build}</build></model>`
  const relationships = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`
  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: relationships },
    { name: '3D/3dmodel.model', data: model }
  ])
}

function stepNumber (value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '0.'
  return number.toPrecision(17).replace(/e([+-]?)0+(\d+)/i, 'e$1$2')
}

function stepExport (scene) {
  const { triangles } = collectMeshData(scene)
  const entities = []
  const edgeCounts = new Map()
  const pointKey = point => [point.x, point.y, point.z].map(value => Number(value).toPrecision(15)).join('|')
  const addEdge = (a, b) => {
    const first = pointKey(a), second = pointKey(b)
    const key = first < second ? `${first}|${second}` : `${second}|${first}`
    edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1)
  }
  triangles.forEach(([a, b, c]) => { addEdge(a, b); addEdge(b, c); addEdge(c, a) })
  let nextId = 100
  const entity = (type, body) => {
    const id = nextId++
    entities.push(`#${id}=${type}(${body});`)
    return id
  }
  const faceIds = []
  triangles.forEach(([a, b, c]) => {
    const pointA = entity('CARTESIAN_POINT', `'',(${stepNumber(a.x)},${stepNumber(a.y)},${stepNumber(a.z)})`)
    const pointB = entity('CARTESIAN_POINT', `'',(${stepNumber(b.x)},${stepNumber(b.y)},${stepNumber(b.z)})`)
    const pointC = entity('CARTESIAN_POINT', `'',(${stepNumber(c.x)},${stepNumber(c.y)},${stepNumber(c.z)})`)
    const loop = entity('POLY_LOOP', `'',(#${pointA},#${pointB},#${pointC})`)
    const bound = entity('FACE_OUTER_BOUND', `'',#${loop},.T.`)
    const origin = entity('CARTESIAN_POINT', `'',(${stepNumber(a.x)},${stepNumber(a.y)},${stepNumber(a.z)})`)
    const ab = new THREE.Vector3().subVectors(b, a)
    const ac = new THREE.Vector3().subVectors(c, a)
    const normal = ab.cross(ac)
    if (normal.lengthSq() < 1e-24) normal.set(0, 0, 1)
    else normal.normalize()
    const reference = Math.abs(normal.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)
    const xAxis = new THREE.Vector3().crossVectors(reference, normal).normalize()
    const normalDirection = entity('DIRECTION', `'',(${stepNumber(normal.x)},${stepNumber(normal.y)},${stepNumber(normal.z)})`)
    const xDirection = entity('DIRECTION', `'',(${stepNumber(xAxis.x)},${stepNumber(xAxis.y)},${stepNumber(xAxis.z)})`)
    const placement = entity('AXIS2_PLACEMENT_3D', `'',#${origin},#${normalDirection},#${xDirection}`)
    const plane = entity('PLANE', `'',#${placement}`)
    faceIds.push(entity('ADVANCED_FACE', `'',(#${bound}),#${plane},.T.`))
  })
  const closed = [...edgeCounts.values()].every(count => count === 2)
  const shell = entity(closed ? 'CLOSED_SHELL' : 'OPEN_SHELL', `'',(${faceIds.map(id => `#${id}`).join(',')})`)
  const brep = closed
    ? entity('FACETED_BREP', `'PandaUI mesh',#${shell}`)
    : entity('SHELL_BASED_SURFACE_MODEL', `'PandaUI mesh',(#${shell})`)
  const lines = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('PandaUI faceted mesh export'),'2;1');",
    "FILE_NAME('PandaUI.step','2026-12-14T00:00:00',('PandaUI'),('PandaUI'),'PandaUI','PandaUI','');",
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN_CC2'));",
    'ENDSEC;',
    'DATA;',
    `#10=APPLICATION_CONTEXT('automotive_design');`,
    `#11=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#10);`,
    `#12=PRODUCT_CONTEXT('',#10,'mechanical');`,
    `#13=PRODUCT('PandaUI export','PandaUI export','',(#12));`,
    `#14=PRODUCT_DEFINITION_FORMATION('1','',#13);`,
    `#15=PRODUCT_DEFINITION_CONTEXT('part definition',#10,'design');`,
    `#16=PRODUCT_DEFINITION('design','',#14,#15);`,
    `#17=PRODUCT_DEFINITION_SHAPE('','',#16);`,
    `#18=GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#19))GLOBAL_UNIT_ASSIGNED_CONTEXT((#21,#22,#23))REPRESENTATION_CONTEXT('','');`,
    `#19=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#21,'distance_accuracy_value','confusion accuracy');`,
    `#20=SHAPE_REPRESENTATION('',(#${brep}),#18);`,
    `#21=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));`,
    `#22=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));`,
    `#23=(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT());`,
    `#24=SHAPE_DEFINITION_REPRESENTATION(#17,#20);`,
    ...entities,
    'ENDSEC;',
    'END-ISO-10303-21;'
  ]
  return lines.join('\n') + '\n'
}

function igesExport (scene) {
  const { triangles, lines } = collectMeshData(scene)
  const segments = [...lines]
  triangles.forEach(([a, b, c]) => { segments.push([a, b], [b, c], [c, a]) })
  const parameterLines = []
  const directoryLines = []
  segments.forEach(([a, b], index) => {
    const parameterLine = `110,${stepNumber(a.x)},${stepNumber(a.y)},${stepNumber(a.z)},${stepNumber(b.x)},${stepNumber(b.y)},${stepNumber(b.z)};`
    const parameterIndex = parameterLines.length + 1
    parameterLines.push(parameterLine)
    const fieldsA = ['110', String(parameterIndex), '0', '1', '0', '0', '0', '0', '0']
    const fieldsB = ['110', '0', '0', '0', '0', '0', '0', '0', '0']
    const pad = value => String(value).padStart(8, ' ')
    directoryLines.push(fieldsA.map(pad).join('') + 'D' + String(index * 2 + 1).padStart(7, ' '))
    directoryLines.push(fieldsB.map(pad).join('') + 'D' + String(index * 2 + 2).padStart(7, ' '))
  })
  const start = ['PandaUI IGES line export']
  const global = ['1H,,1H;']
  const fixed = (value, section, index) => String(value).slice(0, 72).padEnd(72, ' ') + section + String(index).padStart(7, ' ')
  const sectionLines = (values, section) => values.map((value, index) => fixed(value, section, index + 1))
  return sectionLines(start, 'S').concat(sectionLines(global, 'G'), directoryLines, sectionLines(parameterLines, 'P')).join('\n') + '\n'
}

function fbxNumber (value) {
  return stepNumber(value)
}

function fbxQuote (value) {
  return String(value || 'Object').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')
}

function fbxExport (scene) {
  const objects = scene.children.filter(object => object.isMesh && finitePositionAttribute(object.geometry))
  if (!objects.length) throw new Error('FBX export requires triangle mesh geometry.')
  const rows = []
  const materials = new Map()
  const colorOf = material => material?.color?.clone?.() || new THREE.Color(0xb8c1c8)
  for (const [objectIndex, object] of objects.entries()) {
    const position = object.geometry.getAttribute('position')
    const index = object.geometry.getIndex()
    const start = object.geometry.drawRange?.start || 0
    const end = Math.min(index?.count || position.count, start + (object.geometry.drawRange?.count ?? Infinity))
    const vertices = []
    const polygonIndices = []
    const normals = []
    const point = new THREE.Vector3()
    const read = at => point.fromBufferAttribute(position, index ? index.getX(at) : at).clone().applyMatrix4(object.matrixWorld)
    for (let i = start; i + 2 < end; i += 3) {
      const triangle = [read(i), read(i + 1), read(i + 2)]
      const normal = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(triangle[1], triangle[0]), new THREE.Vector3().subVectors(triangle[2], triangle[0]))
      if (normal.lengthSq() < 1e-24) normal.set(0, 0, 1)
      else normal.normalize()
      for (const vertex of triangle) {
        vertices.push(fbxNumber(vertex.x), fbxNumber(vertex.y), fbxNumber(vertex.z))
        normals.push(fbxNumber(normal.x), fbxNumber(normal.y), fbxNumber(normal.z))
      }
      const base = vertices.length / 3 - 3
      polygonIndices.push(base, base + 1, -(base + 3))
    }
    if (!polygonIndices.length) continue
    const material = Array.isArray(object.material) ? object.material[0] : object.material
    const color = colorOf(material)
    const key = color.getHexString() + ':' + (Number.isFinite(material?.roughness) ? material.roughness : 0.55) + ':' + (Number.isFinite(material?.metalness) ? material.metalness : 0)
    if (!materials.has(key)) materials.set(key, { id: 300000000 + materials.size, name: material?.name || 'Material ' + (materials.size + 1), color, material })
    rows.push({ object, objectIndex, vertices, polygonIndices, normals, material: materials.get(key) })
  }
  if (!rows.length) throw new Error('FBX export requires triangle mesh geometry.')
  const geometryBlocks = rows.map((row, index) => `\tGeometry: ${100000000 + index}, "Geometry::${fbxQuote(row.object.name || 'Object ' + (index + 1))}", "Mesh" {\n\t\tGeometryVersion: 124\n\t\tVertices: *${row.vertices.length} {\n\t\t\ta: ${row.vertices.join(',')}\n\t\t}\n\t\tPolygonVertexIndex: *${row.polygonIndices.length} {\n\t\t\ta: ${row.polygonIndices.join(',')}\n\t\t}\n\t\tLayerElementNormal: 0 {\n\t\t\tVersion: 101\n\t\t\tName: ""\n\t\t\tMappingInformationType: "ByPolygonVertex"\n\t\t\tReferenceInformationType: "Direct"\n\t\t\tNormals: *${row.normals.length} {\n\t\t\t\ta: ${row.normals.join(',')}\n\t\t\t}\n\t\t}\n\t\tLayerElementMaterial: 0 {\n\t\t\tVersion: 101\n\t\t\tName: ""\n\t\t\tMappingInformationType: "AllSame"\n\t\t\tReferenceInformationType: "IndexToDirect"\n\t\t\tMaterials: *1 {\n\t\t\t\ta: 0\n\t\t\t}\n\t\t}\n\t}`)
  const modelBlocks = rows.map((row, index) => `\tModel: ${200000000 + index}, "Model::${fbxQuote(row.object.name || 'Object ' + (index + 1))}", "Mesh" {\n\t\tVersion: 232\n\t\tProperties70:  {\n\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",0,0,0\n\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0\n\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1\n\t\t}\n\t}`)
  const materialBlocks = [...materials.values()].map(material => `\tMaterial: ${material.id}, "Material::${fbxQuote(material.name)}", "" {\n\t\tVersion: 102\n\t\tShadingModel: "phong"\n\t\tMultiLayer: 0\n\t\tProperties70:  {\n\t\t\tP: "DiffuseColor", "Color", "", "A",${fbxNumber(material.color.r)},${fbxNumber(material.color.g)},${fbxNumber(material.color.b)}\n\t\t\tP: "SpecularColor", "Color", "", "A",0.25,0.25,0.25\n\t\t\tP: "Shininess", "double", "Number", "",32\n\t\t}\n\t}`)
  const connections = rows.flatMap((row, index) => [
    `\tC: "OO",${100000000 + index},0`,
    `\tC: "OO",${200000000 + index},0`,
    `\tC: "OO",${100000000 + index},${200000000 + index}`,
    `\tC: "OO",${row.material.id},${200000000 + index}`
  ])
  return `; FBX 7.4.0 project file\n; Generated by PandaUI\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n\tCreator: "PandaUI"\n}\nGlobalSettings:  {\n\tVersion: 1000\n\tProperties70:  {\n\t\tP: "UpAxis", "int", "Integer", "",1\n\t\tP: "UpAxisSign", "int", "Integer", "",1\n\t\tP: "FrontAxis", "int", "Integer", "",2\n\t\tP: "FrontAxisSign", "int", "Integer", "",1\n\t\tP: "CoordAxis", "int", "Integer", "",0\n\t\tP: "CoordAxisSign", "int", "Integer", "",1\n\t\tP: "UnitScaleFactor", "double", "Number", "",1\n\t\tP: "OriginalUnitScaleFactor", "double", "Number", "",1\n\t}\n}\nDefinitions:  {\n\tVersion: 100\n\tCount: ${rows.length * 2 + materials.size}\n\tObjectType: "Geometry" {\n\t\tCount: ${rows.length}\n\t}\n\tObjectType: "Model" {\n\t\tCount: ${rows.length}\n\t}\n\tObjectType: "Material" {\n\t\tCount: ${materials.size}\n\t}\n}\nObjects:  {\n${geometryBlocks.join('\n')}\n${modelBlocks.join('\n')}\n${materialBlocks.join('\n')}\n}\nConnections:  {\n${connections.join('\n')}\n}\nVersion5:  {\n\tAmbientRenderSettings:  {\n\t\tVersion: 101\n\t\tAmbientLightColor: 0,0,0,1\n\t}\n\tDefaultCamera: "Producer Perspective"\n}\n`
}

function threeDsChunk (id, body) {
  const result = new Uint8Array(6 + body.length)
  const view = new DataView(result.buffer)
  view.setUint16(0, id, true)
  view.setUint32(2, result.length, true)
  result.set(body, 6)
  return result
}

function concatBytes (parts) {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0
  for (const part of parts) { result.set(part, offset); offset += part.length }
  return result
}

function threeDsColor (color) {
  const rgb = color?.isColor ? color : new THREE.Color(0xb8c1c8)
  return new Uint8Array([Math.round(rgb.r * 255), Math.round(rgb.g * 255), Math.round(rgb.b * 255)])
}

function threeDsMaterial (name, color) {
  const encodedName = new TextEncoder().encode(`${String(name || 'Material').slice(0, 63)}\0`)
  return threeDsChunk(0xAFFF, concatBytes([
    threeDsChunk(0xA000, encodedName),
    threeDsChunk(0xA020, threeDsChunk(0x0011, threeDsColor(color)))
  ]))
}

function threeDsObject (triangles, index, name, materialName) {
  const vertices = new Float32Array(triangles.length * 9)
  const faces = new Uint16Array(triangles.length * 6)
  triangles.forEach(([a, b, c], triangleIndex) => {
    const vertexOffset = triangleIndex * 9
    vertices.set([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z], vertexOffset)
    const faceOffset = triangleIndex * 6
    const base = triangleIndex * 3
    faces.set([base, base + 1, base + 2, 0, 0, 0], faceOffset)
  })
  const vertexBody = new Uint8Array(2 + vertices.byteLength)
  new DataView(vertexBody.buffer).setUint16(0, triangles.length * 3, true)
  vertexBody.set(new Uint8Array(vertices.buffer), 2)
  const faceBody = new Uint8Array(2 + faces.byteLength)
  new DataView(faceBody.buffer).setUint16(0, triangles.length, true)
  faceBody.set(new Uint8Array(faces.buffer), 2)
  const materialGroup = new TextEncoder().encode(`${String(materialName || 'Material').slice(0, 63)}\0`)
  const materialFaces = new Uint8Array(2 + triangles.length * 2)
  new DataView(materialFaces.buffer).setUint16(0, triangles.length, true)
  triangles.forEach((triangle, triangleIndex) => new DataView(materialFaces.buffer).setUint16(2 + triangleIndex * 2, triangleIndex, true))
  const mesh = threeDsChunk(0x4100, concatBytes([
    threeDsChunk(0x4110, vertexBody),
    threeDsChunk(0x4120, concatBytes([faceBody, threeDsChunk(0x4130, concatBytes([materialGroup, materialFaces]))]))
  ]))
  const encodedName = new TextEncoder().encode(`${String(name || `PandaUI_${index}`).slice(0, 10)}\0`)
  return threeDsChunk(0x4000, concatBytes([encodedName, mesh]))
}

function threeDsExport (scene) {
  const objects = []
  const materials = new Map()
  scene.children.filter(object => object.isMesh && finitePositionAttribute(object.geometry)).forEach((object, objectIndex) => {
    const triangles = []
    const source = new THREE.Scene()
    const copy = object.clone()
    copy.matrixWorld.copy(object.matrixWorld)
    source.add(copy)
    eachTriangle(source, (a, b, c) => triangles.push([a, b, c]))
    if (!triangles.length) return
    const material = Array.isArray(object.material) ? object.material[0] : object.material
    const materialName = String(material?.name || `Material ${materials.size + 1}`).slice(0, 63)
    if (!materials.has(materialName)) materials.set(materialName, { name: materialName, color: material?.color?.clone?.() || new THREE.Color(0xb8c1c8) })
    for (let start = 0, part = 0; start < triangles.length; start += 21845, part++) {
      const suffix = triangles.length > 21845 ? `_${part + 1}` : ''
      objects.push(threeDsObject(triangles.slice(start, start + 21845), objectIndex + 1, `${object.name || `Object ${objectIndex + 1}`}${suffix}`, materialName))
    }
  })
  if (!objects.length) throw new Error('3DS export requires triangle mesh geometry.')
  const materialChunks = [...materials.values()].map(material => threeDsMaterial(material.name, material.color))
  return concatBytes([threeDsChunk(0x4d4d, threeDsChunk(0x3d3d, concatBytes([...materialChunks, ...objects])))])
}

function dxfLayerName (object) {
  const value = object?.userData?.fullLayerPath || object?.fullLayerPath || object?.userData?.layerPath || 'PandaUI'
  return String(value).replace(/[<>"/\\|?*]/g, '_').slice(0, 255) || 'PandaUI'
}

function dxfColorIndex (object) {
  const material = Array.isArray(object?.material) ? object.material[0] : object?.material
  const color = material?.color
  if (!color) return 7
  const channels = [color.r, color.g, color.b].map(value => Math.max(0, Math.min(1, Number(value) || 0)))
  const palette = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1],
    [0.5, 0.5, 0.5], [0.75, 0.75, 0.75]
  ]
  let best = 7
  let distance = Infinity
  palette.forEach((entry, index) => {
    const current = entry.reduce((sum, value, axis) => sum + (value - channels[axis]) ** 2, 0)
    if (current < distance) { distance = current; best = index === 0 ? 250 : index }
  })
  return best
}

function dxfTextValue (value) {
  return String(value || '').replace(/\r\n?/g, '\\P').replace(/\n/g, '\\P')
}

function dxfAnnotationEntities (annotations) { return annotations || [] }

function customMeshText (scene, format, annotations = []) {
  const triangles = []
  const points = []
  const lines = []
  const triangleObjects = []
  const pointObjects = []
  const lineObjects = []
  eachTriangle(scene, (a, b, c, object) => { triangles.push([a.clone(), b.clone(), c.clone()]); triangleObjects.push(object) })
  eachPoint(scene, (point, object) => { points.push(point.clone()); pointObjects.push(object) })
  eachLineSegment(scene, (a, b, object) => { lines.push([a.clone(), b.clone()]); lineObjects.push(object) })
  if (format === 'amf') {
    return `<?xml version="1.0" encoding="utf-8"?>\n<amf unit="millimeter"><object id="0"><mesh><vertices>${triangles.flat().map(point => `<vertex><coordinates><x>${point.x}</x><y>${point.y}</y><z>${point.z}</z></coordinates></vertex>`).join('')}</vertices><volume>${triangles.map((triangle, i) => `<triangle><v1>${i * 3}</v1><v2>${i * 3 + 1}</v2><v3>${i * 3 + 2}</v3></triangle>`).join('')}</volume></mesh></object></amf>\n`
  }
  if (format === 'off') {
    const vertices = triangles.flat(), faces = triangles.map((_, i) => `${i * 3} ${i * 3 + 1} ${i * 3 + 2}`)
    return `OFF\n${vertices.length} ${faces.length} 0\n${vertices.map(point => `${point.x} ${point.y} ${point.z}`).join('\n')}\n${faces.join('\n')}\n`
  }
  if (format === 'xyz') return [...points, ...triangles.flat()].map(point => `${point.x} ${point.y} ${point.z}`).join('\n') + '\n'
  if (format === 'pcd') {
    const all = [...points, ...triangles.flat()]
    return `# .PCD v0.7 - Point Cloud Data file format\nVERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH ${all.length}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS ${all.length}\nDATA ascii\n${all.map(point => `${point.x} ${point.y} ${point.z}`).join('\n')}\n`
  }
  if (format === 'dxf') {
    const entities = []
    const layers = new Map()
    const layer = object => {
      const name = dxfLayerName(object)
      if (!layers.has(name)) layers.set(name, dxfColorIndex(object))
      return name
    }
    const face = ([a, b, c], object) => {
      const name = layer(object)
      const color = dxfColorIndex(object)
      return ['0', '3DFACE', '8', name, '62', color, '10', a.x, '20', a.y, '30', a.z, '11', b.x, '21', b.y, '31', b.z, '12', c.x, '22', c.y, '32', c.z, '13', c.x, '23', c.y, '33', c.z].join('\n')
    }
    const line = ([a, b], object) => ['0', 'LINE', '8', layer(object), '62', dxfColorIndex(object), '10', a.x, '20', a.y, '30', a.z, '11', b.x, '21', b.y, '31', b.z].join('\n')
    triangles.forEach((triangle, index) => entities.push(face(triangle, triangleObjects[index])))
    lines.forEach((segment, index) => entities.push(line(segment, lineObjects[index])))
    points.forEach((point, index) => entities.push(['0', 'POINT', '8', layer(pointObjects[index]), '62', dxfColorIndex(pointObjects[index]), '10', point.x, '20', point.y, '30', point.z].join('\n')))
    dxfAnnotationEntities(annotations).forEach(annotation => {
      const name = layer(annotation.object)
      if (annotation.type === 'LINE') {
        entities.push(['0', 'LINE', '8', name, '62', dxfColorIndex(annotation.object), '10', annotation.start.x, '20', annotation.start.y, '30', annotation.start.z, '11', annotation.end.x, '21', annotation.end.y, '31', annotation.end.z].join('\n'))
        return
      }
      entities.push(['0', 'TEXT', '8', name, '62', dxfColorIndex(annotation.object), '10', annotation.point.x, '20', annotation.point.y, '30', annotation.point.z, '40', Math.max(1e-6, annotation.height), '1', dxfTextValue(annotation.text)].join('\n'))
    })
    const layerTable = [...layers].map(([name, color]) => ['0', 'LAYER', '2', name, '70', '0', '62', color, '6', 'CONTINUOUS'].join('\n')).join('\n')
    return `0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n${layers.size}\n${layerTable}\n0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${entities.join('\n')}\n0\nENDSEC\n0\nEOF\n`
  }
  if (format === 'vtk') {
    const vertices = triangles.flat(), faces = triangles.map((_, i) => `3 ${i * 3} ${i * 3 + 1} ${i * 3 + 2}`)
    return `# vtk DataFile Version 3.0\nPandaUI export\nASCII\nDATASET POLYDATA\nPOINTS ${vertices.length} float\n${vertices.map(point => `${point.x} ${point.y} ${point.z}`).join('\n')}\nPOLYGONS ${faces.length} ${faces.length * 4}\n${faces.join('\n')}\n`
  }
  if (format === 'vtp') {
    const vertices = triangles.flat(), connectivity = triangles.map((_, i) => `${i * 3} ${i * 3 + 1} ${i * 3 + 2}`).join(' ')
    return `<?xml version="1.0"?><VTKFile type="PolyData" version="0.1" byte_order="LittleEndian"><PolyData><Piece NumberOfPoints="${vertices.length}" NumberOfPolys="${triangles.length}"><Points><DataArray type="Float32" NumberOfComponents="3" format="ascii">${vertices.map(point => `${point.x} ${point.y} ${point.z}`).join(' ')}</DataArray></Points><Polys><DataArray type="Int32" Name="connectivity" format="ascii">${connectivity}</DataArray><DataArray type="Int32" Name="offsets" format="ascii">${triangles.map((_, i) => (i + 1) * 3).join(' ')}</DataArray></Polys></Piece></PolyData></VTKFile>`
  }
  if (format === 'wrl') {
    const vertices = triangles.flat(), coord = vertices.map(point => `${point.x} ${point.y} ${point.z}`).join(', '), indices = triangles.map((_, i) => `${i * 3}, ${i * 3 + 1}, ${i * 3 + 2}, -1`).join(', ')
    return `#VRML V2.0 utf8\nShape { geometry IndexedFaceSet { coord Coordinate { point [ ${coord} ] } coordIndex [ ${indices} ] } }\n`
  }
  throw new Error(`Unsupported custom export format: ${format}`)
}

function gltfExport (scene, binary) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('glTF export timed out.')), 120000)
    new GLTFExporter().parse(scene, result => { clearTimeout(timer); resolve(result) }, { binary, onlyVisible: false, embedImages: true })
  })
}

function colladaExport (scene) {
  return new Promise((resolve, reject) => {
    try { resolve(new ColladaExporter().parse(scene).data) } catch (error) { reject(error) }
  })
}

function payload (data, mime) {
  if (data instanceof Blob) {
    return data
  }
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return new Blob([data], { type: mime })
  }
  return textBlob(String(data), mime)
}

export async function exportSceneObjects (roots, format) {
  const type = SCENE_EXPORT_TYPES.find(entry => entry.id === format)
  if (!type) throw new Error(`Unsupported export format: ${format}`)
  const { scene, annotations } = flatExportScene(roots, format === 'dxf')
  try {
    if (format === '3dm') {
      throw new Error('3DM export requires the native document writer.')
    }
    if (format === '3mf') return threeMfExport(scene)
    if (format === 'step') return payload(stepExport(scene), type.mime)
    if (format === 'iges') return payload(igesExport(scene), type.mime)
    if (format === 'fbx') return payload(fbxExport(scene), type.mime)
    if (format === '3ds') return payload(threeDsExport(scene), type.mime)
    if (format === 'drc') return payload(await dracoExport(scene), type.mime)
    if (format === 'obj') return payload(new OBJExporter().parse(scene), type.mime)
    if (format === 'stl') return payload(new STLExporter().parse(scene, { binary: true }), type.mime)
    if (format === 'ply') {
      return payload(await new Promise((resolve, reject) => {
        try {
          const result = new PLYExporter().parse(scene, null, { binary: true, littleEndian: true })
          if (result == null) reject(new Error('PLY export requires triangle meshes with a multiple-of-three vertex count.'))
          else resolve(result)
        } catch (error) { reject(error) }
      }), type.mime)
    }
    if (format === 'gltf') return payload(await gltfExport(scene, false), type.mime)
    if (format === 'glb') return payload(await gltfExport(scene, true), type.mime)
    if (format === 'dae') return payload(await colladaExport(scene), type.mime)
    return payload(customMeshText(scene, format, annotations), type.mime)
  } finally {
    scene.traverse(object => { if (object.material?.dispose) object.material.dispose() })
  }
}

function nativeAttributes (module, source, layerIndex) {
  if (source && typeof module.nodecEncodeAttributes === 'function' && typeof module.nodecDecodeAttributes === 'function') {
    try {
      const encoded = module.nodecEncodeAttributes(source)
      const attributes = module.nodecDecodeAttributes(Uint8Array.from(encoded))
      attributes.layerIndex = layerIndex
      return attributes
    } catch (error) {}
  }
  const attributes = new module.ObjectAttributes()
  attributes.layerIndex = layerIndex
  try { attributes.name = source?.name || '' } catch (error) {}
  try { attributes.objectColor = source?.objectColor } catch (error) {}
  try { attributes.colorSource = source?.colorSource } catch (error) {}
  try { attributes.plotColor = source?.plotColor } catch (error) {}
  return attributes
}

export function exportNative3dm (module, documents, roots, selected = false) {
  if (!module?.File3dm || !module?.CommonObject) throw new Error('The NodeC runtime is unavailable for 3DM export.')
  const targetIds = new Set()
  if (selected) {
    roots.forEach(root => root.traverse?.(object => {
      const id = object.userData?.sourceGeometryId
      if (id) targetIds.add(String(id))
    }))
  }
  if (selected && !targetIds.size) throw new Error('The selected object has no native 3DM geometry source.')
  const result = new module.File3dm()
  const resultLayers = result.layers()
  const layerIndices = new Map()
  const ensureLayer = (document, sourceAttributes) => {
    const sourceLayerIndex = Number(sourceAttributes?.layerIndex)
    const key = `${document?.documentId || ''}:${Number.isFinite(sourceLayerIndex) ? sourceLayerIndex : -1}`
    if (layerIndices.has(key)) return layerIndices.get(key)
    let name = 'Default'
    if (document?.rhinoDoc && Number.isFinite(sourceLayerIndex) && sourceLayerIndex >= 0) {
      const sourceLayers = document.rhinoDoc.layers?.()
      const sourceLayer = sourceLayers?.get?.(sourceLayerIndex)
      try { name = sourceLayer?.fullPath || sourceLayer?.name || name } catch (error) {}
      sourceLayer?.delete?.()
      releaseTable(sourceLayers)
    }
    const layer = new module.Layer()
    layer.name = name || 'Default'
    let index = resultLayers.add(layer)
    layer.delete()
    if (index == null || index < 0) index = resultLayers.count - 1
    layerIndices.set(key, index)
    return index
  }
  const resultObjects = result.objects()
  const added = new Set()
  const add = (geometry, sourceAttributes, sourceId, document) => {
    if (!geometry || (selected && !targetIds.has(String(sourceId)))) { geometry?.delete?.(); return }
    const attributes = nativeAttributes(module, sourceAttributes, ensureLayer(document, sourceAttributes))
    try {
      if (!resultObjects.add(geometry, attributes)) throw new Error('Unable to add native geometry to the 3DM document.')
      added.add(String(sourceId))
    } finally { attributes.delete(); geometry.delete() }
  }
  try {
    documents.forEach(document => {
      if (document.disposed) return
      const table = document.rhinoDoc?.objects?.()
      if (table) {
        const count = typeof table.count === 'function' ? table.count() : Number(table.count || 0)
        try {
          for (let index = 0; index < count; index++) {
            const object = table.get(index)
            if (!object) continue
            const attributes = object.attributes()
            const geometry = object.geometry()
            const id = attributes?.id || object.id || index
            if (geometry) add(geometry, attributes, id, document)
            else geometry?.delete?.()
            attributes?.delete?.()
            object.delete?.()
          }
        } finally { releaseTable(table) }
      }
      for (const [id, source] of document.importedGeometrySources || []) {
        if (added.has(String(id)) || (selected && !targetIds.has(String(id)))) continue
        const geometry = module.CommonObject.decode(source.geometry)
        const attributes = source.attributes ? module.nodecDecodeAttributes(Uint8Array.from(source.attributes)) : null
        add(geometry, attributes, id, document)
        attributes?.delete?.()
      }
    })
    if (!added.size) throw new Error('No native 3DM geometry is available for this scope.')
    return new Blob([result.toByteArray()], { type: 'application/octet-stream' })
  } finally { releaseTable(resultObjects); releaseTable(resultLayers); result.delete() }
}

export function downloadSceneExport (blob, name) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function exportType (format) { return SCENE_EXPORT_TYPES.find(entry => entry.id === format) || null }
