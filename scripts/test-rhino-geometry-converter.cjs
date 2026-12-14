// Regression: node output geometry must become real 3-D display objects that look
// like an imported Brep (shaded surface plus structural wires), not a square and
// not a triangle wireframe. Only the three.js dependency is stubbed.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const workDir = path.join(root, '.tmp', 'rhino-converter-test')

function prepareHarness () {
  fs.rmSync(workDir, { recursive: true, force: true })
  fs.mkdirSync(workDir, { recursive: true })
  fs.writeFileSync(path.join(workDir, 'package.json'), '{"type":"module"}\n')
  fs.writeFileSync(path.join(workDir, 'three.js'), THREE_STUB)
  fs.writeFileSync(path.join(workDir, 'CSS2DRenderer.js'), 'export class CSS2DObject { constructor(element) { this.element = element; this.position = { set() {} }; this.userData = {} } }\n')
  fs.writeFileSync(path.join(workDir, 'PointDisplaySettings.js'), 'export function createPointMaterial (options) { return { point: true, ...options } }\n')
  fs.writeFileSync(path.join(workDir, 'PreviewSurfaceRendering.js'), 'export function renderPreviewSurfaceDepth () {}\n')
  fs.writeFileSync(path.join(workDir, 'GlslLineList.js'), 'export default class GlslLineList { static getBiasLinesMaterial (color) { return { __biasLines: true, color } } }\n')
  for (const file of ['import/MeshQuality.js', 'import/DisplayRecord.js', 'import/collectTransferables.js',
    'display/ArchivePreviewParts.js', 'display/ArchivePreviewClient.js', 'display/ArchivePreview.worker.js']) {
    const target = path.join(workDir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(root, 'src', file), target)
  }
  const editDisplay = fs.readFileSync(path.join(root, 'src/modeling/PNurbsEditDisplay.js'), 'utf8')
  fs.writeFileSync(path.join(workDir, 'PNurbsEditDisplay.js'), editDisplay.replace("from 'three'", "from './three.js'"))
  const source = fs.readFileSync(path.join(root, 'src/RhinoGeometryConverter.js'), 'utf8')
  fs.writeFileSync(path.join(workDir, 'converter.mjs'), source
    .replace("from 'three'", "from './three.js'")
    .replace("from 'three/examples/jsm/renderers/CSS2DRenderer'", "from './CSS2DRenderer.js'")
    .replace("from './PointDisplaySettings'", "from './PointDisplaySettings.js'")
    .replace("from './PreviewSurfaceRendering'", "from './PreviewSurfaceRendering.js'")
    .replace("from './GlslLineList'", "from './GlslLineList.js'")
    .replace("from './modeling/PNurbsEditDisplay'", "from './PNurbsEditDisplay.js'"))
  fs.writeFileSync(path.join(workDir, 'worker.mjs'), `
    import { parentPort, workerData } from 'node:worker_threads'
    import { createRequire } from 'node:module'
    const require = createRequire(import.meta.url)
    globalThis.self = globalThis
    globalThis.importScripts = () => {
      self.createNodeC = () => require(workerData.nodec)()
    }
    self.postMessage = (...args) => parentPort.postMessage(...args)
    await import(workerData.entry)
    parentPort.on('message', data => self.onmessage({ data }))
  `)
  fs.writeFileSync(path.join(workDir, 'run.mjs'), RUNNER)
}

const THREE_STUB = `
export class Vector3 {
  constructor (x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z }
  clone () { return new Vector3(this.x, this.y, this.z) }
  fromArray (a) { [this.x,this.y,this.z] = a; return this }
  set () { return this } add () { return this } sub () { return this } copy () { return this }
  multiplyScalar () { return this } addScaledVector () { return this } applyMatrix4 () { return this }
  setPosition () { return this } normalize () { return this } crossVectors () { return this }
  subVectors () { return this }
  length () { return Math.hypot(this.x, this.y, this.z) }
}
export class Group {
  constructor () { this.children = []; this.userData = {}; this.matrix = new Matrix4() }
  add (child) { this.children.push(child); return this }
  traverse (fn) { fn(this); this.children.forEach(child => child.traverse && child.traverse(fn)) }
}
export class BufferAttribute { constructor (array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize } }
export class Float32BufferAttribute extends BufferAttribute {}
export class BufferGeometry {
  constructor () { this.attributes = {}; this.index = null }
  setAttribute (name, attribute) { this.attributes[name] = attribute; return this }
  setIndex (attribute) { this.index = attribute; return this }
  setFromPoints (points) { this.points = points; return this }
  computeVertexNormals () {}
  dispose () {}
}
class PreviewObject {
  constructor (geometry, material) { this.geometry = geometry; this.material = material; this.userData = {}; this.position = new Vector3() }
  traverse (fn) { fn(this) }
}
export class Mesh extends PreviewObject {}
export class Line extends PreviewObject {}
export class LineSegments extends PreviewObject {}
export class Points extends PreviewObject {}
export class Color { constructor (value) { this.value = value } clone () { return new Color(this.value) } multiplyScalar () { return this } }
export class Matrix4 {
  makeBasis () { return this } setPosition () { return this }
  fromArray (values) { this.elements = values.slice(); return this }
  decompose () { return this }
}
class Material { constructor (options) { Object.assign(this, options) } dispose () {} }
export class MeshPhongMaterial extends Material {}
export class MeshPhysicalMaterial extends Material {}
export class MeshStandardMaterial extends Material {}
export class MeshBasicMaterial extends Material {}
export class LineBasicMaterial extends Material {}
export class EdgesGeometry { constructor (geometry) { this.source = geometry } dispose () {} }
export class BoxGeometry { dispose () {} }
export class BoxBufferGeometry { dispose () {} }
export class PlaneBufferGeometry { dispose () {} }
export class IcosahedronBufferGeometry { dispose () {} }
export class AxesHelper { applyMatrix4 () {} }
export class ArrowHelper {}
export class Box3 { setFromObject () { return this } getCenter () { return new Vector3() } }
export const MathUtils = { clamp: value => value }
export const DoubleSide = 2
`

const RUNNER = `
import { createRequire } from 'node:module'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Worker as NodeWorker } from 'node:worker_threads'
import RhinoGeometryConverter, { setRhinoModuleProvider } from './converter.mjs'

const require = createRequire(import.meta.url)
const root = path.resolve('.')
const module = await require(path.join(root, 'public/nodec/NodeC.js'))()
let workers = 0, dispatched = 0, terminated = 0
globalThis.Worker = class {
  constructor (entry) {
    this.worker = new NodeWorker(new URL('./worker.mjs', import.meta.url), {
      workerData: { entry: entry.href, nodec: path.join(root, 'public/nodec/NodeC.js') }
    })
    this.worker.on('message', data => this.onmessage?.({ data }))
    this.worker.on('error', error => this.onerror?.(error))
    workers++
  }
  postMessage (message) { dispatched++; this.worker.postMessage(message) }
  terminate () { terminated++; this.worker.terminate() }
}
require(path.join(root, 'public/nodec/NodePackageExecution.js'))
setRhinoModuleProvider(() => module)

function solve (packageId, name, inputs) {
  const manifest = JSON.parse(require('node:fs').readFileSync(path.join(root, 'public/nodec/packages', packageId, 'manifest.json'), 'utf8'))
  const entry = manifest.nodes.find(node => node.name === name)
  if (!entry) throw new Error('missing node ' + name)
  const result = global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId: entry.id, inputs })
  return Object.values(result.outputs[0] || {}).flatMap(branch => branch[1])
}
const tree = values => JSON.parse(JSON.stringify({ path0: ['{0}', values] }))
const plane = { __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] }

function measure (group) {
  const bounds = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }
  const surfaceBounds = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }
  const wireBounds = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }
  let triangles = 0
  let placeholder = false
  let triangleEdgeLines = 0
  let surfaceWires = 0
  let biasWires = 0
  const extend = (target, array) => {
    for (let i = 0; i + 2 < array.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        target.lo[axis] = Math.min(target.lo[axis], array[i + axis])
        target.hi[axis] = Math.max(target.hi[axis], array[i + axis])
      }
    }
  }
  group.traverse(child => {
    if (child.userData && child.userData.isPlaceholder) placeholder = true
    if (child.userData && child.userData.surfaceWires) surfaceWires++
    // EdgesGeometry over the triangle mesh produces the "mesh wireframe" look.
    if (child.geometry && child.geometry.source && child.geometry.source === undefined) triangleEdgeLines++
    if (child.material && child.material.__biasLines) biasWires++
    const attribute = child.geometry && child.geometry.attributes && child.geometry.attributes.position
    if (!attribute) return
    const array = attribute.array
    extend(bounds, array)
    extend(child.userData && child.userData.surfaceWires ? wireBounds : surfaceBounds, array)
    if (child.geometry.index) triangles += child.geometry.index.count / 3
  })
  return { ...bounds, triangles, placeholder, surfaceWires, biasWires, triangleEdgeLines, surfaceBounds, wireBounds }
}

const report = { spheres: [], offset: null, fallback: null }
function spherePacket (center,radius) {
  const sphere = new module.Sphere(center,radius)
  const surface = sphere.toNurbsSurface()
  try { return { __geo:'panda.surface', data:surface.encode() } }
  finally { surface.delete(); sphere.delete() }
}
const cylinder = solve('nodexformc', 'PNurbs Cylinder', [plane,2,6,8,6].map(value => tree([value])))[0]
const graphEdges = (packet,action) => solve('nodexformc','PNurbs Set Curvature Graph Edges',[tree([packet]),tree([1]),tree([action])])[0]
const marked = graphEdges(cylinder,1)
report.combCounts = [cylinder,marked,graphEdges(marked,2)].map(packet => {
  const preview = RhinoGeometryConverter.build(packet)
  return preview.children.filter(part => part.userData.pnurbsCurvatureComb && part.userData.nonselectable && part.geometry.attributes.position.count===66).length
})
for (const radius of [5, 2]) {
  const packet = spherePacket([0,0,0],radius)
  const group = RhinoGeometryConverter.build(packet, { nodeId: radius, portIndex: 0 })
  report.spheres.push({ radius, packet: packet.__geo, measured: measure(group || { traverse: fn => fn({}) }) })
}
// A sphere away from the world origin: the mesher returns vertices relative to a
// local origin, so the surface must be translated or it renders at (0,0,0) while
// its wires stay in place.
const farCentre = [120, -40, 75]
const farPacket = spherePacket(farCentre,6)
const farGroup = RhinoGeometryConverter.build(farPacket, { nodeId: 'far', portIndex: 0 })
const farMeasured = measure(farGroup || { traverse: fn => fn({}) })
assert.ok(RhinoGeometryConverter.needsArchiveWorker(farPacket))
const inline = { ...farPacket, preview: { type: 'polyline', positions: [0,0,0,1,1,1] } }
assert.equal(RhinoGeometryConverter.needsArchiveWorker(inline), false)
assert.equal(RhinoGeometryConverter.needsArchiveWorker(inline, { previewRole: 'mesh' }), true)
const pickTransform = [1,0,0,0, 0,1,0,0, 0,0,1,0, 4,5,6,1]
const asyncGroup = await RhinoGeometryConverter.buildAsync({ ...farPacket, pickTransform },
  { color: 0x123456, nodeId: 'far', portIndex: 0 })
assert.deepEqual(measure(asyncGroup), farMeasured)
assert.deepEqual(asyncGroup.matrix.elements, pickTransform)
assert.equal(asyncGroup.matrixAutoUpdate, false)
assert.equal(asyncGroup.name, 'node_far_p0')
assert.equal(asyncGroup.children.find(child => child.userData.displayMaterials).material.color.value, 0x123456)
const markedAsync = await RhinoGeometryConverter.buildAsync(marked)
assert.ok(markedAsync.children.some(child => child.userData.pnurbsCurvatureComb && child.geometry.attributes.position.count === 66))
assert.deepEqual(measure(markedAsync), measure(RhinoGeometryConverter.build(marked)))
assert.equal(workers, 1)
const active = new AbortController(), queued = new AbortController()
const running = RhinoGeometryConverter.buildAsync(farPacket, {}, active.signal)
const waiting = RhinoGeometryConverter.buildAsync(farPacket, {}, queued.signal)
const retry = RhinoGeometryConverter.buildAsync(farPacket)
const beforeAbort = dispatched
queued.abort()
active.abort()
await assert.rejects(waiting, { name: 'AbortError' })
await assert.rejects(running, { name: 'AbortError' })
assert.deepEqual(measure(await retry), farMeasured)
assert.equal(workers, 2)
assert.equal(dispatched, beforeAbort + 1)
assert.equal(terminated, 1)
// Terminate the reusable Node worker so the test process can exit.
const last = new AbortController()
const finalJob = RhinoGeometryConverter.buildAsync(farPacket, {}, last.signal)
last.abort()
await assert.rejects(finalJob, { name: 'AbortError' })
report.offset = {
  expected: farCentre,
  meshCentre: farMeasured.surfaceBounds.lo.map((value, axis) => (value + farMeasured.surfaceBounds.hi[axis]) / 2),
  wireBounds: farMeasured.wireBounds,
  meshBounds: farMeasured.surfaceBounds
}
const unknown = RhinoGeometryConverter.build({ __geo: 'panda.surface', data: { data: 'not-a-real-archive', archive3dm: 60 } }, {})
report.fallback = unknown == null ? null : measure(unknown)
process.stdout.write(JSON.stringify(report))
`

function run () {
  prepareHarness()
  const stdout = execFileSync(process.execPath, [path.join(workDir, 'run.mjs')], { cwd: root, encoding: 'utf8', timeout: 300000 })
  return JSON.parse(stdout)
}

const report = run()
assert.deepEqual(report.combCounts,[0,1,0])
for (const sphere of report.spheres) {
  assert.equal(sphere.packet, 'panda.surface')
  assert.equal(sphere.measured.placeholder, false, 'Sphere must not use the placeholder')
  assert.ok(sphere.measured.triangles > 100, 'Sphere must be meshed, got ' + sphere.measured.triangles + ' triangles')
  // The old code drew a 4x4 plane; radius 5 must reach +/-5 and radius 2 +/-2.
  assert.ok(Math.abs(sphere.measured.hi[0] - sphere.radius) < 0.02, 'radius ' + sphere.radius + ' extents: ' + sphere.measured.hi[0])
  assert.ok(Math.abs(sphere.measured.lo[0] + sphere.radius) < 0.02, 'radius ' + sphere.radius + ' extents: ' + sphere.measured.lo[0])
  // CAD look: shaded surface plus structural (Brep edge) wires.
  assert.ok(sphere.measured.surfaceWires > 0, 'Brep edge wires missing for radius ' + sphere.radius)
  assert.ok(sphere.measured.biasWires > 0, 'Wires must use the depth-biased line material imports use')
  // Triangle-topology edges must not be drawn: that is the mesh view.
  assert.equal(sphere.measured.triangleEdgeLines, 0, 'Triangulation edges must not be displayed')
}
// Preview precision is a deliberate trade-off: a transient preview mesh must be
// much cheaper than the document's import precision, otherwise every solve blocks.
const fineTriangles = 2304
assert.ok(report.spheres[0].measured.triangles < fineTriangles * 0.6,
  'Preview precision should stay well below the import mesh, got ' + report.spheres[0].measured.triangles)
// The surface must land where the node put it, in the same space as its wires.
const offsetError = Math.hypot(...report.offset.expected.map((value, axis) => value - report.offset.meshCentre[axis]))
assert.ok(offsetError < 0.05,
  'Mesh must sit at the requested centre ' + report.offset.expected.join(',') + ', got ' + report.offset.meshCentre.map(v => v.toFixed(2)).join(','))
assert.ok(report.offset.wireBounds.lo.every((value, axis) => value >= report.offset.meshBounds.lo[axis] - 0.2) &&
  report.offset.wireBounds.hi.every((value, axis) => value <= report.offset.meshBounds.hi[axis] + 0.2),
  'Structural wires must lie within the meshed surface')
// An undecodable packet must degrade to a marked placeholder so the editor can retry.
assert.equal(report.fallback.placeholder, true)
console.log('PASS: node surface output is decoded through NodeC and meshed as a shaded surface with structural wires (' +
  report.spheres.map(sphere => 'r=' + sphere.radius + ' -> ' + sphere.measured.triangles + ' tris, ' +
    sphere.measured.surfaceWires + ' wire object').join('; ') +
  '); no triangulation edges; mesher origin honoured (' + report.offset.meshCentre.map(v => v.toFixed(1)).join(',') + '); ' +
  'undecodable packets stay a retryable placeholder')
