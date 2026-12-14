const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const controlPoints = require('../public/nodec/GeometryControlPoints')

function releaseClassHandle (value) {
  for (let prototype = Object.getPrototypeOf(value); prototype; prototype = Object.getPrototypeOf(prototype)) {
    if (Object.hasOwn(prototype, 'isDeleted') && Object.hasOwn(prototype, 'delete')) {
      prototype.delete.call(value)
      return
    }
  }
  throw new Error('No embind class handle destructor')
}
async function main () {
  const root = path.resolve(__dirname, '..')
  const runtime = path.resolve(process.env.PANDA_NODEC_RUNTIME_ROOT || path.join(root,'public/nodec'))
  const index = JSON.parse(fs.readFileSync(path.join(runtime, 'packages/index.json')))
  const manifests = index.packages.map(p => JSON.parse(fs.readFileSync(path.join(runtime, 'packages', p))))
  const module = await require(path.join(runtime, 'NodeC.js'))()
  require(path.join(root, 'public/nodec/NodePackageExecution.js'))
  const tree = values => ({ path0: ['{0}', values] })
  const flat = result => result.outputs.map(o => Object.values(o).flatMap(b => b[1]))
  const pending=[]
  const run = (pkg, id, inputs) => {
    const entry = manifests.find(m => m.id === pkg).nodes.find(n => n.id === id)
    assert.equal(entry.status, 'implemented', pkg + '/' + entry.name)
    const result = global.PandaUIPackageExecution.execute(module, { ...entry.execution, inputs: inputs.map(tree) })
    assert.equal(result.status, 'completed')
    assert.deepEqual(result.runtimeMessages?.errors || [], [], entry.name)
    return flat(result)
  }
  let count = 0
  for (const manifest of manifests.filter(m => m.id !== 'kukanodec')) {
    for (const node of manifest.nodes.filter(n => n.status === 'implemented' && n.execution.operation === 'native.solve')) {
      try {
        const result = global.PandaUIPackageExecution.execute(module, { ...node.execution, inputs: node.inputs.map(() => null) })
        assert.equal(result.status, 'completed')
        assert.equal(result.outputs.length, node.outputs.length)
        count++
      } catch (error) { throw new Error(manifest.id + '/' + node.name + ': ' + error.message) }
    }
  }
  const point = (x, y, z) => ({ __geo: 'panda.point', data: [x, y, z] })
  const plane = { __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] }
  const line = { __geo: 'panda.line', data: [0, 0, 0, 3, 4, 0] }
  testPNurbsEdgeSelection(module, run)
  testPNurbsEdgeOutput(module, run, plane)
  testPNurbsPlaneSymmetry(module, run, plane, manifests, tree)
  testPNurbsCylinder(module, manifests, tree, flat)
  testPNurbsTorus(module, manifests, tree, flat)
  testPNurbsQuadball(module, manifests, tree, flat)
  testPNurbsFlip(module, run, plane)
  testPNurbsInterpolate(module, run, plane)
  testPNurbsPull(module, run, plane, point)
  const convertId = '6b8b4891-5ae9-4bba-a0b6-f0d2bea3a807'
  const railA = module.NurbsCurve.create(false, 2, [[0,0,0],[2,0,3],[4,0,0]])
  const railB = module.NurbsCurve.create(false, 2, [[0,2,1],[2,2,3],[4,2,1]])
  const inputSurface = module.NurbsSurface.createRuledSurface(railA, railB)
  railA.delete(); railB.delete()
  try {
    const [[packet]] = run('nodexformc', convertId, [[{ __geo: 'panda.surface', data: inputSurface.encode() }]])
    assert.equal(packet.__geo, 'panda.pnurbs')
    const converted = module.CommonObject.decode(packet.data)
    try {
      assert.equal(converted.getUserString('PandaUI.PNurbs.Cage'), 'tensor-grips-v1')
      for (const u of [0,0.25,0.5,1]) for (const v of [0,0.5,1]) {
        const expected = inputSurface.pointAt(u,v)
        assert(Math.hypot(...converted.pointAt(u,v).map((x,i) => x-expected[i])) < 1e-10)
      }
      assert(run('nodexformc', 'c7184519-873d-4d18-8b07-53a772f8d142', [[packet]])[0][0].data.data)
    } finally { converted.delete() }
  } finally { inputSurface.delete() }
  testPNurbsBrepConversion(module, run, manifests, convertId)
  testPNurbsMeshTextureSeam(module, run, convertId)
  testPNurbsToNurbs(module, run, plane, manifests, tree)
  testPNurbsEvaluatedMesh(module, run, plane)
  testPNurbsControlEdges(module, run, plane)
  testPNurbsFlattenPoints(module, run, plane, manifests, tree)
  testPNurbsSlide(module, run, plane, manifests, tree)
  testPNurbsSubdivideSimple(module, run, plane, manifests, tree)
  testPNurbsDeleteFaces(module, run)
  testPNurbsDeleteEdges(module, run, plane)
  testPNurbsInsertPointSimple(module, run, plane)
  testPNurbsKnife(module, run, plane)
  testPNurbsExactInsertions(module, run, plane)
  testPNurbsClosedMidpoint(module, run, plane)
  testPNurbsDyadicLayout(module, run, plane)
  testPNurbsAppend(module, run, point, manifests, tree)
  testPNurbsExtrude(module, run, plane, manifests, tree)
  testPNurbsThicken(module, run, plane, manifests, tree)
  testPNurbsBridge(module, run, plane, manifests, tree)
  testPNurbsBevel(module, run, plane, manifests, tree)
  testPNurbsUnweld(module, run, plane, manifests, tree)
  testPNurbsWeld(module, run, plane)
  testPNurbsMerge(module, run, plane, manifests, tree)
  testPNurbsExtrudeLines(module, run, manifests, tree)
  testPNurbsPipe(module, run)
  testPNurbsFromLines(module, run, manifests, tree)
  testPNurbsLoft(module, run, manifests, tree)
  testPNurbsSkin(module, run, manifests, tree)
  testPNurbsFillHole(module,run)
  testPNurbsRectangularHoles(module)
  testPNurbsEdgeSurfaceCurves(module)
  testPNurbsSurfaceLayout(module, run, plane, manifests, tree)
  testPNurbsCurvatureGraphEdges(module, run, plane, manifests, tree)
  testPNurbsSubdivideExact(module, run, manifests, tree)
  testPNurbsLocalGrips(module,run)
  testPNurbsConeControlPoints(module, manifests, tree, flat)
  const sphereId = 'b1b26a5c-719b-4337-8780-d7baafa4ad04'
  const sphereFrame = { __geo: 'panda.plane', data: [3,5,7, 1,0,0, 0,1,0] }
  const packet = run('nodexformc', sphereId, [[sphereFrame], [2], [8], [6]])[0][0]
  const globe = module.CommonObject.decode(packet.data)
  try {
    const cage = controlPoints.read(module, globe)
    assert.equal(cage.count, 72)
    assert.deepEqual(cage.points.slice(0,8), Array(8).fill([3,5,5]))
    assert.deepEqual(cage.points.slice(64), Array(8).fill([3,5,9]))
    assert(cage.points.slice(8,16).every(p => p[2] === 5))
    assert(cage.points.slice(56,64).every(p => p[2] === 9))
    assert(Math.abs(cage.points[16][0] - 4.15999759048654) < 1e-12)
    assert(Math.abs(cage.points[32][0] - 5.31999518097308) < 1e-12)
    assert(Math.hypot(...globe.pointAt(3,0).map((x,i) => x - [5,5,7][i])) < 1e-12)
    const weightedPacket = run('nodexformc', '354b20e6-7d3e-4d78-a520-0648380cf719', [[packet], [0,19,0], [2.5]])[0][0]
    const weighted = module.CommonObject.decode(weightedPacket.data)
    try {
      const after = controlPoints.read(module, weighted)
      assert.deepEqual(Array.from(after.weights), cage.points.map((_, i) => [0,19].includes(i) ? 2.5 : 1))
      assert(after.points.every((p,i) => p.every((x,j) => Math.abs(x-cage.points[i][j]) < 1e-12)))
      assert(controlPoints.read(module, globe).weights.every(w => w === 1))
      const dragged = controlPoints.set(module, weighted, { updates: [{ index: 0, point: [4,5,6] }] })
      assert.deepEqual(dragged.controlPoints.weights, after.weights)
      assert.deepEqual(dragged.controlPoints.points[0], [4,5,6])
      for (const w of [0,-1,NaN,Infinity]) assert.throws(() => controlPoints.set(module, weighted, {
        updates: [{index: 0, point: [4,5,6], weight: w}]
      }))
      assert.equal(module.nodecPNurbsEditRingGrips(weighted, [0,72], [1,2,3,4,5,6], [1,2]), null)
    } finally { weighted.delete() }
    const edit = controlPoints.set(module, globe, { indices:[2,70,8], positions:[3,5,4.5, 3.25,5,9, 4,5,5] })
    assert.deepEqual(edit.controlPoints.points, cage.points.map((p,i) => i === 2 ? [3,5,4.5] : i === 70 ? [3.25,5,9] : i === 8 ? [4,5,5] : p))
    const patched = module.CommonObject.decode(edit.geometry)
    try {
      for (const u of [0,0.25,0.75,1,3,5.75,6]) {
        assert(patched.pointAt(u,0).every((x,k) => Math.abs(x-patched.pointAt(u,8)[k]) < 1e-12))
      }
    } finally { patched.delete() }
  } finally { globe.delete() }
  const planeNode = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042')
  const defaults = global.PandaUIPackageExecution.execute(module, { ...planeNode.execution, inputs: [null, null, null, null] })
  assert.deepEqual(defaults.runtimeMessages.errors, [])
  const unit = module.CommonObject.decode(flat(defaults)[0][0].data)
  try {
    assert.equal(unit.faceCount, 1)
    assert.deepEqual(module.nodecSubDControlPoints(unit).points, [[-0.5,-0.5,0],[0.5,-0.5,0],[-0.5,0.5,0],[0.5,0.5,0]])
  } finally { unit.delete() }
  const frame = { __geo: 'panda.plane', data: [2,3,4, 0,1,0, 0,0,1] }
  const boxNode = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === 'b1b26a5c-719b-4337-8780-d7baafa4ad01')
  const defaultBox = global.PandaUIPackageExecution.execute(module, { ...boxNode.execution, inputs: Array(5).fill(null) })
  assert.deepEqual(defaultBox.runtimeMessages.errors, [])
  const cube = module.CommonObject.decode(flat(defaultBox)[0][0].data)
  try {
    assert.equal(cube.faceCount, 6)
    assert(module.nodecSubDControlPoints(cube).points.every(p => p.every(v => Math.abs(v) === 1)))
  } finally { cube.delete() }
  const spansBox = run('nodexformc', boxNode.id, [[frame], [3], [2], [3], [1]])[0][0]
  const closed = module.CommonObject.decode(JSON.parse(JSON.stringify(spansBox.data)))
  try {
    assert(closed instanceof module.PNurbs)
    assert(closed.isSolid)
    assert.equal(closed.faceCount, 22)
    assert.equal(closed.edgeCount, 44)
    const net = module.nodecSubDControlPoints(closed)
    const levels = axis => Array.from(new Set(net.points.map(p => p[axis]))).sort((a,b) => a-b)
    assert.deepEqual(levels(0), [-1,5])
    assert.deepEqual(levels(1), [0,3,6])
    assert.deepEqual(levels(2), [1,3,5,7])
    const [ring] = run('nodexformc', 'e773b2ef-ee8b-4fc1-8b18-0e4e952d54f7', [[spansBox], [net.edgeIds[0]]])
    assert(ring.length >= 4)
    const edited = run('nodexformc', 'fb6bc9e0-96f4-458f-940f-016c33b9be08', [[spansBox], ring])[0][0]
    const reopened = module.CommonObject.decode(edited.data), edges = reopened.edges()
    try {
      for (const id of ring) {
        const edge = edges.get(id)
        try { assert(edge.isCrease) } finally { edge.delete() }
      }
    } finally { edges.delete(); reopened.delete() }
  } finally { closed.delete() }
  const referenceBox = run('nodexformc', boxNode.id, [[frame], [3], [2], [3], [4]])[0][0]
  const reference = module.CommonObject.decode(referenceBox.data), faces = reference.faces()
  try {
    assert.equal(reference.faceCount, 52)
    for (let id = 1; id <= reference.faceCount; id++) {
      const face = faces.get(id)
      try {
        const center = face.controlNetCenterPoint
        const outward = face.controlNetCenterNormal.reduce((sum, v, i) => sum + v * (center[i] - frame.data[i]), 0)
        assert(outward > 0, 'Box face must face away from the center')
      } finally { face.delete() }
    }
  } finally { faces.delete(); reference.delete() }
  for (const dimensions of [[0,1,1,1], [1,0,1,1], [1,1,65,1], [1,1,1,-1]]) {
    const inputs = [frame, ...dimensions].map(value => tree([value]))
    const result = global.PandaUIPackageExecution.execute(module, { ...boxNode.execution, inputs })
    assert(result.runtimeMessages.errors.length > 0)
  }
  const panel = run('nodexformc', planeNode.id, [[frame], [6], [3], [2]])[0][0]
  const grid = module.CommonObject.decode(panel.data)
  try {
    assert.equal(grid.faceCount, 6)
    assert.equal(grid.edgeCount, 17)
    const net = module.nodecSubDControlPoints(grid)
    assert.deepEqual(net.points[0], [2,0,1])
    assert.deepEqual(net.points[11], [2,6,7])
    const [ids] = run('nodexformc', 'e773b2ef-ee8b-4fc1-8b18-0e4e952d54f7', [[panel], [net.edgeIds[0]]])
    assert.equal(ids.length, 3)
    const edited = run('nodexformc', 'fb6bc9e0-96f4-458f-940f-016c33b9be08', [[panel], ids])[0][0]
    const copy = module.CommonObject.decode(edited.data), edges = copy.edges()
    try {
      for (const id of ids) {
        const edge = edges.get(id)
        try { assert.equal(edge.isCrease, true) } finally { edge.delete() }
      }
    } finally { edges.delete(); copy.delete() }
  } finally { grid.delete() }
  for (const input of [[0,1,1], [1,0,1], [1,1,65]]) {
    const result = global.PandaUIPackageExecution.execute(module, { ...planeNode.execution, inputs: [[frame], ...input.map(x => [x])].map(tree) })
    assert(result.runtimeMessages.errors.length > 0)
  }
  assert.deepEqual(run('nodecurvec', '323f3245-af49-4489-8677-7a2c73664077', [[line]]), [[false], [false]])
  assert.deepEqual(run('nodecurvec', '11bbd48b-bb0a-4f1b-8167-fa297590390d', [[line]]), [[point(0, 0, 0)], [point(3, 4, 0)]])
  const box = { __geo: 'panda.box', data: [...plane.data, 0, 2, 0, 3, 0, 4] }
  const corners = run('nodesurfacec', 'a10e8cdf-7c7a-4aac-aa70-ddb7010ab231', [[box]])
  assert.equal(corners.length, 8)
  assert.deepEqual(corners[6], [point(2, 3, 4)])
  const mesh = new module.Mesh()
  try {
    mesh.vertices().add(0, 0, 0); mesh.vertices().add(3, 0, 0); mesh.vertices().add(0, 4, 0)
    mesh.faces().addTriFace(0, 1, 2)
    const values = run('nodemeshc', 'bd02ca11-f570-45d4-932c-3c7469902267', [[{ __geo: 'panda.mesh', data: mesh.encode() }]])
    assert(Math.abs(values[0][0] - 6) < 1e-8)
    assert.deepEqual(values[1], [point(1, 4 / 3, 0)])
    const encoded = { __geo: 'panda.mesh', data: mesh.encode() }
    const [[convertedMesh]] = run('nodexformc', convertId, [[encoded]])
    const cage = module.CommonObject.decode(convertedMesh.data)
    try { assert(cage instanceof module.PNurbs); assert.equal(cage.faceCount, 1) } finally { cage.delete() }
    const closest = (p) => run('nodesurfacec', 'a559fee2-4b76-4370-8042-c7440cd75049', [[p], [encoded]])
    const facePoint=closest(point(1,1,5))
    assert.equal(facePoint[0][0].__geo,'panda.point')
    facePoint[0][0].data.forEach((value,index)=>assert(Math.abs(value-[1,1,0][index])<1e-12))
    assert.deepEqual(facePoint[1],[0])
    assert.equal(facePoint.length,3,'Original Mesh Closest Point includes its typed MeshPoint output')
    assert.equal(facePoint[2][0].__geo,'panda.meshpoint')
    facePoint[2][0].data.forEach((value,index)=>assert(Math.abs(value-[0,5/12,1/3,1/4,0][index])<1e-12))
    const vertexPoint=closest(point(-2,-3,0))
    assert.deepEqual(vertexPoint.slice(0,2),[[point(0,0,0)],[0]])
    assert.deepEqual(vertexPoint[2],[{__geo:'panda.meshpoint',data:[0,1,0,0,0]}])
  } finally { mesh.delete() }
  const surface = new module.PlaneSurface(module.Plane.worldXY(), [0, 10], [0, 20])
  try {
    const values = run('nodesurfacec', '4a9e9a8e-0943-4438-b360-129c30f2bb0f', [[point(3, 4, 5)], [{ __geo: 'panda.surface', data: surface.encode() }]])
    values[0][0].data.forEach((v, i) => assert(Math.abs(v - [3, 4, 0][i]) < 1e-5))
    assert(Math.abs(values[2][0] - 5) < 1e-5)
  } finally { surface.delete() }
  const bounds = new module.BoundingBox([0, 0, 0], [10, 10, 10])
  const solid = module.Brep.createFromBoundingBox(bounds)
  try {
    const encoded = { __geo: 'panda.brep', data: solid.encode() }
    const relation = p => run('nodesurfacec', '2ba64356-be21-4c12-bbd4-ced54f04c8ef', [[encoded], [p]])
    // Keep this unresolved kernel case visible. Factories and selected-result
    // smoke tests must not turn an explicit unsupported result into parity.
    const insideEntry=manifests.find(m=>m.id==='nodesurfacec').nodes.find(n=>n.id==='2ba64356-be21-4c12-bbd4-ced54f04c8ef')
    const inside=global.PandaUIPackageExecution.execute(module,{...insideEntry.execution,inputs:[[encoded],[point(5,5,5)]].map(tree)})
    const insideErrors=inside.runtimeMessages?.errors||[]
    if(insideErrors.length){
      assert.equal(insideErrors.length,1)
      assert.match(insideErrors[0],/Shared native Brep\.IsPointInside.*reference implementation pending/)
      assert(flat(inside).every(values=>values.length===0),'Pending containment returns no geometric answer')
      pending.push('Brep containment center: reference implementation pending')
    }else assert.deepEqual(flat(inside),[[0]])
    assert.deepEqual(relation(point(20, 5, 5)), [[2]])
  } finally { solid.delete(); bounds.delete() }
  const moved = run('nodexformc', 'e9eb1dcf-92f6-4d4d-84ae-96222d60f56b', [[point(1, 2, 3)], [{ __geo: 'panda.vector', data: [5, 6, 7] }]])
  assert.deepEqual(moved[0], [point(6, 8, 10)])
  const triangulated = run('nodetrianglec', '1eb4f6ff-3547-4184-bead-1b01e7cfd668', [[point(0, 0, 0), point(3, 0, 0), point(0, 4, 0)], [plane]])
  assert.equal(triangulated[0][0].__geo, 'panda.mesh')
  assert.equal(triangulated[0][0].preview.indices.length, 3)
  const complexManifest = manifests.find(m => m.id === 'nodemathc')
  const create = complexManifest.nodes.find(n => n.id === '63d12974-2915-4ccf-ac26-5d566c3bac92')
  const complex = run('nodemathc', create.id, [[3], [4]])[0][0]
  assert(complex.__kuka?.recipe, 'Typed native values preserve a serializable recipe')
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(complex)))
  await testResidentGeometry(module, manifests)
  pending.forEach(message=>console.log('PENDING '+message))
  console.log('PASS ' + count + ' native factories/port contracts and selected numerical results across all seven node packages; '+pending.length+' explicit pending kernel case(s).')
}
function testPNurbsCylinder (runtime, manifests, tree, flat) {
  const nodes = manifests.find(m => m.id === 'nodexformc').nodes
  const frame = { __geo: 'panda.plane', data: [3,5,7, 0,1,0, 0,0,1] }
  const node = nodes.find(n => n.id === 'b1b26a5c-719b-4337-8780-d7baafa4ad02')
  assert.equal(node.inputs[2].optional, true)
  const solve = values => global.PandaUIPackageExecution.execute(runtime, {
    ...node.execution, inputs: values.map(value => value == null ? null : tree([value]))
  })
  // Cage radii from the reference primitive constructor with limit radius 2.
  for (const [around, cageRadius] of [[4,3], [5,2.5985083759092058], [8,2.2163883751087758]]) {
    const result = solve([frame, 2, 6, around, 3])
    assert.deepEqual(result.runtimeMessages.errors, [])
    const surface = runtime.CommonObject.decode(JSON.parse(JSON.stringify(flat(result)[0][0].data)))
    try {
      assert(surface instanceof runtime.PNurbs)
      assert.equal(surface.isSolid, false)
      assert.equal(surface.faceCount, around * 3)
      assert.equal(surface.edgeCount, around * 7)
      const cage = runtime.nodecSubDControlPoints(surface)
      assert.equal(cage.points.length, around * 4)
      for (let level = 0; level <= 3; level++) for (let i = 0; i < around; i++) {
        const angle = i * 2 * Math.PI / around
        const expected = [3 + 2 * level, 5 + cageRadius * Math.cos(angle), 7 + cageRadius * Math.sin(angle)]
        const point = cage.points[level * around + i]
        assert(expected.every((v, axis) => Math.abs(v - point[axis]) < 1e-12))
      }
      const smooth = runtime.nodecSubDDisplayMesh(surface, true, 2)
      try {
        const vertices = smooth.vertices()
        try { assert(vertices.count > cage.points.length) } finally { vertices.delete() }
      } finally { smooth.delete() }
    } finally { surface.delete() }
  }
  const implicit = solve([null, 3, null, null, null])
  assert.deepEqual(implicit.runtimeMessages.errors, [])
  const surface = runtime.CommonObject.decode(flat(implicit)[0][0].data)
  try {
    assert.equal(surface.faceCount, 16)
    assert.equal(Math.max(...runtime.nodecSubDControlPoints(surface).points.map(p => p[2])), 6)
    const model = new runtime.File3dm(), table = model.objects(), attr = new runtime.ObjectAttributes()
    // ObjectTable.delete(id) edits the model. Use the embind handle destructor.
    const releaseTable = model.delete
    let reopened
    try {
      table.add(surface, attr)
      reopened = runtime.File3dm.fromByteArray(model.toByteArray())
    } finally { attr.delete(); releaseTable.call(table); model.delete() }
    const objects = reopened.objects(), object = objects.get(0), geometry = object.geometry()
    try {
      assert(geometry instanceof runtime.PNurbs)
      const source = runtime.nodecSubDControlPoints(geometry)
      const axial = source.edges.findIndex(([a,b]) => source.points[a][2] !== source.points[b][2])
      assert(axial >= 0)
      const slide = nodes.find(n => n.id === '5499b531-c954-4d1d-9ab2-c8e4e54c8832')
      const bottom = source.edges.findIndex(([a,b]) => source.points[a][2] === 0 && source.points[b][2] === 0)
      const slid = global.PandaUIPackageExecution.execute(runtime, {
        ...slide.execution, inputs: [tree([{ __geo: 'panda.geometry', data: geometry.encode() }]), tree([source.edgeIds[bottom]]), tree([0.25]), tree([false]), tree([0])]
      })
      assert.deepEqual(slid.runtimeMessages.errors, [])
      const moved = runtime.CommonObject.decode(flat(slid)[0][0].data)
      try {
        assert(moved instanceof runtime.PNurbs)
        const after = runtime.nodecSubDControlPoints(moved)
        assert.deepEqual(after.edgeIds,source.edgeIds)
        assert.deepEqual(after.points,source.points.map(([x,y,z],i) => [x,y,z-(source.edges[bottom].includes(i)?0.25:0)]))
        assert.equal(moved.withSlidCylinderEdges([source.edgeIds[bottom],999999],false,1,1),null)
        assert.deepEqual(runtime.nodecSubDControlPoints(geometry).points,source.points)
      } finally { moved.delete() }
      const crease = nodes.find(n => n.id === 'fb6bc9e0-96f4-458f-940f-016c33b9be08')
      const result = global.PandaUIPackageExecution.execute(runtime, {
        ...crease.execution, inputs: [tree([{ __geo: 'panda.geometry', data: geometry.encode() }]), tree([source.edgeIds[axial]])]
      })
      assert.deepEqual(result.runtimeMessages.errors, [])
      const edited = runtime.CommonObject.decode(flat(result)[0][0].data), edges = edited.edges(), edge = edges.get(source.edgeIds[axial])
      try { assert(edge.isCrease) } finally { edge.delete(); edges.delete(); edited.delete() }
    } finally { geometry.delete(); object.delete(); releaseTable.call(objects); reopened.delete() }
  } finally { surface.delete() }
  for (const invalid of [[-1,6,8,3], [2,0,8,3], [2,6,3,3], [2,6,8,65]]) {
    assert(solve([frame, ...invalid]).runtimeMessages.errors.length > 0)
  }
}

function testPNurbsConeControlPoints (runtime, manifests, tree, flat) {
  const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === 'b1b26a5c-719b-4337-8780-d7baafa4ad03')
  const result = global.PandaUIPackageExecution.execute(runtime, {
    ...node.execution,
    inputs: [[{ __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] }], [2], [6], [5], [3]].map(tree)
  })
  assert.deepEqual(result.runtimeMessages.errors, [])
  const source = runtime.CommonObject.decode(flat(result)[0][0].data)
  try {
    const before = controlPoints.read(runtime, source)
    assert.equal(before.container, 'pnurbs-ring')
    assert.equal(before.countU, 6)
    assert.equal(before.countV, 5)
    const wire = controlPoints.read(runtime, source, false, true)
    assert(!wire.edgeIds.includes(15))
    assert.deepEqual(wire.edges[wire.edgeIds.indexOf(22)], [15,25])
    for (const amount of [-0.25,0.25]) {
      const edit = runtime.nodecPNurbsSlideEdges(source,[22],false,amount,1)
      try {
        const after = controlPoints.read(runtime,edit)
        for (const i of [20,25]) {
          assert(after.points[i].every((x,j) => Math.abs(x-before.points[i][j]-(j===0?0.25:0))<1e-12))
        }
        assert.deepEqual(after.weights,before.weights)
      } finally { edit.delete() }
    }
    const tipIndex = 27
    assert.deepEqual(before.points.slice(25), Array.from({ length: 5 }, () => [0, 0, 6]))
    const moved = before.points[tipIndex].slice()
    moved[0] += 0.25
    const edited = controlPoints.set(runtime, source, { indices: [tipIndex], positions: moved, weights: [1.5] })
    const reopened = runtime.CommonObject.decode(edited.geometry)
    try {
      const after = controlPoints.read(runtime, reopened)
      assert.deepEqual(after.points, before.points.map((point, i) => i === tipIndex ? moved : point))
      const model = new runtime.File3dm(), table = model.objects(), attr = new runtime.ObjectAttributes()
      let restored
      try {
        table.add(reopened, attr)
        restored = runtime.File3dm.fromByteArray(model.toByteArray())
      } finally { attr.delete(); releaseClassHandle(table); model.delete() }
      const objects = restored.objects(), object = objects.get(0), geometry = object.geometry()
      try {
        const persisted = controlPoints.read(runtime, geometry)
        assert.equal(persisted.container, 'pnurbs-ring')
        assert.deepEqual(persisted.points, after.points)
        assert.equal(persisted.weights[tipIndex], 1.5)
      } finally { geometry.delete(); object.delete(); releaseClassHandle(objects); restored.delete() }
    } finally { reopened.delete() }
  } finally { source.delete() }
}

function testPNurbsPlaneSymmetry (runtime, run, plane, manifests, tree) {
  const planeId = 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042'
  const weightId = '354b20e6-7d3e-4d78-a520-0648380cf719'
  const solve = (id, inputs) => run('nodexformc', id, inputs)[0][0]
  const make = (frame, x, y, u = 2, v = 2) => [[frame],[2],[u],[v],[false],[x],[y]]
  const off = '2df55761-38ef-4e16-b0db-419fcbab7052'
  const plain = solve(planeId,make(plane,false,false))
  const unchanged = solve(off,[[plain]])
  const original = runtime.CommonObject.decode(plain.data), copy = runtime.CommonObject.decode(unchanged.data)
  try {
    assert.equal(runtime.nodecPNurbsRemoveSymmetry(original),null)
    assert.deepEqual(runtime.nodecPNurbsControlPoints(copy).points,runtime.nodecPNurbsControlPoints(original).points)
  } finally { copy.delete(); original.delete() }
  const offNode = manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===off)
  const invalid = global.PandaUIPackageExecution.execute(runtime,{...offNode.execution,
    inputs:[tree([{__geo:'panda.line',data:[0,0,0,1,1,1]}])]})
  assert(invalid.runtimeMessages.errors.length)
  const close = (actual, expected) => assert(Math.hypot(...actual.map((n,i) => n-expected[i])) < 1e-12,
    'expected ' + expected + ', got ' + actual)
  const discoveryId = '889f268e-d32f-43c3-a12e-b92f9c5341a7'
  const discovery = manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===discoveryId)
  const box = solve('b1b26a5c-719b-4337-8780-d7baafa4ad01',[[plane],[2],[3],[3],[3]])
  for (const [selection,expected] of [
    [[50],[43,68,79]], [[50,41],[23,32,43,57,68,79,98]]
  ]) {
    const refined = solve('101cb5b2-014f-5313-85ac-299cc10bddd5',[[box],selection])
    const source = runtime.CommonObject.decode(refined.data)
    const display = shape => runtime.nodecEdgePreview(shape,.01,.1).positions
    try {
      const baseline = display(source)
      const faces = controlPoints.read(runtime,source,true).faces
      for (const {id} of faces) {
        if (id===4) continue
        const result = global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,
          inputs:[tree([refined]),null,null,null,null,null,null,tree([4]),tree([id])]})
        assert.equal(!result.runtimeMessages.errors.length,expected.includes(id),'dyadic radial pair '+[selection,4,id])
        if (!expected.includes(id)) continue
        const net = runtime.CommonObject.decode(result.outputs[0].path0[1][0].data)
        try {
          const lines = display(net)
          assert.equal(lines.length,baseline.length)
          assert(lines.every((x,i)=>Math.abs(x-baseline[i])<1e-5))
          const grip = controlPoints.read(runtime,net,true).points[0]
          const point = grip.map((v,i)=>v+(i===2?.3:0))
          const edited = controlPoints.set(runtime,net,{updates:[{index:0,point,weight:2.5}]})
          const copies = id===79 || id===68 ? 4:2
          assert.equal(edited.controlPoints.weights.filter(w=>w===2.5).length,copies)
          if (id!==43) continue
          const moved = runtime.CommonObject.decode(edited.geometry)
          const file=new runtime.File3dm(),table=file.objects(),attrs=new runtime.ObjectAttributes()
          try {
            const after=display(moved)
            assert(after.some((x,i)=>Math.abs(x-lines[i])>.01))
            table.add(moved,attrs)
            const reopened=runtime.File3dm.fromByteArray(file.toByteArray()), objects=reopened.objects()
            const record=objects.get(0), stored=record.geometry()
            try {
              assert.deepEqual(display(stored),after)
              const update={updates:[{index:0,point,weight:3}]}
              assert.equal(controlPoints.set(runtime,stored,update).controlPoints.weights.filter(w=>w===3).length,copies)
              const pieces=runtime.nodecPNurbsReleaseCageMirror(stored)
              assert.equal(pieces.length,1)
              const released=runtime.CommonObject.decode(pieces[0])
              try {
                assert.deepEqual(display(released),after)
                assert.equal(controlPoints.set(runtime,released,update).controlPoints.weights.filter(w=>w===3).length,1)
              } finally { released.delete() }
            } finally { stored.delete(); record.delete(); releaseClassHandle(objects); reopened.delete() }
          } finally { attrs.delete(); releaseClassHandle(table); file.delete(); moved.delete() }
        } finally { net.delete() }
      }
    } finally { source.delete() }
  }
  for (const capped of [false,true]) for (const sides of [3,4,5,6,8]) for (const skew of [0,0.1]) {
    const mesh=new runtime.Mesh(), vertices=mesh.vertices(), quads=mesh.faces()
    for (let z=0;z<3;++z) for (let i=0;i<sides;++i) {
      const a=2*Math.PI*i/sides
      vertices.add(5+2*Math.cos(a)+(z===0 && i===0?skew:0),3+2*Math.sin(a),z)
    }
    for (let row=0;row<2;++row) for (let i=0;i<sides;++i) {
      const a=row*sides+i,b=row*sides+(i+1)%sides
      quads.addQuadFace(a,b,b+sides,a+sides)
    }
    if (capped) for (const top of [false,true]) {
      const ring=Array.from({length:sides},(_,i)=>top?2*sides+i:sides-1-i)
      if (sides===4) quads.addQuadFace(...ring)
      else {
        const indices=[]
        for (let j=1;j+1<sides;++j) {
          indices.push(quads.count)
          quads.addTriFace(ring[0],ring[j],ring[j+1])
        }
        if (sides>3) mesh.addNgon(ring,indices)
      }
    }
    const source=runtime.nodecSubDFromMesh(mesh)
    try {
      assert.equal(source.faceCount,capped?2*sides+2:2*sides,'prism '+[capped,sides])
      const topology=controlPoints.read(runtime,source,true), ids=[]
      for (const face of topology.faces) {
        const pts=face.corners.map(i=>topology.points[i])
        const [x,y,z]=[0,1,2].map(d=>pts.reduce((s,p)=>s+p[d],0)/pts.length)
        const side=(Math.floor(Math.atan2(y-3,x-5)*sides/(2*Math.PI))+sides)%sides
        const slot=z===0?2*sides:z===2?2*sides+1:Math.floor(z)*sides+side
        ids[slot]=face.id
      }
      const packet={__geo:'panda.geometry',data:source.encode()}
      if (!capped && !skew) {
        if (sides===4) {
          // On this tube both circumferential rays reach the same opposite grip.
          // The fan at grip 4 retains one outer contribution, the fan at grip 5 neither.
          for (const [index,v,expected,afterFlip] of [
            [4,3.5625,[6.165907936332976,3.836346199417778,.9999819120474662],[6.165907936332976,2.163653800582222,.9999819120474662]],
            [4,.4375,[6.160028339227354,2.1652070291638124,1.0000180543603145],[6.160028339227354,3.8347929708361876,1.0000180543603145]],
            [5,3.4375,[5.836346199417777,4.165907936332976,1.0000180879525336],[5.819173177083332,1.9936523437500007,1.0]]
          ]) {
            const [[creased]]=run('nodexformc','fb6bc9e0-96f4-458f-940f-016c33b9be08',
              [[packet],[],[topology.vertexIds[index]]])
            const stored=runtime.CommonObject.decode(creased.data)
            const flipped=stored.withReversedOrientation()
            const reopened=runtime.CommonObject.decode(flipped.encode())
            const twice=reopened.withReversedOrientation()
            try {
              for (const [net,point] of [[stored,expected],[reopened,afterFlip],[twice,expected]]) {
                const brep=runtime.nodecPNurbsToNurbs(net), faces=brep.faces(), face=faces.get(0)
                try { close(face.pointAt(1,v),point) }
                finally { face.delete(); faces.delete(); brep.delete() }
              }
            } finally { twice.delete(); reopened.delete(); flipped.delete(); stored.delete() }
          }
        }
        if (sides===6) {
          // Mesh vertices use float storage. Restore the analytic cage in double precision.
          const updates=topology.points.map((_,index)=>{
            const a=2*Math.PI*(index%sides)/sides
            return {index,point:[5+2*Math.cos(a),3+2*Math.sin(a),Math.floor(index/sides)]}
          })
          const exact=controlPoints.set(runtime,source,{updates}).geometry
          const [[creased]]=run('nodexformc','fb6bc9e0-96f4-458f-940f-016c33b9be08',
            [[{...packet,data:exact}],[],[topology.vertexIds[sides]]])
          const restored=runtime.CommonObject.decode(creased.data)
          const brep=runtime.nodecPNurbsToNurbs(restored), faces=brep.faces(), face=faces.get(0)
          try {
            // Single-grip reference samples near both clamped ends and across the periodic seam.
            close(face.pointAt(.6875,0),[6.805695485938594,2.9998876684779714,.6875605436111425])
            close(face.pointAt(1.25,.25),[6.7242976894801485,2.556595343314027,1.2498796529248433])
            close(face.pointAt(.75,5.75),[6.724297689480148,3.4434046566859733,.7501203470751566])
          } finally { face.delete(); faces.delete(); brep.delete(); restored.delete() }
        }
        for (const weighted of [false, true]) {
          const updates = topology.points.map((point,index) => ({index, point, weight:1+(index%7)/10}))
          const archive = weighted ? controlPoints.set(runtime,source,{updates}).geometry : packet.data
          const stored = runtime.CommonObject.decode(archive)
          const brep = runtime.nodecPNurbsToNurbs(stored), faces = brep.faces(), patch = faces.get(0)
          try {
            assert.equal(faces.count, 1)
            assert.deepEqual(patch.domain(0), [0,2])
            assert.deepEqual(patch.domain(1), [0,sides])
            for (let v=0; v<=sides; ++v) {
              const sum = [0,0,0]
              let mass = 0
              for (let row=0; row<3; ++row) for (let dv=-1; dv<=1; ++dv) {
                const id = row*sides + ((2*sides-v-dv)%sides)
                const w = (row===1 ? 4 : 1)*(dv===0 ? 4 : 1)*(weighted ? updates[id].weight : 1)
                mass += w
                for (let d=0; d<3; ++d) sum[d] += topology.points[id][d]*w
              }
              close(patch.pointAt(1,v), sum.map(x => x/mass))
            }
          } finally { patch.delete(); faces.delete(); brep.delete(); stored.delete() }
        }
      }
      if (!capped && sides===4 && !skew) for (const selection of [[1],[1,3],[1,2,3,4]]) {
        const patch=source.withFacesSubdividedExact(selection)
        try {
          const faceCount=controlPoints.read(runtime,patch,true).faces.length
          for (let mate=2;mate<=faceCount;++mate) {
            const res=global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,
              inputs:[tree([{__geo:'panda.surface',data:patch.encode()}]),null,null,null,null,null,null,tree([1]),tree([mate])]})
            const valid=selection.length===2?mate===3:selection.length===4 && mate<=4
            assert.equal(!res.runtimeMessages.errors.length,valid,'adaptive '+[selection,mate,res.runtimeMessages.errors])
            if (!valid) continue
            const output=res.outputs[0].path0[1][0], smooth=runtime.CommonObject.decode(output.data)
            try {
              const cp=controlPoints.read(runtime,smooth)
              const point=cp.points[0].map((v,d)=>v+(d===2?0.3:0))
              const changed=controlPoints.set(runtime,smooth,{updates:[{index:0,point,weight:2.5}]})
              assert.equal(changed.controlPoints.weights.filter(w=>w===2.5).length,mate===3?2:4)
              if (selection.length===4 && mate===2) {
                const seed=solve(planeId,[[plane],[1],[1],[1],[false]])
                const duplicate=solve('82952dbc-45d8-41d8-82af-b7093d4b6f03',[[seed],[output],[mate]])
                const repeated=runtime.CommonObject.decode(duplicate.data)
                try { assert.equal(repeated.faceCount,4); assert.equal(repeated.vertexCount,16) }
                finally { repeated.delete() }
                const sample=(s,u,v)=>s.pointAt(s.domain(0)[0]+u*(s.domain(0)[1]-s.domain(0)[0]),
                  s.domain(1)[0]+v*(s.domain(1)[1]-s.domain(1)[0]))
                const edited=runtime.CommonObject.decode(changed.geometry)
                const file=new runtime.File3dm(),table=file.objects(),attrs=new runtime.ObjectAttributes()
                try {
                  let displacement=0
                  for (const u of [0.13,0.37,0.65,0.88]) for (const v of [0.01,0.23,0.71]) {
                    close(sample(smooth,u,v),sample(patch,u,v))
                    const q=sample(edited,u,v)
                    displacement=Math.max(displacement,Math.hypot(...sample(smooth,u,v).map((p,i)=>p-q[i])))
                  }
                  assert(displacement>0.01)
                  table.add(edited,attrs)
                  const reopened=runtime.File3dm.fromByteArray(file.toByteArray()),objs=reopened.objects()
                  const obj=objs.get(0),stored=obj.geometry()
                  try {
                    const other=controlPoints.set(runtime,stored,{updates:[{index:0,point,weight:3}]})
                    assert.equal(other.controlPoints.weights.filter(w=>w===3).length,4)
                    close(sample(stored,0.37,0.23),sample(edited,0.37,0.23))
                  } finally { stored.delete(); obj.delete(); releaseClassHandle(objs); reopened.delete() }
                } finally { attrs.delete(); releaseClassHandle(table); file.delete(); edited.delete() }
              }
              const released=solve(off,[[output]])
              const plain=runtime.CommonObject.decode(released.data)
              try {
                const single=controlPoints.set(runtime,plain,{updates:[{index:0,point,weight:2.5}]})
                assert.equal(single.controlPoints.weights.filter(w=>w===2.5).length,1)
              } finally { plain.delete() }
            } finally { smooth.delete() }
          }
        } finally { patch.delete() }
      }
      for (let j=1;j<source.faceCount;++j) {
        const res=global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,
          inputs:[tree([packet]),null,null,null,null,null,null,tree([ids[0]]),tree([ids[j]])]})
        const across=j>=sides, step=Math.min(j,sides-j)
        const valid=across?j>sides && j<2*sides:(capped?step===1:sides%step===0)
        const label='radial discovery '+[capped,sides,skew,j]
        assert.equal(!res.runtimeMessages.errors.length,valid,label)
        if (!valid) continue
        const net=runtime.CommonObject.decode(res.outputs[0].path0[1][0].data)
        try {
          const grips=controlPoints.read(runtime,net)
          assert.equal(grips.points.length,3*sides,label)
          const edited=controlPoints.set(runtime,net,{updates:[{index:0,point:[7+skew,3,0.3],weight:2.5}]})
          const moved=Array.from(edited.controlPoints.weights,(w,i)=>w===2.5?i:-1).filter(i=>i>=0)
          const expected=across?[0,2*sides+(j-sides+1)%sides]:Array.from({length:sides/step},(_,i)=>step*i)
          assert.deepEqual(moved,expected,label)
          if (!capped && !skew && j===1) {
            const ring = Array.from(grips.vertexIds).slice(sides,2*sides)
            const [[folded]] = run('nodexformc','fb6bc9e0-96f4-458f-940f-016c33b9be08',
              [[res.outputs[0].path0[1][0]],[],[ring[0],ring[0]]])
            const restored = runtime.CommonObject.decode(folded.data)
            const brep = runtime.nodecPNurbsToNurbs(restored), faces = brep.faces(), face = faces.get(0)
            try {
              assert.deepEqual(restored.bandGripCreases().markedIndices.slice().sort((a,b)=>a-b),ring)
              const flipped = restored.withReversedOrientation()
              const reopenedFlip = runtime.CommonObject.decode(flipped.encode())
              try {
                assert.deepEqual(reopenedFlip.bandGripCreases().markedIndices.slice().sort((a,b)=>a-b),ring)
                const edit = controlPoints.set(runtime,reopenedFlip,{updates:[{index:sides,point:[7,3,1.5],weight:2}]})
                assert.equal(edit.controlPoints.weights.filter(w=>w===2).length,sides)
                const uncreased = reopenedFlip.withBandGripCreases([ring[1]],false)
                try { assert.deepEqual(uncreased.bandGripCreases().markedIndices,[]) } finally { uncreased.delete() }
              } finally { reopenedFlip.delete(); flipped.delete() }
              assert.equal(faces.count,1)
              for (let sector=0; sector<=sides; ++sector) {
                close(face.pointAt(1,sector),grips.points[sides+(sides-sector)%sides])
              }
              if (sides===3) {
                // Mapped Brep region away from a grip. Input mesh coordinates have float precision.
                const expected=[6.129467913717333,2.707930319569518,.72]
                const point=face.pointAt(.72,.17)
                assert(Math.hypot(...point.map((x,i)=>x-expected[i]))<2e-7)
              }
              const wires = runtime.nodecEdgePreview(restored,.01,.1)
              assert.deepEqual(Array.from(wires.edgeRanges).filter((_,i)=>i%2===0),Array.from(grips.edgeIds))
              const mesh = runtime.nodecPNurbsEvaluatedMesh(restored,1,.01)
              assert(mesh && mesh.isValid)
              mesh.delete()
              const weighted = controlPoints.set(runtime,restored,{updates:[{index:sides,point:[7,3,1.5],weight:2}]})
              assert.equal(weighted.controlPoints.weights.filter(w=>w===2).length,sides)
              const [[plain]] = run('nodexformc','b9a2dcf8-9edb-42d2-b0f9-fd4ffb87ae85',
                [[{...folded,data:weighted.geometry}],[],[ring[1]]])
              const released = runtime.CommonObject.decode(plain.data)
              try { assert.deepEqual(released.bandGripCreases().markedIndices,[]) } finally { released.delete() }
            } finally { face.delete(); faces.delete(); brep.delete(); restored.delete() }
          }
          if (!capped && sides===4 && !skew && j===1) {
            // Three horizontal rings and two sets of vertical edges. Every
            // seed in the reference prism edits all four edges of its group.
            const groups = new Map()
            for (const face of topology.faces) {
              face.edgeIds.forEach((id, k) => {
                const za = topology.points[face.corners[k]][2]
                const zb = topology.points[face.corners[(k+1)%face.corners.length]][2]
                const key = Math.min(za, zb) + ':' + Math.max(za, zb)
                if (!groups.has(key)) groups.set(key, new Set())
                groups.get(key).add(id)
              })
            }
            assert.equal(groups.size, 5)
            for (const group of groups.values()) {
              assert.equal(group.size, 4)
              for (const seed of group) {
                const change = net.editEdgeCreases([seed, seed], true)
                assert.equal(change.changed, 4)
                const restored = runtime.CommonObject.decode(change.geometry)
                try {
                  const weighted = controlPoints.set(runtime, restored, { updates: [{ index:0, weight:3, point:grips.points[0] }] })
                  assert.equal(weighted.controlPoints.weights.filter(w => w === 3).length, 4)
                  for (const other of groups.values()) for (const id of other) {
                    assert.equal(restored.editEdgeCreases([id], false).changed, other === group ? 4 : 0)
                  }
                } finally { restored.delete() }
              }
            }
          }
          if (capped && !skew && j===1) {
            const seed=solve(planeId,[[{...plane,data:[10.5,3.5,0,...plane.data.slice(3)]}],[1],[1],[1],[false]])
            const donor=res.outputs[0].path0[1][0]
            for (const [slot,root] of ids.entries()) {
              const out=solve('82952dbc-45d8-41d8-82af-b7093d4b6f03',[[seed],[donor],[root]])
              const repeated=runtime.CommonObject.decode(out.data)
              try {
                const p=controlPoints.read(runtime,repeated).points[0]
                const angle=slot<2*sides?-2*Math.PI*(slot%sides)/sides:0
                assert(Math.hypot(p[0]-5-5*Math.cos(angle),p[1]-3-5*Math.sin(angle),p[2])<1e-6,
                  'root sector '+[sides,slot,p])
              } finally { repeated.delete() }
            }
          }
          if (sides===4 && skew && j===1) {
            assert(Math.abs(grips.points[1][0]-5.008333333)<1e-6)
            assert(Math.abs(grips.points[1][1]-5.091666667)<1e-6)
            const file=new runtime.File3dm(), table=file.objects(), attrs=new runtime.ObjectAttributes()
            try {
              table.add(net,attrs)
              const restored=runtime.File3dm.fromByteArray(file.toByteArray()), objects=restored.objects()
              const record=objects.get(0), saved=record.geometry()
              try {
                const change=controlPoints.set(runtime,saved,{updates:[{index:1,point:[5,6,0.5],weight:3}]})
                assert.equal(change.controlPoints.weights.filter(w=>w===3).length,4)
                assert.equal(change.controlPoints.points.filter(p=>Math.abs(p[2]-0.5)<1e-8).length,4)
              } finally { saved.delete(); record.delete(); releaseClassHandle(objects); restored.delete() }
            } finally { attrs.delete(); releaseClassHandle(table); file.delete() }
          }
        } finally { net.delete() }
      }
    } finally { source.delete(); quads.delete(); vertices.delete(); mesh.delete() }
  }
  const yz={__geo:'panda.plane',data:[0,0,0,0,1,0,0,0,1]}
  const square=x=>solve(planeId,[[{...plane,data:[x+0.5,0.5,0,...plane.data.slice(3)]}],[1],[1],[1],[false]])
  const donorSeed=square(0), repeatSeed=square(2)
  for (const count of [1,2,3,4]) for (const horizontal of [false,true]) {
    const mesh=new runtime.Mesh(), vs=mesh.vertices(), fs=mesh.faces()
    for (let k=0;k<count;++k) {
      for (let i=0;i<12;++i) {
        const a=i%4*Math.PI/2
        vs.add(5+(horizontal?8*k:0)+2*Math.cos(a),3+2*Math.sin(a),Math.floor(i/4)+(horizontal?0:5*k))
      }
      for (let i=0;i<8;++i) {
        const a=12*k+i,b=12*k+i-i%4+(i+1)%4
        fs.addQuadFace(a,b,b+4,a+4)
      }
    }
    const shape=runtime.nodecSubDFromMesh(mesh)
    try {
      const packet={__geo:'panda.geometry',data:shape.encode()}
      const original=controlPoints.read(runtime,shape).points
      for (const j of [1,2,3,5,8,9,10,16,17].filter(i=>i<8*count)) {
        const res=global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,
          inputs:[tree([packet]),null,null,null,null,null,null,tree([1]),tree([j+1])]})
        if (j>=8) { assert(res.runtimeMessages.errors.length); continue }
        assert.deepEqual(res.runtimeMessages.errors,[])
        const donor=res.outputs[0].path0[1][0], net=runtime.CommonObject.decode(donor.data)
        try {
          const before=controlPoints.read(runtime,net).points
          assert.deepEqual(before.slice(12),original.slice(12))
          const update=index=>({index,point:before[index].map((v,d)=>v+(d===2?0.3:0)),weight:2})
          const updates=Array.from({length:count},(_,k)=>update(k*12))
          const after=controlPoints.set(runtime,net,{updates}).controlPoints
          const expected=(j===5?[0,10]:j===2?[0,2]:[0,1,2,3]).concat(updates.slice(1).map(u=>u.index))
          assert.deepEqual(Array.from(after.weights,(w,i)=>w===2?i:-1).filter(i=>i>=0),expected)
          for (const u of updates.slice(1)) close(after.points[u.index],u.point)
          if (j===1) close(before[1],original[1])
          if (count===2 && j===1) {
            const file=new runtime.File3dm(), table=file.objects(), attrs=new runtime.ObjectAttributes()
            try {
              table.add(net,attrs)
              const doc=runtime.File3dm.fromByteArray(file.toByteArray()), objects=doc.objects()
              const record=objects.get(0), stored=record.geometry()
              try {
                const independent=controlPoints.set(runtime,stored,{updates:[update(12)]}).controlPoints
                assert.equal(independent.weights.filter(w=>w===2).length,1)
                const output=solve('82952dbc-45d8-41d8-82af-b7093d4b6f03',[[repeatSeed],[{...donor,data:stored.encode()}],[9]])
                const repeat=runtime.CommonObject.decode(output.data)
                try { close(controlPoints.read(runtime,repeat).points[0],[2,0,0]) }
                finally { repeat.delete() }
              } finally { stored.delete(); record.delete(); releaseClassHandle(objects); doc.delete() }
            } finally { attrs.delete(); releaseClassHandle(table); file.delete() }
          }
        } finally { net.delete() }
      }
    } finally { shape.delete(); fs.delete(); vs.delete(); mesh.delete() }
  }
  const duplicateRecipe=manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id==='82952dbc-45d8-41d8-82af-b7093d4b6f03').execution
  const xz={__geo:'panda.plane',data:[0,0,0,1,0,0,0,0,1]}
  for (const sectors of [0,3]) {
    const donor=solve(discoveryId,[[donorSeed],[],[sectors?plane:yz],[false],[0.001],[sectors],[90]])
    const roots=sectors?[-1,1,2,3]:[-1,1,2]
    for (const radial of [false,true]) for (const weld of [false,true]) {
      const seed=solve(discoveryId,[[donorSeed],[],[radial?plane:xz],[weld],[0.001],[radial?4:0],[90]])
      for (const face of roots) {
        const result=global.PandaUIPackageExecution.execute(runtime,{...duplicateRecipe,
          inputs:[tree([seed]),tree([donor]),tree([face])]})
        assert.match(result.runtimeMessages.errors.join(' '),/Source already has symmetry/)
        assert(Object.values(result.outputs[0]).flatMap(b=>b[1]).every(v=>v==null),JSON.stringify(result.outputs[0]))
      }
      const released=run('nodexformc',off,[[seed]])[0]
      for (const part of released) {
        const fresh=solve(duplicateRecipe.nodeId,[[part],[donor],[-1]])
        assert(fresh.data)
      }
    }
  }
  const duplicateRadial=(donor,root)=>solve('82952dbc-45d8-41d8-82af-b7093d4b6f03',[[repeatSeed],[donor],[root]])
  const cornerShape=runtime.CommonObject.decode(repeatSeed.data)
  const cornerIndex=controlPoints.read(runtime,cornerShape).points.findIndex(p=>p[0]===2 && p[1]===0)
  cornerShape.delete()
  assert(cornerIndex>=0)
  for (const sectors of [3,4]) for (const step of [90,180,360]) for (const weld of [false,true]) {
    const donor=solve(discoveryId,[[donorSeed],[],[plane],[weld],[0.001],[sectors],[step]])
    const last=step===360 && weld?1:sectors
    for (const root of [-1,...Array.from({length:last},(_,i)=>i+1)]) {
      const shape=runtime.CommonObject.decode(duplicateRadial(donor,root).data)
      try {
        const cp=controlPoints.read(runtime,shape)
        assert.equal(cp.points.length,4*sectors)
        const edited=controlPoints.set(runtime,shape,{updates:[{index:cornerIndex,point:[
          cp.points[cornerIndex][0]+0.25,cp.points[cornerIndex][1],0.4]}]})
        for (let s=0;s<sectors;++s) {
          const index=s*4+cornerIndex
          const a=(s-Math.max(0,root-1))*step*Math.PI/180, b=s*step*Math.PI/180
          close(cp.points[index],[2*Math.cos(a),2*Math.sin(a),0])
          close(edited.controlPoints.points[index],[2*Math.cos(a)+0.25*Math.cos(b),2*Math.sin(a)+0.25*Math.sin(b),0.4])
        }
      } finally { shape.delete() }
    }
    if (sectors===4 && step===90 && weld) {
      const saved=runtime.CommonObject.decode(donor.data)
      const file=new runtime.File3dm(), table=file.objects(), attr=new runtime.ObjectAttributes()
      try {
        assert(saved.translate([5,0,0]))
        table.add(saved,attr)
        const doc=runtime.File3dm.fromByteArray(file.toByteArray()), objects=doc.objects()
        const record=objects.get(0), restored=record.geometry()
        try {
          const placed=runtime.CommonObject.decode(duplicateRadial({...donor,data:restored.encode()},2).data)
          try { close(controlPoints.read(runtime,placed).points[cornerIndex],[5,3,0]) }
          finally { placed.delete() }
        } finally { restored.delete(); record.delete(); releaseClassHandle(objects); doc.delete() }
      } finally { attr.delete(); releaseClassHandle(table); file.delete(); saved.delete() }
    }
  }
  for (const start of [0,2]) for (const step of [-90,90,180,360]) for (const weld of [false,true]) {
    const frame={...plane,data:[start+0.5,0.5,0,...plane.data.slice(3)]}
    const src=solve(planeId,[[frame],[1],[1],[1],[false]])
    const result=global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,
      inputs:[tree([src]),null,tree([plane]),tree([weld]),tree([0.001]),tree([4]),tree([step])]})
    const label='radial start='+start+' angle='+step+' weld='+weld
    assert.deepEqual(result.runtimeMessages.errors,[],label)
    const packet=result.outputs[0].path0[1][0],shape=runtime.CommonObject.decode(packet.data)
    try {
      const merged=weld && step===360, fixed=weld && start===0 && !merged
      const expected=merged?[4,4,1]:fixed?(Math.abs(step)===90?[9,12,4]:[13,16,4]):[16,16,4]
      assert.deepEqual([shape.vertexCount,shape.edgeCount,shape.faceCount],expected,label)
      const before=controlPoints.read(runtime,shape),corner=before.points.findIndex(p=>p[0]===start && p[1]===0)
      const after=controlPoints.set(runtime,shape,{updates:[{index:corner,point:[start+0.2,0,0.3],weight:2}]}).controlPoints
      const moved=after.points.filter(p=>Math.abs(p[2]-0.3)<1e-12)
      assert.equal(moved.length,merged||fixed?1:4,label)
      for (const [i,p] of moved.entries()) {
        const a=i*step*Math.PI/180,r=fixed?0:start+0.2
        close(p,[r*Math.cos(a),r*Math.sin(a),0.3])
      }
      assert.equal(Array.from(after.weights).filter(w=>w===2).length,moved.length)
      const released=run('nodexformc',off,[[packet]])[0]
      assert.equal(released.length,merged||fixed?1:4,label)
      if (start===2 && step===-90 && weld) {
        const file=new runtime.File3dm(), table=file.objects(), attrs=new runtime.ObjectAttributes()
        try {
          table.add(shape,attrs)
          const restored=runtime.File3dm.fromByteArray(file.toByteArray()), objects=restored.objects()
          const record=objects.get(0), saved=record.geometry()
          try {
            const index=before.points.findIndex(p=>Math.hypot(p[0],p[1]+2,p[2])<1e-12)
            assert(index>=0)
            const edit=controlPoints.set(runtime,saved,{updates:[{index,point:[0,-2.4,1]}]})
            const raised=edit.controlPoints.points.filter(p=>Math.abs(p[2]-1)<1e-12)
            assert.equal(raised.length,4)
            for (const p of [[2.4,0,1],[0,-2.4,1],[-2.4,0,1],[0,2.4,1]]) {
              assert(raised.some(q=>Math.hypot(...q.map((v,i)=>v-p[i]))<1e-12))
            }
          } finally { saved.delete(); record.delete(); releaseClassHandle(objects); restored.delete() }
        } finally { attrs.delete(); releaseClassHandle(table); file.delete() }
      }
    } finally { shape.delete() }
  }
  for (const [x,y,sectors,step,expected] of [
    [0.0008,0,4,90,9], [0.0012,0,4,90,16], [0.0006,0.0006,4,90,16],
    [0.0008,0,3,90,8], [0.001001,0,3,60,10], [2,0,3,180,12]
  ]) {
    const frame={...plane,data:[x+0.5,y+0.5,0,...plane.data.slice(3)]}
    const src=solve(planeId,[[frame],[1],[1],[1],[false]])
    const result=solve(discoveryId,[[src],[],[plane],[true],[0.001],[sectors],[step]])
    const shape=runtime.CommonObject.decode(result.data)
    try {
      const points=controlPoints.read(runtime,shape).points
      assert.equal(points.length,expected,'radial weld at '+[x,y,sectors,step])
      const has=(x,y)=>points.some(p=>Math.hypot(p[0]-x,p[1]-y,p[2])<1e-12)
      if (points.length<4*sectors) assert(has(0,0),'axis grip')
      if (expected===8 || expected===9) {
        assert(has(1+x/2,-x/2),'first sector seam')
        assert(has(-x/2,-1-x/2),'last sector seam')
      }
      if (expected===9) {
        const seed=runtime.CommonObject.decode(src.data)
        try {
          const index=controlPoints.read(runtime,seed).points.findIndex(p=>Math.hypot(p[0]-1-x,p[1])<1e-12)
          assert(index>=0)
          const edited=controlPoints.set(runtime,seed,{updates:[{index,point:[1+x,0,0],weight:2.5}]})
          const weighted={...src,data:edited.geometry}
          const radial=solve(discoveryId,[[weighted],[],[plane],[true],[0.001],[sectors],[step]])
          const net=runtime.CommonObject.decode(radial.data)
          try {
            const grips=controlPoints.read(runtime,net)
            assert.equal(grips.weights.filter(w=>w===1.75).length,4)
            assert(grips.points.some(p=>Math.hypot(p[0]-1-2.5*x/3.5,p[1]+x/3.5)<1e-12))
          } finally { net.delete() }
        } finally { seed.delete() }
      }
    } finally { shape.delete() }
  }
  for (const start of [1,0,0.0002,0.0008,-0.5,-2]) for (const weld of [false,true]) {
    const frame={...plane,data:[start+0.5,0.5,0,...plane.data.slice(3)]}
    const input=solve(planeId,[[frame],[1],[1],[1],[false]])
    const response=global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,
      inputs:[tree([input]),null,tree([yz]),tree([weld]),tree([0.001])]})
    assert.deepEqual(response.runtimeMessages.errors,[],'reflect start='+start+' weld='+weld)
    const reflected=response.outputs[0].path0[1][0]
    const shape=runtime.CommonObject.decode(reflected.data)
    try {
      const seam=weld && (start===0 || start===0.0002), overlap=weld && start===-0.5
      assert.deepEqual([shape.vertexCount,shape.edgeCount,shape.faceCount],seam?[6,7,2]:overlap?[4,4,1]:[8,8,2])
      const before=controlPoints.read(runtime,shape)
      const corner=before.points.findIndex(p=>Math.abs(p[0]-(seam?0:start))<1e-12 && Math.abs(p[1])<1e-12)
      assert(corner>=0)
      const after=controlPoints.set(runtime,shape,{updates:[{index:corner,point:[start+0.2,0,0.3],weight:2}]}).controlPoints
      const moved=after.points.filter(p=>Math.abs(p[2]-0.3)<1e-12)
      assert.equal(moved.length,seam?1:2)
      if (seam) close(moved[0],[0,0,0.3])
      else close(moved[0],[ -moved[1][0],moved[1][1],moved[1][2] ])
      const released=run('nodexformc',off,[[reflected]])[0]
      assert.equal(released.length,seam||overlap?1:2)
    } finally { shape.delete() }
  }
  const grid = new runtime.Mesh(), vertices = grid.vertices(), quads = grid.faces()
  try {
    for (let y=-1;y<=1;++y) for (let x=-1;x<=1;++x) vertices.add(x,y,0)
    for (const a of [0,1,3,4]) quads.addQuadFace(a,a+1,a+4,a+3)
    const cage = runtime.nodecSubDFromMesh(grid)
    try {
      const points = controlPoints.read(runtime,cage).points
      const index = (x,y) => points.findIndex(p=>p[0]===x && p[1]===y)
      const corner = index(-1,-1)
      const skew = controlPoints.set(runtime,cage,{indices:[corner],positions:[-1,-1,0.4]})
      const packet = {__geo:'panda.geometry',data:skew.geometry}
      const [lines,,,ids] = run('nodexformc','2183c4c6-b5b3-45d2-9261-2096c9357f92',[[packet]])
      assert.equal(ids.length,12)
      const centerSeeds=[0,1].map(d=>ids[lines.findIndex(l=>l.data[d]===0 && l.data[3+d]===0)])
      const duplicateId='82952dbc-45d8-41d8-82af-b7093d4b6f03'
      const originalGrid={...packet,data:cage.encode()}
      const checkTensorDonor=(target,mask,uSpans,discovered,firstAxis) => {
        for (let root=-1;root<=2*uSpans;++root) {
          if (root===0) continue
          const shape=runtime.CommonObject.decode(solve(duplicateId,[[originalGrid],[target],[root]]).data)
          try {
            const lowX=(root-1)%uSpans < Math.ceil(uSpans/2), lowY=root<=uSpans
            const sx=root>0 && (mask&1) && (discovered ? !lowX:lowX) ? -1:1
            const sy=root>0 && (mask&2) && lowY ? -1:1
            const before=controlPoints.read(runtime,shape)
            assert.equal(before.count,points.length*(mask===3 ? 4:2))
            close(before.points[corner],[-sx,-sy,0])
            const moved=controlPoints.set(runtime,shape,{updates:[{index:corner,point:[4,-1,0.4],weight:2}]}).controlPoints
            const inner=mask===3 ? 1-firstAxis:firstAxis
            close(moved.points[points.length+corner],inner===0?[-4,-1,0.4]:[4,1,0.4])
            if (mask===3) {
              close(moved.points[2*points.length+corner],firstAxis===0?[-4,-1,0.4]:[4,1,0.4])
              close(moved.points[3*points.length+corner],[-4,1,0.4])
            }
          } finally { shape.delete() }
        }
      }
      for (const mask of [1,2,3]) for (const nu of [2,3,4]) {
        const target=solve(planeId,make(plane,Boolean(mask&1),Boolean(mask&2),nu,2))
        checkTensorDonor(target,mask,nu,false,mask===2?1:0)
      }
      const tensor=solve(planeId,[[plane],[2],[2],[2],[true]])
      const [tensorLines,,,tensorIds]=run('nodexformc','2183c4c6-b5b3-45d2-9261-2096c9357f92',[[tensor]])
      const seeds=[0,1].map(d=>tensorIds[tensorLines.findIndex(l=>l.data[d]===0 && l.data[d+3]===0)])
      for (const first of [0,1]) {
        const single=solve(discoveryId,[[tensor],[seeds[first]]])
        checkTensorDonor(single,1<<first,2,true,first)
        const dual=solve(discoveryId,[[single],[seeds[1-first]]])
        checkTensorDonor(dual,3,2,true,first)
      }
      const donor=solve(discoveryId,[[originalGrid],[centerSeeds[0]]])
      const dualDonor=solve(discoveryId,[[donor],[centerSeeds[1]]])
      const duplicate=manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===duplicateId)
      for (const [target,root] of [[originalGrid,-1],[donor,99999]]) {
        const invalid=global.PandaUIPackageExecution.execute(runtime,{...duplicate.execution,
          inputs:[tree([originalGrid]),tree([target]),tree([root])]})
        assert(invalid.runtimeMessages.errors.length)
      }
      const placed=runtime.CommonObject.decode(donor.data)
      try {
        assert(placed.translate([5,0,0]))
        const output=solve(duplicateId,[[originalGrid],[{...donor,data:placed.encode()}],[-1]])
        const shape=runtime.CommonObject.decode(output.data)
        const file=new runtime.File3dm(),table=file.objects(),attrs=new runtime.ObjectAttributes()
        try {
          table.add(shape,attrs)
          const doc=runtime.File3dm.fromByteArray(file.toByteArray()),objects=doc.objects()
          const item=objects.get(0),stored=item.geometry()
          try {
            const result=controlPoints.set(runtime,stored,{updates:[{index:corner,point:[-0.9,-1,1.1]}]})
            close(result.controlPoints.points[points.length+corner],[10.9,-1,1.1])
          } finally { stored.delete(); item.delete(); releaseClassHandle(objects); doc.delete() }
        } finally { attrs.delete(); releaseClassHandle(table); file.delete(); shape.delete() }
      } finally { placed.delete() }
      for (const nx of [1,2,3]) for (const shift of [0,5]) {
        const mesh=new runtime.Mesh(), vs=mesh.vertices(), fs=mesh.faces()
        for (let y=-1;y<=1;++y) for (let i=0;i<=nx;++i) vs.add(i-1+shift,y,0)
        for (let j=0;j<2;++j) for (let i=0;i<nx;++i) {
          const a=j*(nx+1)+i
          fs.addQuadFace(a,a+1,a+nx+2,a+nx+1)
        }
        const src=runtime.nodecSubDFromMesh(mesh)
        try {
          const n=src.vertexCount, first=shift-1
          const sourcePacket={...packet,data:controlPoints.set(runtime,src,{indices:[0],positions:[first,-1,0.4]}).geometry}
          for (const dual of [false,true]) for (const root of [-1,1,2,3,4]) {
            const target=dual ? dualDonor:donor
            const output=solve(duplicateId,[[sourcePacket],[target],[root]])
            const shape=runtime.CommonObject.decode(output.data)
            try {
              const sx=root===2 || root===4 ? -1:1, sy=dual && root>=3 ? -1:1
              const before=controlPoints.read(runtime,shape)
              assert.equal(before.count,n*(dual?4:2))
              close(before.points[0],[sx*first,-sy,0.4])
              const pos=[sx*first+0.1,-sy,1.1]
              const moved=controlPoints.set(runtime,shape,{updates:[{index:0,point:pos,weight:2}]}).controlPoints
              close(moved.points[n],dual?[pos[0],-pos[1],1.1]:[-pos[0],pos[1],1.1])
              if (dual) {
                close(moved.points[2*n],[-pos[0],pos[1],1.1])
                close(moved.points[3*n],[-pos[0],-pos[1],1.1])
              }
              assert.equal(Array.from(moved.weights).filter(w=>w===2).length,dual?4:2)
            } finally { shape.delete() }
          }
        } finally { src.delete(); fs.delete(); vs.delete(); mesh.delete() }
      }
      for (const d of [0,1]) {
        const gridPacket={...packet,data:cage.encode()}
        const single=solve(discoveryId,[[gridPacket],[centerSeeds[d]]])
        const repeat=global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,inputs:[tree([single]),tree([centerSeeds[d]])]})
        assert(repeat.runtimeMessages.errors.length)
        const dual=solve(discoveryId,[[single],[centerSeeds[1-d]]])
        const skewSingle=solve(discoveryId,[[packet],[centerSeeds[d]]])
        const skewDual=solve(discoveryId,[[skewSingle],[centerSeeds[1-d]]])
        const skewShape=runtime.CommonObject.decode(skewDual.data)
        try {
          const result=controlPoints.set(runtime,skewShape,{indices:[corner],positions:[-0.88,-0.8,1.1]})
          close(result.controlPoints.points[index(1,1)],d===0
            ? [0.9900168415306567,0.992064604690558,0.7961257500955674]
            : [1.070480446274712,0.9086219409786548,0.791043825973956])
        } finally { skewShape.delete() }
        const shape=runtime.CommonObject.decode(dual.data)
        const model=new runtime.File3dm(), records=model.objects(), attr=new runtime.ObjectAttributes()
        try {
          records.add(shape,attr)
          const reopened=runtime.File3dm.fromByteArray(model.toByteArray()), table=reopened.objects()
          const record=table.get(0), saved=record.geometry()
          try {
            for (const [x,y] of [[-1,-1],[1,1],[0,-1],[0,0]]) {
              const after=controlPoints.set(runtime,saved,{updates:[{index:index(x,y),point:[x+0.12,y+0.2,0.7],weight:2}]})
              for (const [i,p] of points.entries()) {
                const affected=Math.abs(p[0])===Math.abs(x) && Math.abs(p[1])===Math.abs(y)
                const target=affected ? [x ? (x+0.12)*p[0]/x:0,y ? (y+0.2)*p[1]/y:0,0.7]:p
                close(after.controlPoints.points[i],target)
                assert.equal(after.controlPoints.weights[i],affected ? 2:1)
              }
            }
          } finally { saved.delete(); record.delete(); releaseClassHandle(table); reopened.delete() }
        } finally { attr.delete(); releaseClassHandle(records); model.delete(); shape.delete() }
      }
      for (const [i,id] of ids.entries()) {
        const line=lines[i].data
        const x=line[0]===0 && line[3]===0, y=line[1]===0 && line[4]===0
        const result=global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,inputs:[tree([packet]),tree([id])]})
        assert.equal(result.runtimeMessages.errors.length===0,x||y,'polygon edge '+id)
        if (!x && !y) continue
        const tagged=result.outputs[0].path0[1][0]
        const shape=runtime.CommonObject.decode(tagged.data)
        const doc=new runtime.File3dm(), objects=doc.objects(), attrs=new runtime.ObjectAttributes()
        try {
          objects.add(shape,attrs)
          const restored=runtime.File3dm.fromByteArray(doc.toByteArray()), records=restored.objects()
          const record=records.get(0), saved=record.geometry()
          try {
            const opposite=x ? index(1,-1):index(-1,1)
            const expected=(d,z)=>x ? [d,-1,z]:[-1,d,z]
            const before=controlPoints.read(runtime,saved)
            close(before.points[opposite],expected(1.03982300884956,0.264011799410029))
            for (const weights of [undefined,[2]]) {
              const after=controlPoints.set(runtime,saved,{indices:[corner],positions:[-1,-1,1.1],weights}).controlPoints
              close(after.points[opposite],expected(1.13274336283186,0.957817109144543))
              assert.equal(after.weights[opposite],weights ? 2:1)
            }
            const released=runtime.CommonObject.decode(solve(off,[[tagged]]).data)
            try {
              close(controlPoints.set(runtime,released,{indices:[corner],positions:[-1,-1,1.1]}).controlPoints.points[opposite],before.points[opposite])
              assert.equal(runtime.nodecPNurbsRemoveSymmetry(released),null)
            } finally { released.delete() }
          } finally { saved.delete(); record.delete(); releaseClassHandle(records); restored.delete() }
        } finally { attrs.delete(); releaseClassHandle(objects); doc.delete(); shape.delete() }
      }
      close(controlPoints.read(runtime,cage).points[corner],[-1,-1,0])
    } finally { cage.delete() }
  } finally { quads.delete(); vertices.delete(); grid.delete() }
  for (const mask of [0,1,2,3]) {
    const packet = solve(planeId,[[plane],[2],[2],[2],[true],[Boolean(mask&1)],[Boolean(mask&2)]])
    const [lines,,,ids] = run('nodexformc','2183c4c6-b5b3-45d2-9261-2096c9357f92',[[packet]])
    for (const d of [0,1]) {
      const seed = ids[lines.findIndex(line=>line.data[d]===0 && line.data[3+d]===0)]
      const result = global.PandaUIPackageExecution.execute(runtime,{...discovery.execution,inputs:[tree([packet]),tree([seed])]})
      if (mask & (1<<d)) {
        assert(result.runtimeMessages.errors.length)
        continue
      }
      assert.deepEqual(result.runtimeMessages.errors,[], 'discovery mask='+mask+' axis='+d+' seed='+seed)
      const shape = runtime.CommonObject.decode(result.outputs[0].path0[1][0].data)
      const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
      try {
        table.add(shape,attr)
        const doc = runtime.File3dm.fromByteArray(file.toByteArray()), objects = doc.objects()
        const object = objects.get(0), restored = object.geometry()
        try {
          const after = controlPoints.set(runtime,restored,{updates:[{index:0,point:[-0.8,-0.7,0.4]}]}).controlPoints
          const both = (mask | (1<<d))===3
          assert.equal(after.points.filter(p=>Math.abs(p[2]-0.4)<1e-12).length,both?4:2)
          close(after.points[d===0?20:4], d===0?[0.8,-0.7,0.4]:[-0.8,0.7,0.4])
          if (both) close(after.points[24],[0.8,0.7,0.4])
        } finally { restored.delete(); object.delete(); releaseClassHandle(objects); doc.delete() }
      } finally { attr.delete(); releaseClassHandle(table); file.delete(); shape.delete() }
    }
  }
  for (const spans of [2,4]) {
    const packet = solve(planeId,[[plane],[2],[spans],[2],[true]])
    const base = runtime.CommonObject.decode(packet.data)
    const deformed = controlPoints.set(runtime,base,{updates:[{index:0,point:[-1,-1,0.4]}]})
    const shape = runtime.CommonObject.decode(deformed.geometry)
    try {
      const cage = controlPoints.read(runtime,base,false,true)
      for (const [id,[a,b]] of cage.edges.entries()) {
        const p = cage.points[a], q = cage.points[b]
        const x = p[0] === 0 && q[0] === 0, y = p[1] === 0 && q[1] === 0
        const discovered = runtime.nodecPNurbsDiscoverAxialSymmetry(shape,id)
        assert.equal(Boolean(discovered),x||y)
        if (!discovered) continue
        try {
          const restored = runtime.CommonObject.decode(discovered.encode())
          try {
            const data = controlPoints.read(runtime,restored)
            if (x) {
              const last = (data.countU-1)*data.countV
              close(data.points[last],spans===2 ? [1.03982300884956,-1,0.264011799410029] : [1.02957121734845,-1,0.309796834784515])
              const moved = controlPoints.set(runtime,restored,{updates:[{index:0,point:[-1,-1,1.1]}]})
              close(moved.controlPoints.points[last],spans===2 ? [1.13274336283186,-1,0.957817109144543] : [1.09167077378019,-1,1.00703685449866])
            } else if (spans===2) {
              close(data.points[0],[-1,-0.995575221238938,0.133038348082596])
            }
          } finally { restored.delete() }
        } finally { discovered.delete() }
      }
      assert.equal(runtime.nodecPNurbsHasPlaneSymmetry(shape),false)
    } finally { shape.delete(); base.delete() }
  }
  for (const [x,y] of [[true,false],[false,true],[true,true]]) {
    const packet = solve(planeId, make(plane,x,y))
    const shape = runtime.CommonObject.decode(packet.data)
    try {
      assert(runtime.nodecPNurbsHasPlaneSymmetry(shape))
      const before = controlPoints.read(runtime,shape)
      assert.deepEqual([before.countU,before.countV], [5,5])
      const first = {index:0,point:[-0.8,-0.7,0.4],weight:2}
      const result = controlPoints.set(runtime,shape,{updates:[first]}).controlPoints
      for (let i=0; i<25; ++i) {
        const reflected = (i===0 || (x && i===20) || (y && i===4) || (x && y && i===24))
        close(result.points[i], reflected ? [i>=20 ? 0.8:-0.8,i%5===4 ? 0.7:-0.7,0.4] : before.points[i])
        assert.equal(result.weights[i], reflected ? 2:1)
      }
      if (x) {
        const opposite = {index:20,point:[1.5,-1.6,-0.7]}
        close(controlPoints.set(runtime,shape,{updates:[first,opposite]}).controlPoints.points[20],[0.8,-0.7,0.4])
        close(controlPoints.set(runtime,shape,{updates:[opposite,first]}).controlPoints.points[0],[-1.5,-1.6,-0.7])
        close(controlPoints.set(runtime,shape,{updates:[{index:10,point:[0.2,-0.7,0.4]}]}).controlPoints.points[10],[0,-0.7,0.4])
      }
      const moved = controlPoints.set(runtime,shape,{updates:[first]})
      const outputs = run('nodexformc',off,[[{...packet,data:moved.geometry}]])[0]
      assert.equal(outputs.length,1)
      const released = runtime.CommonObject.decode(outputs[0].data)
      const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
      try {
        assert.equal(runtime.nodecPNurbsHasPlaneSymmetry(released),false)
        assert.equal(runtime.nodecPNurbsRemoveSymmetry(released),null)
        table.add(released,attr)
        const reopened = runtime.File3dm.fromByteArray(file.toByteArray())
        const objects = reopened.objects(), object = objects.get(0), saved = object.geometry()
        try {
          const unchanged = controlPoints.read(runtime,saved)
          assert.deepEqual(unchanged.positions,moved.controlPoints.positions)
          assert.deepEqual(unchanged.weights,moved.controlPoints.weights)
          const next = controlPoints.set(runtime,saved,{updates:[{index:0,point:[-0.3,-0.2,1],weight:4}]}).controlPoints
          close(next.points[0],[-0.3,-0.2,1])
          assert.deepEqual(next.positions.slice(3),unchanged.positions.slice(3))
          assert.deepEqual(next.weights.slice(1),unchanged.weights.slice(1))
        } finally { saved.delete(); object.delete(); releaseClassHandle(objects); reopened.delete() }
      } finally { attr.delete(); releaseClassHandle(table); file.delete(); released.delete() }
      assert(runtime.nodecPNurbsHasPlaneSymmetry(shape))
      assert.deepEqual(controlPoints.read(runtime,shape).positions,before.positions)
    } finally { shape.delete() }
  }
  const frame = { ...plane, data:[3,5,7, 0,1,0, 0,0,1] }
  const packet = solve(planeId, make(frame,true,false,3,2))
  const weighted = solve(weightId,[[packet],[1],[2.5]])
  const shape = runtime.CommonObject.decode(weighted.data)
  const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
  try {
    const initial = runtime.CommonObject.decode(packet.data)
    try {
      const before = controlPoints.read(runtime,initial), after = controlPoints.read(runtime,shape)
      for (let i=0; i<after.count; ++i) {
        close(after.points[i],before.points[i])
        assert.equal(after.weights[i],i===5 || i===20 ? 2.5:1)
      }
    } finally { initial.delete() }
    assert(shape.translate([4,-2,1]))
    table.add(shape,attr)
    const reopened = runtime.File3dm.fromByteArray(file.toByteArray())
    const objects = reopened.objects(), obj = objects.get(0), saved = obj.geometry()
    try {
      assert(runtime.nodecPNurbsHasPlaneSymmetry(saved))
      const after = controlPoints.set(runtime,saved,{updates:[{index:0,point:[7.4,2.2,7.3]}]})
      close(after.controlPoints.points[25],[7.4,3.8,7.3])
    } finally { saved.delete(); obj.delete(); releaseClassHandle(objects); reopened.delete() }
  } finally { attr.delete(); releaseClassHandle(table); file.delete(); shape.delete() }
  const entry = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === planeId)
  for (const inputs of [make(plane,true,false,1,2),make(plane,false,true,2,1)]) {
    const result = global.PandaUIPackageExecution.execute(runtime,{...entry.execution,inputs:inputs.map(tree)})
    assert(result.runtimeMessages.errors.some(message => /two spans/.test(message)))
  }
}

function testPNurbsSubdivideExact (runtime, run, manifests, tree) {
  const planeId = 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042'
  const exactId = '101cb5b2-014f-5313-85ac-299cc10bddd5'
  const frame = { __geo: 'panda.plane', data: [0.5,0.5,0, 1,0,0, 0,1,0] }
  const solve = (id, inputs) => run('nodexformc', id, inputs)[0][0]
  const plane = solve(planeId, [[frame],[1],[1],[1],[true]])
  const compound = runtime.CommonObject.decode(solve(planeId, [[frame],[3],[3],[3],[true]]).data)
  try {
    const edit = controlPoints.read(runtime, compound, true, true, true, true)
    assert.equal(edit.count, 36)
    assert.equal(edit.faces.length, 9)
    assert.equal(edit.edges.length, 24)
    const vertices = [...new Set(edit.faces.flatMap(face => face.corners))]
    assert.equal(vertices.length, 16)
    // Independent regular-plane oracle: the two boundary tangent rows lie
    // one third of a span away from the logical boundary vertex.
    for (const [i, p] of edit.points.entries()) {
      const nearest = vertices.reduce((best, j) => {
        const distance = Math.hypot(...p.map((x, k) => x - edit.points[j][k]))
        return distance < best.distance ? { index: j, distance } : best
      }, { distance: Infinity })
      assert.equal(edit.gripOwner[i], nearest.index)
    }
  } finally { compound.delete() }
  const patch = runtime.CommonObject.decode(plane.data)
  const tag = 'PandaUI.PNurbs.Cage'
  try {
    assert.equal(patch.getUserString(tag), 'tensor-grips-v1')
    const cage = controlPoints.read(runtime, patch)
    assert.deepEqual([cage.countU,cage.countV], [4,4])
    const index = cage.points.findIndex(([x,y]) => Math.abs(x - 1/3) < 1e-12 && y === 0)
    for (const weight of [1,2.5]) {
      const edited = controlPoints.set(runtime, patch, { updates: [{ index, point:[1/3,0,1], weight }] })
      const input = runtime.CommonObject.decode(edited.geometry)
      try {
        assert.equal(input.getUserString(tag), 'tensor-grips-v1')
        const exactInputs = [[{ ...plane, data:edited.geometry }],[1,1]]
        const packet = solve(exactId, exactInputs)
        const refined = runtime.CommonObject.decode(packet.data)
        const switched = runtime.CommonObject.decode(solve('be2247a9-3dfc-54a5-a3d1-88a7587efdbd', [...exactInputs,[true]]).data)
        try {
          assert.deepEqual(controlPoints.read(runtime, switched), controlPoints.read(runtime, refined))
          const cv = refined.points()
          try {
            assert.deepEqual([cv.countU,cv.countV], [5,5])
            if (weight === 1) {
              const xy = [0,1/6,1/2,5/6,1]
              const zU = [0,0.5,0.5,0,0], zV = [1,0.5,0,0,0]
              for (let u=0; u<5; u++) for (let v=0; v<5; v++) {
                const reference = [xy[u],xy[v],zU[u]*zV[v],1]
                assert(cv.get(u,v).every((x,i) => Math.abs(x-reference[i]) < 1e-12))
              }
            }
          } finally { cv.delete() }
          for (let u=0; u<=16; u++) for (let v=0; v<=16; v++) {
            const before = input.pointAt(u/16,v/16), after = refined.pointAt(u/16,v/16)
            assert(Math.hypot(...after.map((x,i) => x-before[i])) < 1e-12)
          }
          const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
          let reopened
          try {
            table.add(refined,attr)
            reopened = runtime.File3dm.fromByteArray(file.toByteArray())
          } finally { attr.delete(); releaseClassHandle(table); file.delete() }
          const objects = reopened.objects(), obj = objects.get(0), saved = obj.geometry()
          try {
            assert.equal(saved.getUserString(tag),'tensor-grips-v1')
            const next = solve(exactId, [[{ ...packet, data:saved.encode() }],[1,2,3,4]])
            const twice = runtime.CommonObject.decode(next.data), grid = twice.points()
            try { assert.deepEqual([grid.countU,grid.countV],[7,7]) } finally { grid.delete(); twice.delete() }
            const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === exactId)
            for (const ids of [[0],[5],[1,2,3,5]]) {
              const result = global.PandaUIPackageExecution.execute(runtime, { ...node.execution, inputs: [tree([packet]),tree(ids)] })
              assert(result.runtimeMessages.errors.length)
            }
          } finally { saved.delete(); obj.delete(); releaseClassHandle(objects); reopened.delete() }
        } finally { switched.delete(); refined.delete() }
      } finally { input.delete() }
    }
  } finally { patch.delete() }
}

function testPNurbsLocalGrips (runtime, run) {
  verifyUniformIndependentGrips(runtime,run)
  verifyUniformPeriodicCages(runtime,run)
  const frame = { __geo:'panda.plane', data:[1.5,1.5,0,1,0,0,0,1,0] }
  const source = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[frame],[3],[3],[3],[true]])[0][0]
  const refine = (packet, ids) => run('nodexformc','101cb5b2-014f-5313-85ac-299cc10bddd5',[[packet],ids])[0][0]
  const packet = refine(source,[5])
  const base = runtime.CommonObject.decode(source.data)
  try {
    const copies = run('nodexformc','d07971b1-1f56-514a-a449-e97fdbc8e7d6',[[source],[9,1,1]])[0]
    assert.equal(copies.length,2)
    for (const [i,packet] of copies.entries()) {
      const copy = runtime.CommonObject.decode(packet.data), grid = copy.points()
      try {
        assert.equal(copy.getUserString('PandaUI.PNurbs.Cage'),'tensor-grips-v1')
        assert.deepEqual([grid.countU,grid.countV],[4,4])
        assert(Math.abs(grid.get(i?2:1,i?2:1)[3]-10/9)<1e-12)
        assert.equal(controlPoints.read(runtime,copy,true).faces.length,1)
      } finally { grid.delete(); copy.delete() }
    }
    for (const [ids,width,height] of [[[2,1,2],2,1],[[2,5],1,2],[[4,5,7,8],2,2]]) {
      const rectangles=run('nodexformc','d07971b1-1f56-514a-a449-e97fdbc8e7d6',[[source],ids])[0]
      assert.equal(rectangles.length,1)
      const surface=runtime.CommonObject.decode(rectangles[0].data), grips=surface.points()
      try {
        assert.deepEqual([grips.countU,grips.countV],[width+3,height+3])
        assert.equal(controlPoints.read(runtime,surface,true).faces.length,width*height)
        for (const [axis,span] of [width,height].entries()) {
          const [lo,hi]=surface.domain(axis), [a,b]=base.domain(axis)
          assert.equal(lo,0)
          assert(Math.abs(hi-(b-a)*span/3)<1e-12)
        }
      } finally { grips.delete(); surface.delete() }
    }
    for (const ids of [[0],[1,2,4],[1,5],[9,10]]) assert.equal(runtime.nodecPNurbsDuplicateTensorFaces(base,ids),null)
    const creaseNode = 'fb6bc9e0-96f4-458f-940f-016c33b9be08'
    const uncreaseNode = 'b9a2dcf8-9edb-42d2-b0f9-fd4ffb87ae85'
    const originalGrip = 2 * 6 + 3
    const [[folded]] = run('nodexformc', creaseNode, [[source], [], [originalGrip, originalGrip]])
    const secondGrip = 3 * 6 + 2
    const apply = (packet, ids, add) => run('nodexformc', add ? creaseNode : uncreaseNode, [[packet], [], ids])[0][0]
    const marks = packet => {
      const surface = runtime.CommonObject.decode(packet.data)
      try { return runtime.nodecPNurbsVertexCreaseGrid(surface).markedIndices } finally { surface.delete() }
    }
    for (const [mirrorX, mirrorY, expected] of [
      [true, false, [18, 32]], [false, true, [30, 32]], [true, true, [16, 18, 30, 32]]
    ]) {
      const centered = { __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] }
      const [[plane]] = run('nodexformc', 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
        [[centered], [2], [4], [4], [true], [mirrorX], [mirrorY]])
      const creased = apply(plane, [32, 32], true)
      assert.deepEqual(marks(creased), expected)
      assert.deepEqual(marks(apply(plane, [24], true)), [24])
      const original = runtime.CommonObject.decode(creased.data)
      const file = new runtime.File3dm(), objects = file.objects(), attrs = new runtime.ObjectAttributes()
      try {
        original.translate([5, 8, 2])
        objects.add(original, attrs)
        const reopened = runtime.File3dm.fromByteArray(file.toByteArray()), table = reopened.objects()
        const record = table.get(0), stored = record.geometry()
        try {
          const edited = runtime.nodecPNurbsEditLocalGrips(stored, [32], [5.5, 8.5, 2.75], [2])
          assert(edited)
          try {
            const restored = apply({ ...plane, data: edited.encode() }, [expected[0]], false)
            assert.deepEqual(marks(restored), [])
            const surface = runtime.CommonObject.decode(restored.data), grid = surface.points()
            try {
              for (const id of expected) {
                const u = Math.floor(id / 7), v = id % 7
                const target = [5 + (u === 4 ? .5 : -.5), 8 + (v === 4 ? .5 : -.5), 2.75, 2]
                const cv = grid.get(u, v)
                assert.equal(cv[3], target[3])
                assert(target.slice(0, 3).every((value, i) => Math.abs(cv[i] / cv[3] - value) < 1e-12), String(cv))
              }
            } finally { grid.delete(); surface.delete() }
          } finally { edited.delete() }
        } finally { stored.delete(); record.delete(); releaseClassHandle(table); reopened.delete() }
      } finally { attrs.delete(); releaseClassHandle(objects); file.delete(); original.delete() }
    }
    const both = apply(source, [secondGrip, originalGrip, secondGrip], true)
    const sequential = apply(folded, [secondGrip], true)
    for (const result of [both, sequential]) {
      assert.deepEqual(marks(result), [originalGrip, secondGrip])
      assert.deepEqual(marks(apply(result, [originalGrip], false)), [secondGrip])
      assert.deepEqual(marks(apply(result, [secondGrip], false)), [originalGrip])
      assert.deepEqual(marks(apply(result, [originalGrip, secondGrip], false)), [])
    }
    // A remote grip near an empty corner of the other four marks keeps a full-span crease.
    const [[widePatch]] = run('nodexformc', 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
      [[frame], [10], [10], [8], [true]])
    const cornerIds = [[1, 3], [1, 6], [3, 6], [4, 4], [7, 1]].map(([u, v]) => (u + 1) * 11 + v + 1)
    const cornerSurface = runtime.CommonObject.decode(apply(widePatch, cornerIds, true).data)
    const cornerKnots = cornerSurface.knotsU()
    try {
      const [lo, hi] = cornerSurface.domain(0)
      const spans = Array.from({ length: cornerKnots.count }, (_, i) => 10 * (cornerKnots.get(i) - lo) / (hi - lo))
      assert(spans.some(t => Math.abs(t - 7.25) < 1e-10))
      assert(!spans.some(t => Math.abs(t - 7.125) < 1e-10))
      assert.deepEqual(runtime.nodecPNurbsVertexCreaseGrid(cornerSurface).markedIndices, cornerIds)
    } finally { cornerKnots.delete(); cornerSurface.delete() }
    // Quarter-span knots must coincide with twice-bisected spans even when
    // the imported knot vector was serialized at decimal precision.
    const [[fractionalPlane]] = run('nodexformc', 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
      [[frame], [1], [14], [8], [true]])
    const decimalSurface = runtime.CommonObject.decode(fractionalPlane.data)
    try {
      for (const [axis, knots] of [decimalSurface.knotsU(), decimalSurface.knotsV()].entries()) {
        const spans = axis === 0 ? 14 : 8
        try {
          for (let k = 0; k < knots.count; ++k) {
            const t = Math.min(spans, Math.max(0, k - 2)) / spans
            knots.set(k, Number(t.toPrecision(15)))
          }
        } finally { knots.delete() }
      }
      const ids = [26, 27, 38, 84, 116, 159]
      const folded = apply({ ...fractionalPlane, data: decimalSurface.encode() }, ids, true)
      const patch = runtime.CommonObject.decode(folded.data)
      try {
        assert.deepEqual(runtime.nodecPNurbsVertexCreaseGrid(patch).markedIndices, ids)
        assert.deepEqual(patch.domain(0), [0, 1])
        assert.deepEqual(patch.domain(1), [0, 1])
      } finally { patch.delete() }
    } finally { decimalSurface.delete() }
    const moreGrips = [14, originalGrip, secondGrip, 21]
    const allFour = apply(source, moreGrips, true)
    assert.deepEqual(marks(allFour), moreGrips)
    assert.deepEqual(marks(apply(both, [21, 14], true)), moreGrips)
    assert.deepEqual(marks(apply(allFour, [secondGrip], false)), [14, originalGrip, 21])
    assert.deepEqual(marks(apply(allFour, [14, 21], false)), [originalGrip, secondGrip])
    assert.deepEqual(marks(apply(allFour, moreGrips, false)), [])
    const full = runtime.CommonObject.decode(allFour.data)
    try {
      const updated = controlPoints.set(runtime, full, { updates: [{ index: 2 + 6 * 3, point: [4, 5, 6], weight: 2 }] })
      const restoredPacket = apply({ ...allFour, data: updated.geometry }, moreGrips, false)
      const restored = runtime.CommonObject.decode(restoredPacket.data)
      const points = restored.points()
      try { assert.deepEqual(points.get(2, 3), [8, 10, 12, 2]) } finally { points.delete(); restored.delete() }
    } finally { full.delete() }
    const paired = runtime.CommonObject.decode(both.data)
    try {
      for (const ids of [[originalGrip, -1], [1.5], [36]]) {
        assert.equal(runtime.nodecPNurbsWithVertexCreases(paired, ids, true), null)
      }
      const updated = controlPoints.set(runtime, paired, { updates: [{ index: 2 + 6 * 3, point: [4, 5, 6], weight: 2 }] })
      const updatedPair = { ...both, data: updated.geometry }
      assert.deepEqual(marks(updatedPair), [originalGrip, secondGrip])
      const restored = runtime.CommonObject.decode(apply(updatedPair, [originalGrip, secondGrip], false).data)
      const points = restored.points()
      try { assert.deepEqual(points.get(2, 3), [8, 10, 12, 2]) } finally { points.delete(); restored.delete() }
    } finally { paired.delete() }
    const saved = runtime.CommonObject.decode(folded.data)
    try {
      const grips = controlPoints.read(runtime, saved)
      assert.equal(grips.count, 36)
      const index = 2 + 6 * 3
      const changed = controlPoints.set(runtime, saved, { updates: [{ index, point: [4, 5, 6], weight: 2 }] })
      const edited = runtime.CommonObject.decode(changed.geometry)
      const [[uncreased]] = run('nodexformc', uncreaseNode, [[{ ...folded, data: changed.geometry }], [], [originalGrip]])
      const restored = runtime.CommonObject.decode(uncreased.data)
      try {
        const points = restored.points()
        try {
          assert.deepEqual([points.countU, points.countV], [6, 6])
          assert.deepEqual(points.get(2, 3), [8, 10, 12, 2])
        } finally { points.delete() }
        const knots = [restored.knotsU(), restored.knotsV()]
        try {
          const p = edited.pointAt(knots[0].get(3), knots[1].get(4))
          assert(p.every((value, d) => Math.abs(value - [4, 5, 6][d]) < 1e-10))
        } finally { knots.forEach(k => k.delete()) }
      } finally { restored.delete(); edited.delete() }
    } finally { saved.delete() }
    const topology = controlPoints.read(runtime,base,true)
    assert.deepEqual([topology.points.length,topology.edges.length,topology.faces.length],[16,24,9])
    assert.deepEqual(topology.faces[4].corners,[5,6,10,9])
    for (const ids of [[0],[-1],[3.5],[10],[]]) assert.equal(runtime.nodecPNurbsSubdivideFacesExact(base,ids),null)
  } finally { base.delete() }
  const shape = runtime.CommonObject.decode(packet.data)
  try {
    const cage = controlPoints.read(runtime,shape)
    assert.equal(cage.count,41)
    assert.equal(cage.weights[14],0.9375)
    assert(Math.abs(cage.points[14][0]-13/15)<1e-12)
    assert.deepEqual(cage.points[39],[1.5,1.5,0])
    const data = runtime.nodecPNurbsReadLocalCage(shape)
    assert.equal(data.faces.length/4,12)
    const graphDuplicate = ids => run('nodexformc','d07971b1-1f56-514a-a449-e97fdbc8e7d6',[[packet],ids])[0]
    const whole = graphDuplicate(Array.from({length:12},(_,i)=>12-i))
    assert.equal(whole.length,1)
    const clone = runtime.CommonObject.decode(whole[0].data)
    try { assert.deepEqual(runtime.nodecPNurbsReadLocalCage(clone),data) } finally { clone.delete() }
    for (const [ids,dims] of [[[5],[4,4]],[[5,10],[5,4]],[[5,10,11,12],[5,5]]]) {
      const copies=graphDuplicate(ids)
      assert.equal(copies.length,1)
      const copied=runtime.CommonObject.decode(copies[0].data), points=copied.points()
      try {
        assert.equal(copied.getUserString('PandaUI.PNurbs.Cage'),'tensor-grips-v1')
        assert.deepEqual([points.countU,points.countV],dims)
        assert(Math.abs(points.get(0,0)[3]-cage.weights[14])<1e-12)
      } finally { points.delete(); copied.delete() }
    }
    for (const ids of [[0],[13],[2,5],[5,10,11]])
      assert.equal(runtime.nodecPNurbsDuplicateTensorFaces(shape,ids),null)
    for (const [id,anchor] of [[10,15],[11,20],[12,21]]) {
      const copy=runtime.CommonObject.decode(graphDuplicate([id])[0].data), cv=copy.points()
      try {
        const first=cv.get(0,0), expected=cage.points[anchor]
        assert(first.slice(0,3).every((v,k)=>Math.abs(v/first[3]-expected[k])<1e-12))
      } finally { cv.delete(); copy.delete() }
    }
    const topology = controlPoints.read(runtime,shape,true)
    assert.deepEqual([topology.points.length,topology.edges.length,topology.faces.length],[21,32,12])
    assert.deepEqual(topology.faces.filter(f => f.corners.length === 5).map(f => f.id),[2,4,6,8])
    assert.deepEqual(topology.points[5],cage.points[14])
    const changed = controlPoints.set(runtime,shape,{updates:[{index:14,point:[...cage.points[14].slice(0,2),1]}]})
    const edited = runtime.CommonObject.decode(changed.geometry)
    try {
      const cv=edited.points()
      try {
        assert.equal(cv.countU*cv.countV,49)
        for(let v=0;v<7;v++) for(let u=0;u<7;u++) {
          assert(Math.abs(cv.get(u,v)[2]-(v===2 && u===2 ? 0.9375 : 0))<1e-12)
        }
      } finally { cv.delete() }
      const file = new runtime.File3dm(), table=file.objects(), attrs=new runtime.ObjectAttributes()
      let saved
      try {
        table.add(edited,attrs)
        saved=runtime.File3dm.fromByteArray(file.toByteArray())
      } finally { attrs.delete(); releaseClassHandle(table); file.delete() }
      const objects=saved.objects(), obj=objects.get(0), reopened=obj.geometry()
      try {
        assert.equal(controlPoints.read(runtime,reopened).points[14][2],1)
        const next=runtime.CommonObject.decode(refine({...packet,data:reopened.encode()},[2,12]).data)
        try {
          assert.equal(runtime.nodecPNurbsReadLocalCage(next).faces.length/4,18)
          const grips=controlPoints.read(runtime,next)
          const rebuilt=runtime.nodecPNurbsEditLocalGrips(next,[0],grips.points[0],undefined)
          try {
            for(let u=0;u<=12;u++) for(let v=0;v<=12;v++) {
              const expected=edited.pointAt(u/4,v/4), actual=rebuilt.pointAt(u/4,v/4)
              assert(Math.hypot(...actual.map((x,i)=>x-expected[i]))<1e-12)
            }
          } finally { rebuilt.delete() }
        } finally { next.delete() }
      } finally { reopened.delete(); obj.delete(); releaseClassHandle(objects); saved.delete() }
    } finally { edited.delete() }
  } finally { shape.delete() }
}

function verifyUniformPeriodicCages (runtime,run) {
  const solve = (id,inputs) => run('nodexformc',id,inputs)[0][0]
  const frame = {__geo:'panda.plane',data:[0,0,0,1,0,0,0,1,0]}
  const torus = solve('b1b26a5c-719b-4337-8780-d7baafa4ad05',[[frame],[6],[2],[8],[6]])
  const cylinder = solve('b1b26a5c-719b-4337-8780-d7baafa4ad02',[[frame],[2],[6],[8],[6]])
  for (const [index,weight] of [[0,2.5],[8,.4],[24,2.5],[55,.4]]) {
    const weighted = solve('354b20e6-7d3e-4d78-a520-0648380cf719',[[cylinder],[index],[weight]])
    const split = solve('101cb5b2-014f-5313-85ac-299cc10bddd5',[[weighted],[1]])
    const net = runtime.CommonObject.decode(weighted.data), refined = runtime.CommonObject.decode(split.data)
    try {
      const row = Math.floor(index/8), column = index%8
      const grip = runtime.nodecSubDControlPoints(net).points[index]
      const fraction = (row===0 || row===6 ? 1:2/3)*(2/3)*(weight-1)
      const limit = [2*Math.cos(column*Math.PI/4),2*Math.sin(column*Math.PI/4),row]
      const expected = limit.map((x,d) => (x+fraction*grip[d])/(1+fraction))
      const actual = refined.pointAt(row,(8-column)%8)
      assert(Math.hypot(...actual.map((x,d) => x-expected[d]))<1e-10)
      assert(refined.isPeriodic(1) && controlPoints.read(runtime,refined).weights.some(w => Math.abs(w-1)>1e-3))
    } finally { net.delete(); refined.delete() }
  }
  const circles = Array.from({length:7},(_,z) => runtime.NurbsCurve.create(true,3,
    Array.from({length:8},(_,i) => [2*Math.cos(i*Math.PI/4),2*Math.sin(i*Math.PI/4),z])))
  try {
    const loft = solve('42a7ae80-61f1-413b-ba31-382638a15ec7',[circles.map(c => ({__geo:'panda.geometry',data:c.encode()}))])
    for (const packet of [torus,loft,cylinder]) for (const id of [1,48]) {
      const local = solve('101cb5b2-014f-5313-85ac-299cc10bddd5',[[packet],[id]])
      const repaired = solve('e3b34a19-76db-4c46-815d-0d46bc32d855',[[local]])
      const source = runtime.CommonObject.decode(local.data), result = runtime.CommonObject.decode(repaired.data)
      try {
        const close = (a,b) => assert(Math.hypot(...a.map((x,i) => x-b[i]))<1e-10)
        const periodic = [result.isPeriodic(0),result.isPeriodic(1)]
        assert.deepEqual(periodic,[packet===torus,true])
        const domain = [result.domain(0)[1],result.domain(1)[1]]
        close(domain, packet===torus ? [8+3/11,6.2]:[6.2,8+3/13])
        const before = controlPoints.read(runtime,source), after = controlPoints.read(runtime,result)
        const edit = controlPoints.read(runtime,result,true,true,true,true)
        assert.equal(edit.gripOwner.length, after.count)
        const ownerSet = new Set(edit.faces.flatMap(face => face.corners))
        assert.deepEqual(new Set(edit.gripOwner), ownerSet)
        for (const i of ownerSet) assert.equal(edit.gripOwner[i], i)
        assert.deepEqual(after.points,before.points)
        assert.deepEqual(after.weights,before.weights)
        for (let j=0;j<=16;++j) {
          if (periodic[0]) close(result.pointAt(0,j*domain[1]/16),result.pointAt(domain[0],j*domain[1]/16))
          close(result.pointAt(j*domain[0]/16,0),result.pointAt(j*domain[0]/16,domain[1]))
        }
        if (packet===torus && id===1) close(result.pointAt(0,0),[7.983850852956,-0.437038102589,-0.112055360358])
        if (packet===cylinder) {
          const net = runtime.CommonObject.decode(packet.data), picked = net.withFacesSubdividedExact([id])
          try {
            const bounds = runtime.nodecPNurbsReadLocalCage(picked).faces
            assert.deepEqual(Array.from(bounds.slice(4*(id-1),4*id)),id===1 ? [0,.5,7,7.5]:[5,5.5,0,.5])
            for (let i=0;i<=8;++i) {
              const axial = 6*i/8, angle = i*Math.PI/4
              close(picked.pointAt(axial,i),[2*Math.cos(angle),-2*Math.sin(angle),axial])
              close(picked.pointAt(axial,i),source.pointAt(axial,i))
            }
            assert.equal(net.faceCount,48)
            assert.equal(net.withFacesSubdividedExact([49]),null)
            if (id===1) close(result.pointAt(0,0),[1.999655132987,-.088329447141,0])
          } finally { picked.delete(); net.delete() }
        }
      } finally { source.delete(); result.delete() }
    }
  } finally { circles.forEach(c => c.delete()) }
}

function verifyUniformIndependentGrips (runtime,run) {
  const frame = {__geo:'panda.plane',data:[2,2,0,1,0,0,0,1,0]}
  const solve = (id,lists) => run('nodexformc',id,lists)[0][0]
  const plane = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[frame],[4],[4],[2],[true]])
  const split = solve('101cb5b2-014f-5313-85ac-299cc10bddd5',[[plane],[1]])
  const shape = runtime.CommonObject.decode(split.data)
  const file = new runtime.File3dm(), objects = file.objects(), attrs = new runtime.ObjectAttributes()
  try {
    const grips = controlPoints.read(runtime,shape)
    assert.equal(grips.points.length,42)
    const updates = grips.points.map(([x,y],index) => ({index,point:[x,y/2,Math.hypot(x-2,y-2)<1e-12 ? 1:0]}))
    const edited = controlPoints.set(runtime,shape,{updates})
    const packet = solve('e3b34a19-76db-4c46-815d-0d46bc32d855',[[{...split,data:edited.geometry}]])
    const repaired = runtime.CommonObject.decode(packet.data)
    try { objects.add(repaired,attrs) } finally { repaired.delete() }
    const saved = runtime.File3dm.fromByteArray(file.toByteArray()), table = saved.objects()
    const item = table.get(0), surface = item.geometry()
    try {
      const restored = controlPoints.read(runtime,surface)
      assert.deepEqual(restored.points,updates.map(u => u.point))
      assert.deepEqual(restored.weights,grips.weights)
      assert.deepEqual(controlPoints.read(runtime,surface,true).faces,controlPoints.read(runtime,shape,true).faces)
      const [u,v] = [surface.domain(0)[1],surface.domain(1)[1]]
      assert(Math.abs(u-4.6)<1e-12 && Math.abs(v-7/3)<1e-12)
      for (const [i,j,reference] of [
        [5,7,[0.463404986134512,0.388354873351431,0]],
        [16,16,[1.741404398915689,0.947220091451049,0.277148136078376]],
        [25,23,[2.99375000515355,1.39181518513661,0.0558280849618884]]
      ]) {
        const actual = surface.pointAt(i*u/32,j*v/32)
        assert(Math.hypot(...actual.map((x,d) => x-reference[d]))<1e-11)
      }
    } finally { surface.delete(); item.delete(); releaseClassHandle(table); saved.delete() }
  } finally { attrs.delete(); releaseClassHandle(objects); file.delete(); shape.delete() }
}

function testPNurbsFillHole (runtime,run) {
  for(const n of [3,4,5,6,7,8,9,10,11,12,17,24]) {
    const {net,inner,outer}=require('./helpers/pnurbs-hole-fixture.cjs')(runtime,n)
    try {
      const packet={__geo:'panda.geometry',data:net.encode()}
      const sorted=inner.slice().reverse()
      if (n === 6) testPNurbsFilledCreases(runtime, net, inner, outer)
      const result=run('nodexformc','dca3b051-a917-579b-b569-c47374df66ee',[[packet],sorted])[0]
      assert.equal(result.length,1)
      const filled=runtime.CommonObject.decode(result[0].data)
      try {
        const added=Math.floor((n-1)/2)
        assert.deepEqual([filled.vertexCount,filled.edgeCount,filled.faceCount],[2*n,3*n+added-1,n+added])
        assert(filled.isValid && filled.withHoleFilled(inner)===null)
        const grid=controlPoints.read(runtime,filled,true)
        assert.deepEqual(grid.faces.slice(n).map(f=>f.corners.length).sort(),
          [...Array(n%2).fill(3),...Array(added-n%2).fill(4)])
      } finally {filled.delete()}
      for (const ids of [inner.slice(1),[...inner,inner[0]],[...inner,...outer],[0]])
        assert.equal(net.withHoleFilled(ids),null)
      assert.equal(net.faceCount,n)
    } finally {net.delete()}
  }
}

function testPNurbsFilledCreases (runtime, source, inner, outer) {
  const original = runtime.nodecSubDControlPoints(source)
  const rim = new Set(inner)
  const outside = new Set(outer)
  const spoke = original.edgeIds.find(id => !rim.has(id) && !outside.has(id))
  assert(spoke !== undefined)
  const creased = source.withEdgeCreases([spoke, ...inner], true)
  let filled, reopened
  try {
    filled = creased.withHoleFilled(inner)
    assert(filled?.isValid)
    reopened = runtime.CommonObject.decode(filled.encode())
    for (const shape of [source, creased, filled, reopened]) {
      const unfilled = shape === source || shape === creased
      const edges = shape.edges()
      try {
        const seen = new Set()
        for (let i = 0; i < edges.count; i++) {
          const edge = i ? edges.next() : edges.first()
          try {
            seen.add(edge.id)
            const crease = outside.has(edge.id) || (unfilled && rim.has(edge.id)) ||
              (edge.id === spoke && shape !== source)
            assert.equal(edge.isCrease, crease, 'crease flag on edge ' + edge.id)
            if (rim.has(edge.id)) assert.equal(edge.faceCount, unfilled ? 1 : 2)
          } finally { edge.delete() }
        }
        assert(original.edgeIds.every(id => seen.has(id)))
      } finally { edges.delete() }
    }
  } finally {
    reopened?.delete()
    filled?.delete()
    creased.delete()
  }
}

function testPNurbsInterpolate (runtime, run, plane) {
  const solve = (id, inputs) => run('nodexformc', id, inputs)[0][0]
  const interpolate = '9650ff7c-1d76-429b-824b-8f10d26964f9'
  const ball = solve('b1b26a5c-719b-4337-8780-d7baafa4ad06', [[plane],[2],[3]])
  const target = [1.25,2.5,-0.75]
  const pulled = solve('23654e35-7a25-4b34-b296-9947efc50d6c',
    [[ball],[0],[{__geo:'panda.point',data:target}],[true]])
  const surfaceNet = runtime.CommonObject.decode(solve(interpolate,[[pulled],[true]]).data)
  const originalNet = runtime.CommonObject.decode(solve(interpolate,[[ball],[true]]).data)
  try {
    assert(surfaceNet instanceof runtime.PNurbs && surfaceNet.isSolid)
    const original = controlPoints.read(runtime,originalNet).points
    assert(original[0].every(value=>Math.abs(value+2/Math.sqrt(3))<1e-11))
    controlPoints.read(runtime,surfaceNet).points.forEach((p,i) => {
      const expected = i === 0 ? target : original[i]
      assert(Math.hypot(...p.map((value,k)=>value-expected[k]))<1e-10)
    })
  } finally { originalNet.delete(); surfaceNet.delete() }
  const box = solve('b1b26a5c-719b-4337-8780-d7baafa4ad01', [[plane],[2],[6],[6],[1]])
  const pullToPoint = (packet, indices) => solve('23654e35-7a25-4b34-b296-9947efc50d6c',
    [[packet],indices,[{__geo:'panda.point',data:[2,3,4]}],[true]])
  // Neighboring limit samples can coincide while their control vertices stay distinct.
  const together = runtime.CommonObject.decode(pullToPoint(box,[0,14]).data)
  try {
    const successive = runtime.CommonObject.decode(pullToPoint(pullToPoint(box,[0]),[14]).data)
    try {
      assert(together.isValid && together.isSolid)
      const expected = controlPoints.read(runtime,successive).points
      const actual = controlPoints.read(runtime,together).points
      assert.equal(actual.length,98)
      assert(Math.hypot(...actual[0].map((x,k)=>x-actual[14][k])) > 1e-6)
      actual.forEach((p,i) => assert(Math.hypot(...p.map((x,k)=>x-expected[i][k])) < 1e-10))
    } finally { successive.delete() }
  } finally { together.delete() }
  const boxNet = runtime.CommonObject.decode(box.data)
  try {
    const cage = runtime.nodecSubDControlPoints(boxNet)
    const rim = cage.edges.flatMap(([a,b],i) => {
      const pa = cage.points[a], pb = cage.points[b]
      const onRim = pa[2] === 2 && pb[2] === 2 &&
        [0,1].some(axis => pa[axis] === pb[axis] && Math.abs(pa[axis]) === 2)
      return onRim ? [cage.edgeIds[i]] : []
    })
    assert.equal(rim.length,24)
    const creased = solve('fb6bc9e0-96f4-458f-940f-016c33b9be08',[[box],rim])
    const limit = solve(interpolate,[[creased],[true]])
    const restored = runtime.CommonObject.decode(solve(interpolate,[[limit],[false]]).data)
    try {
      const output = runtime.nodecSubDControlPoints(restored)
      assert.deepEqual(output.edgeIds,cage.edgeIds)
      output.points.forEach((p,i) => assert(Math.hypot(...p.map((x,k)=>x-cage.points[i][k]))<1e-10))
      const edges = restored.edges()
      try {
        for (const id of rim) {
          const edge = edges.get(id)
          try { assert(edge.isCrease) } finally { edge.delete() }
        }
      } finally { edges.delete() }
    } finally { restored.delete() }
  } finally { boxNet.delete() }
  const junctionBox = solve('b1b26a5c-719b-4337-8780-d7baafa4ad01', [[plane],[2],[2],[2],[2]])
  const junctionNet = runtime.CommonObject.decode(junctionBox.data)
  try {
    const cage = runtime.nodecSubDControlPoints(junctionNet)
    const creases = cage.edges.flatMap(([a,b],i) => {
      const p = cage.points[a], q = cage.points[b]
      const outerEdge = p.filter((x,k)=>Math.abs(x)===2 && x===q[k]).length === 2
      const cornerFace = [p,q].every(([x,y,z])=>x<=0 && y<=0 && z===2)
      return outerEdge || cornerFace ? [cage.edgeIds[i]] : []
    })
    const tee = cage.points.findIndex(([x,y,z])=>x===0 && y===-2 && z===2)
    assert(tee>=0 && creases.length===26)
    const marked = solve('fb6bc9e0-96f4-458f-940f-016c33b9be08',[[junctionBox],creases])
    const displaced = solve('23654e35-7a25-4b34-b296-9947efc50d6c',
      [[marked],[tee],[{__geo:'panda.point',data:[0,-2,3]}],[false]])
    const fitted = runtime.CommonObject.decode(solve(interpolate,[[displaced],[true]]).data)
    try {
      assert(fitted.isValid && fitted.isSolid)
      const [x,y,z] = runtime.nodecSubDControlPoints(fitted).points[tee]
      assert(Math.hypot(x,y+2,z-(2+47/48))<1e-10)
    } finally { fitted.delete() }
  } finally { junctionNet.delete() }
  const dartBox = runtime.CommonObject.decode(junctionBox.data)
  try {
    const cage = runtime.nodecSubDControlPoints(dartBox)
    const onChain = ([,y,z]) => y===-2 && z===-2
    const chain = cage.edges.flatMap(([a,b],i) =>
      onChain(cage.points[a]) && onChain(cage.points[b]) ? [cage.edgeIds[i]] : [])
    const tip = cage.points.findIndex(p=>onChain(p) && p[0]===-2)
    assert(chain.length===2 && tip>=0)
    const marked = solve('fb6bc9e0-96f4-458f-940f-016c33b9be08',[[junctionBox],chain])
    const tipSample = packet => {
      const net = runtime.CommonObject.decode(solve(interpolate,[[packet],[true]]).data)
      try { return runtime.nodecSubDControlPoints(net).points[tip] } finally { net.delete() }
    }
    const before = tipSample(marked)
    const moved = solve('23654e35-7a25-4b34-b296-9947efc50d6c',
      [[marked],[tip],[{__geo:'panda.point',data:[-2,-2,-1]}],[false]])
    const after = tipSample(moved)
    assert(Math.abs(after[2]-before[2]-43/108)<1e-10)
    const target = [before[0],before[1],before[2]+0.4]
    const pulled = solve('23654e35-7a25-4b34-b296-9947efc50d6c',
      [[marked],[tip],[{__geo:'panda.point',data:target}],[true]])
    assert(Math.hypot(...tipSample(pulled).map((x,k)=>x-target[k]))<1e-10)
  } finally { dartBox.delete() }
  const flat = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[plane],[3],[3],[3],[true]])
  const source = runtime.CommonObject.decode(flat.data)
  const points = source.points()
  const close = (p,q) => assert(Math.hypot(...p.map((x,k)=>x-q[k]))<1e-10)
  try {
    points.makeRational()
    for (let u=0;u<6;u++) for (let v=0;v<6;v++) {
      const [x,y] = points.get(u,v), w = .6+.09*((v*6+u)%7)
      points.set(u,v,[w*x,w*y,w*Math.sin(v*6+u),w])
    }
    const packet = {__geo:'panda.geometry',data:source.encode()}
    const local = solve('101cb5b2-014f-5313-85ac-299cc10bddd5', [[packet],[5]])
    for (const input of [packet,local]) {
      const original = runtime.CommonObject.decode(input.data)
      const forward = runtime.CommonObject.decode(solve(interpolate,[[input],[false]]).data)
      const backward = runtime.CommonObject.decode(solve(interpolate,[[input],[true]]).data)
      const cage = controlPoints.read(runtime,original)
      const reverseCage = controlPoints.read(runtime,backward)
      try {
        for (const item of [forward,backward]) {
          assert(item.isValid)
          const weights=controlPoints.read(runtime,item).weights
          weights.forEach((w,i)=>assert(Math.abs(w-cage.weights[i])<1e-12))
        }
        for (const u of [0,1,2,3]) for (const v of [0,1,2,3]) {
          const index = [0,2,3,5]
          const id = input===local ? 6*index[v]+index[u] : 6*index[u]+index[v]
          close(forward.pointAt(u,v),cage.points[id])
          close(reverseCage.points[id],original.pointAt(u,v))
        }
      } finally { backward.delete(); forward.delete(); original.delete() }
    }
  } finally { points.delete(); source.delete() }
  const cylinderId = 'b1b26a5c-719b-4337-8780-d7baafa4ad02'
  const layoutId = '65f9a063-b4bf-461c-9aa4-d2118b52a005'
  const cylinder = solve(cylinderId,[[plane],[2],[6],[7],[5]])
  const selected = solve(layoutId,[[cylinder],[1],[1]])
  const shape = runtime.CommonObject.decode(solve(interpolate,[[selected],[false]]).data)
  try {
    const rings = runtime.nodecPNurbsReadRingCage(shape)
    assert.equal(rings.positions.length,7*8*3)
    assert.deepEqual(runtime.nodecPNurbsSurfaceLayout(shape,0,[]).ids,[0])
    close(shape.pointAt(2,0),shape.pointAt(2,7))
  } finally { shape.delete() }
  for (const [suffix,inputs] of [
    ['03',[[plane],[2],[6],[7],[5]]], ['04',[[plane],[2],[7],[5]]],
    ['05',[[plane],[6],[2],[7],[5]]]
  ]) {
    const primitive=solve(cylinderId.slice(0,-2)+suffix,inputs)
    const input=solve('354b20e6-7d3e-4d78-a520-0648380cf719',[[primitive],[0,5],[1.7]])
    const original=runtime.CommonObject.decode(input.data)
    const backwards=runtime.CommonObject.decode(solve(interpolate,[[input],[true]]).data)
    const forward=runtime.CommonObject.decode(solve(interpolate,[[input],[false]]).data)
    try {
      const before=controlPoints.read(runtime,original), after=controlPoints.read(runtime,backwards)
      assert.deepEqual([...after.weights],[...before.weights])
      const torus=suffix==='05'
      for (let j=0;j<(torus?5:6);j++) for (let i=0;i<7;i++) {
        const row=torus || j===0 ? j : j===5 ? j+2 : j+1
        const id=7*row+i
        const uv=torus ? [i,j] : [j,(7-i)%7]
        close(before.points[id],forward.pointAt(...uv))
        close(after.points[id],original.pointAt(...uv))
      }
    } finally { original.delete(); backwards.delete(); forward.delete() }
  }
}

function testPNurbsPull (runtime, run, plane, point) {
  const solve = (id, inputs) => run('nodexformc', id, inputs)[0][0]
  const patch = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[plane],[3],[3],[3],[true]])
  const read = packet => {
    const shape = runtime.CommonObject.decode(packet.data)
    try { return controlPoints.read(runtime, shape).points } finally { shape.delete() }
  }
  const before = read(patch)
  const [x,y,z] = before[0]
  const up = point(x,y,z+1), down = point(x,y,z-1)
  const pull = (targets, mode) => solve('23654e35-7a25-4b34-b296-9947efc50d6c',
    [[patch],[0,1,6],targets,[mode]])
  const cloud = new runtime.PointCloud([[x+5,y,z],[x,y,z]])
  try {
    const packet = {__geo:'panda.geometry',data:cloud.encode(),pickTransform:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,2,1]}
    assert.deepEqual(read(pull([packet],false))[0],[x,y,z+2])
  } finally { cloud.delete() }
  for (const dir of [1,-1]) {
    const ordered = dir === 1 ? [up,down] : [down,up]
    const after = read(pull([point(20,20,20), ...ordered], false))
    before.forEach(([a,b,c],i) => {
      assert.deepEqual(after[i], [a,b,c+([0,1,6,7].includes(i) ? dir : 0)])
    })
  }
  const targets = [
    { __geo:'panda.line', data:[x-1,y,z+2,x+1,y,z+2] },
    solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[{...plane,data:[0,0,2,...plane.data.slice(3)]}],[5],[3],[3],[true]])
  ]
  const mesh = new runtime.Mesh()
  try {
    const vertices = mesh.vertices(), faces = mesh.faces()
    try {
      vertices.add(x-2,y-2,2); vertices.add(x+2,y-2,2); vertices.add(x,y+3,2)
      faces.addTriFace(0,1,2)
      targets.push({__geo:'panda.geometry',data:mesh.encode()})
    } finally { faces.delete(); vertices.delete() }
  } finally { mesh.delete() }
  targets.push(solve('c7184519-873d-4d18-8b07-53a772f8d142', [[targets[1]]]))
  for (const target of targets) {
    const shape = runtime.CommonObject.decode(pull([target], true).data)
    try {
      const actual = shape.pointAt(0,0)
      assert(Math.hypot(...actual.map((v,i)=>v-[x,y,2][i]))<1e-7, `target ${targets.indexOf(target)}: ${actual}, expected ${[x,y,2]}`)
    }
    finally { shape.delete() }
  }
  assert.deepEqual(read(patch),before)
}

function testPNurbsMeshTextureSeam (m, run, id) {
  const quads = [[[0,2],[3,2],[3,6],[0,6]], [[3,2],[7,2],[7,6],[3,6]]]
  for (const kind of ['separate faces', 'n-gon with UV seam', 'welded n-gon']) {
    const welded = kind === 'welded n-gon'
    for (const textured of [false, true]) check(kind, welded, textured)
  }
  function check (kind, welded, textured) {
    const mesh = new m.Mesh(), vertices = mesh.vertices(), faces = mesh.faces(), uv = mesh.textureCoordinates()
    const charts = quads.map((quad, side) => new Map(quad.map(([x,y]) =>
      [[x,y].join(','), [x / 8 + (welded ? 0 : side * 2), y / 8 + x * x / 64]])))
    function verify (shape) {
      assert.equal(shape.vertexCount, 6)
      assert.equal(shape.faceCount, welded ? 1 : 2)
      const iter = shape.faces()
      try {
        assert.equal(iter.count, shape.faceCount)
        for (let index = 0; index < iter.count; index++) {
          const face = index === 0 ? iter.first() : iter.next()
          try {
            assert.equal(face.texturePointsAreSet, textured)
            if (textured) {
              const chart = charts[face.controlNetCenterPoint[0] > 3 ? 1 : 0]
              assert.equal(face.edgeCount, welded ? 6 : 4)
              assert(face.controlNetCenterNormal[2] > 0.99)
              for (let corner = 0; corner < face.edgeCount; corner++) {
                const xy = face.controlNetPoint(corner).slice(0,2)
                const key = xy.join(',')
                const expected = welded ? charts[0].get(key) || charts[1].get(key) : chart.get(key)
                assert.deepEqual(face.texturePoint(corner).slice(0,2), expected)
              }
            }
          } finally { face.delete() }
        }
      } finally { iter.delete() }
    }
    try {
      const keys = new Map()
      quads.forEach((quad, side) => {
        const indices = []
        for (const [x,y] of quad) {
          const key = [x,y].join(',')
          if (!welded || !keys.has(key)) {
            keys.set(key, vertices.add(x,y,1))
            if (textured) uv.add(...charts[side].get(key))
          }
          indices.push(keys.get(key))
        }
        faces.addQuadFace(...indices)
      })
      // Reverse the boundary relative to the constituent faces.
      if (kind !== 'separate faces') {
        const boundary = welded ? [3,2,5,4,1,0] : [3,2,6,5,1,0]
        assert.equal(mesh.addNgon(boundary,[0,1]), 0)
      }
      const [[packet]] = run('nodexformc', id, [[{ __geo:'panda.mesh', data:mesh.encode() }]])
      const shape = m.CommonObject.decode(packet.data), file = new m.File3dm()
      const table = file.objects(), attrs = new m.ObjectAttributes()
      try {
        verify(shape)
        table.add(shape, attrs)
        const saved = m.File3dm.fromByteArray(file.toByteArray()), objects = saved.objects()
        const obj = objects.get(0), loaded = obj.geometry()
        try { verify(loaded) }
        finally { loaded.delete(); obj.delete(); releaseClassHandle(objects); saved.delete() }
      } finally { attrs.delete(); releaseClassHandle(table); file.delete(); shape.delete() }
    } finally { uv.delete(); faces.delete(); vertices.delete(); mesh.delete() }
  }
}

function testPNurbsBrepConversion (m, run, manifests, id) {
  const box = new m.BoundingBox([2,-3,4],[11,7,16])
  const brep = m.Brep.createFromBoundingBox(box)
  const packet = geometry => ({ __geo:'panda.brep', data:geometry.encode() })
  const node = manifests.find(p => p.id === 'nodexformc').nodes.find(n => n.id === id)
  assert.equal(node.outputs[0].access, 'list')
  try {
    for (const flip of [false,true]) {
      if (flip) brep.flip()
      const [outputs] = run('nodexformc', id, [[packet(brep)]])
      const faces = brep.faces()
      try {
        assert.equal(outputs.length, 6)
        for (const [i, value] of outputs.entries()) {
          const face = faces.get(i), surface = face.underlyingSurface()
          const edited = m.CommonObject.decode(value.data)
          try {
            assert.equal(value.__geo, 'panda.pnurbs')
            const [u0,u1] = surface.domain(0), [v0,v1] = surface.domain(1)
            const reversed = face.orientationIsReversed
            for (const [a,b] of [[0,0],[1,1],[0.2,0.65]]) {
              const u = u0 + a*(u1-u0), v = v0 + b*(v1-v0)
              const expected = surface.pointAt(u,v), normal = surface.normalAt(u,v)
              const s = reversed ? -u : u
              const actual = edited.pointAt(s,v), direction = edited.normalAt(s,v)
              assert(Math.hypot(...actual.map((x,k) => x-expected[k])) < 1e-10)
              assert(direction.reduce((dot,x,k) => dot+x*normal[k],0)*(reversed ? -1 : 1) > 0.999999)
            }
          } finally { edited.delete(); surface.delete(); face.delete() }
        }
      } finally { faces.delete() }
    }
  } finally { brep.delete(); box.delete() }

  // A triangular prism has three rectangular walls followed by trimmed caps.
  const profile = new m.PolylineCurve([[0,0,0],[2,0,0],[1,1,0],[0,0,0]])
  const extrusion = m.Extrusion.create(profile, 2, true)
  const mixed = extrusion.toBrep(true)
  try {
    assert(mixed.isValid)
    const result = global.PandaUIPackageExecution.execute(m, { ...node.execution, inputs:[{ path0:['{0}',[packet(mixed)]] }] })
    assert.match(result.runtimeMessages.errors.join(' '), /face 4 is trimmed/i)
    assert.deepEqual(Object.values(result.outputs[0]).flatMap(b => b[1]), [])
  } finally { mixed.delete(); extrusion.delete(); profile.delete() }
}

function testPNurbsCurvatureGraphEdges (m, run, plane, manifests, tree) {
  const layoutId = '65f9a063-b4bf-461c-9aa4-d2118b52a005'
  const graphId = '65f9a063-b4bf-461c-9aa4-d2118b52a010'
  const solve = (id, inputs) => run('nodexformc',id,inputs)
  const graph = (shape,action,ids=[]) => solve(graphId,[[shape],ids,[action]])
  // A rational quarter cylinder has an exact radius of five. Its axial
  // control edge has zero curvature, including at its two endpoints.
  const quarter = m.NurbsSurface.create(3,true,3,2,3,2)
  const points = quarter.points(), u = quarter.knotsU(), v = quarter.knotsV()
  try {
    u.createUniformKnots(1)
    v.createUniformKnots(1)
    for (const [i,x,y,w] of [[0,5,0,1],[1,5,5,Math.SQRT1_2],[2,0,5,1]]) {
      for (let j=0;j<2;j++) points.set(i,j,[x*w,y*w,2*j*w,w])
    }
    const convert = manifests.find(p=>p.id==='nodexformc').nodes.find(n=>n.name==='Convert to PNurbs')
    const [[patch]] = solve(convert.id,[[{__geo:'panda.surface',data:quarter.encode()}]])
    for (const id of [0,1]) {
      const [[marked]] = graph(patch,1,[id])
      const surface = m.CommonObject.decode(marked.data)
      try {
        const comb = m.nodecPNurbsCurvatureComb(surface)
        if (id===1) { assert.equal(comb,null); continue }
        assert.deepEqual(comb.unavailable,[])
        const {origin,positions} = comb
        assert.equal(positions.length,198)
        for (let tooth=0;tooth<=16;tooth++) {
          const i=tooth===0 ? 0 : tooth*12-6
          const x=origin[0]+positions[i], y=origin[1]+positions[i+1]
          const dx=positions[i+3]-positions[i], dy=positions[i+4]-positions[i+1]
          assert(Math.abs(Math.hypot(x,y)-5)<2e-6)
          assert(Math.abs(dx-0.005*54*x/25)<1e-6 && Math.abs(dy-0.005*54*y/25)<1e-6)
          assert.equal(positions[i+2],positions[i+5])
        }
      } finally { surface.delete() }
    }
  } finally { v.delete(); u.delete(); points.delete(); quarter.delete() }
  const layout = (shape,action,ids=[]) => solve(layoutId,[[shape],ids,[action]])
  const cylinder = solve('b1b26a5c-719b-4337-8780-d7baafa4ad02',[[plane],[2],[6],[8],[6]])[0][0]
  const [[weightedCylinder]] = solve('354b20e6-7d3e-4d78-a520-0648380cf719',[[cylinder],[0],[2.5]])
  const [[weightedMark]] = graph(weightedCylinder,1,[1])
  const [[exactChart]] = solve('101cb5b2-014f-5313-85ac-299cc10bddd5',[[weightedCylinder],[1]])
  const weightedNet = m.CommonObject.decode(weightedMark.data), chart = m.CommonObject.decode(exactChart.data)
  const rim = chart.isoCurve(1,0), bounds = weightedNet.getBoundingBox()
  try {
    const scale = 0.005*bounds.max.reduce((sum,x,i)=>sum+(x-bounds.min[i])**2,0)
    const comb = m.nodecPNurbsCurvatureComb(weightedNet)
    assert.deepEqual(comb.unavailable,[])
    assert.equal(comb.positions.length,198)
    for (let i=0;i<=16;i++) {
      const t=8-i/16, p=rim.pointAt(t), k=rim.curvatureAt(t)
      const start=i ? i*12-6 : 0
      for (let d=0;d<3;d++) {
        const base=comb.origin[d]+comb.positions[start+d], tip=comb.origin[d]+comb.positions[start+3+d]
        assert(Math.abs(base-p[d])<2e-6 && Math.abs(tip-p[d]+scale*k[d])<2e-6)
      }
    }
  } finally { bounds.delete(); rim.delete(); chart.delete(); weightedNet.delete() }
  const original = m.CommonObject.decode(cylinder.data)
  try {
    const cage = controlPoints.read(m,original,true)
    const corners = cage.faces[0].corners
    const sideIds = corners.map((a,i) => {
      const b = corners[(i+1)%corners.length]
      return cage.edgeIds[cage.edges.findIndex(([p,q]) => p===a && q===b || p===b && q===a)]
    })
    const remote = cage.edgeIds.findLast(id => !sideIds.includes(id))
    for (const node of ['101cb5b2-014f-5313-85ac-299cc10bddd5','9caeb26c-e738-5b00-8c41-b2a7c7c0c5c6']) {
      for (const side of sideIds) {
        const [[marked]] = graph(layout(cylinder,1,[side])[0][0],1,[side,remote])
        const [[result]] = solve(node,[[marked],[cage.faces[0].id]])
        const children = layout(result,0)[1], all = graph(result,0)[1]
        assert.equal(children.length,2)
        assert.equal(all.length,3)
        assert(children.every(id => all.includes(id)))
        const refined = m.CommonObject.decode(result.data)
        const file = new m.File3dm(), objects = file.objects(), attrs = new m.ObjectAttributes()
        try {
          objects.add(refined,attrs)
          const saved = m.File3dm.fromByteArray(file.toByteArray()), table = saved.objects()
          const entry = table.get(0), geometry = entry.geometry()
          try {
            assert.deepEqual(m.nodecPNurbsCurvatureGraphEdges(geometry,0,[]).ids,all)
            assert.deepEqual(m.nodecPNurbsSurfaceLayout(geometry,0,[]).ids,children)
          } finally { geometry.delete(); entry.delete(); releaseClassHandle(table); saved.delete() }
        } finally { attrs.delete(); releaseClassHandle(objects); file.delete(); refined.delete() }
      }
    }
    // Only the rim segment of the removed end face disappears.
    const rim = sideIds[0]
    const [[selected]] = graph(cylinder,1,[rim,remote])
    const [[opened]] = solve('3276171f-cb58-4f7d-8e0d-e35d66cb3595',[[selected],[cage.faces[0].id]])
    assert.deepEqual(graph(opened,0)[1],[remote])
    const isolated = cage.faces[9]
    const seam = cage.edgeIds.filter((_, i) => cage.edges[i].every(v => isolated.corners.includes(v)))
    assert.equal(seam.length,4)
    const layoutMarks = [seam[0],remote].sort((a,b)=>a-b)
    const [[both]] = graph(layout(cylinder,1,layoutMarks)[0][0],1,seam)
    const operations = [
      ['55fc8484-726b-5515-add2-e1266232ce47',seam],
      ['d07971b1-1f56-514a-a449-e97fdbc8e7d6',[isolated.id,cage.faces.at(-1).id]]
    ]
    for (const [node,selection] of operations) {
      const [parts] = solve(node,[[both],selection])
      assert.equal(parts.length,2)
      const file = new m.File3dm(), objects = file.objects(), attrs = new m.ObjectAttributes()
      try {
        for (const part of parts) {
          const net = m.CommonObject.decode(part.data)
          try { objects.add(net,attrs) } finally { net.delete() }
        }
        const saved = m.File3dm.fromByteArray(file.toByteArray()), table = saved.objects()
        const found = []
        try {
          for (let i=0;i<parts.length;i++) {
            const obj=table.get(i), net=obj.geometry()
            try {
              const existing=new Set(controlPoints.read(m,net,true).edgeIds)
              const members=m.nodecPNurbsCurvatureGraphEdges(net,0,[]).ids
              assert.deepEqual(members,seam.filter(id=>existing.has(id)).sort((a,b)=>a-b))
              assert.deepEqual(m.nodecPNurbsSurfaceLayout(net,0,[]).ids,layoutMarks.filter(id=>existing.has(id)))
              found.push(...members)
            } finally { net.delete(); obj.delete() }
          }
          assert.deepEqual(found.sort((a,b)=>a-b),[...seam].sort((a,b)=>a-b))
        } finally { releaseClassHandle(table); saved.delete() }
      } finally { attrs.delete(); releaseClassHandle(objects); file.delete() }
    }
  } finally { original.delete() }
  for (const tensor of [true,false]) {
    const [[shape]] = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[3],[3],[3],[tensor]])
    const [[layout]] = solve(layoutId,[[shape],[2],[1]])
    const [[marked],ids] = graph(layout,1,[4,1,4])
    assert.deepEqual(ids,[1,4])
    assert.deepEqual(graph(layout,0)[1],[])
    const geometry = m.CommonObject.decode(marked.data), file = new m.File3dm()
    const table = file.objects(), attrs = new m.ObjectAttributes()
    try {
      table.add(geometry,attrs)
      const saved = m.File3dm.fromByteArray(file.toByteArray()), objects = saved.objects()
      const item = objects.get(0), restored = item.geometry()
      try {
        const [[kept],members] = graph({...marked,data:restored.encode()},0)
        assert.deepEqual(members,ids)
        const [[cleared],empty] = graph(kept,2)
        assert.deepEqual(empty,[])
        assert.deepEqual(graph(cleared,0)[1],[])
        assert.deepEqual(solve(layoutId,[[cleared],[],[0]])[1],[2])
        const entry=manifests.find(p=>p.id==='nodexformc').nodes.find(n=>n.id===graphId)
        for (const [edges,action] of [[[999999],1],[[],1],[[],3]]) {
          const result=global.PandaUIPackageExecution.execute(m,{...entry.execution,inputs:[[kept],edges,[action]].map(tree)})
          assert(result.runtimeMessages.errors.length)
        }
      } finally { restored.delete(); item.delete(); releaseClassHandle(objects); saved.delete() }
    } finally { attrs.delete(); releaseClassHandle(table); file.delete(); geometry.delete() }
  }
}

function testPNurbsSurfaceLayout (runtime, run, plane, manifests, tree) {
  const id = '65f9a063-b4bf-461c-9aa4-d2118b52a005'
  const make = (node, inputs) => run('nodexformc', node, inputs)[0][0]
  const layout = (shape, action, edges = []) => run('nodexformc', id, [[shape], edges, [action]])
  const planeId = 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042'
  const patch = make(planeId, [[plane],[3],[3],[3],[true]])
  const torus = make('b1b26a5c-719b-4337-8780-d7baafa4ad05', [[plane],[4],[1],[8],[6]])
  let [[marked]] = layout(torus,1,[1,9,49])
  for (let level=0;level<=2;level++) {
    const geometry=runtime.CommonObject.decode(marked.data)
    const file=new runtime.File3dm(), table=file.objects(), attrs=new runtime.ObjectAttributes()
    try {
      table.add(geometry,attrs)
      const saved=runtime.File3dm.fromByteArray(file.toByteArray()), objects=saved.objects()
      const item=objects.get(0), restored=item.geometry()
      try {
        const reopened={...marked,data:restored.encode()}
        assert.deepEqual(layout(reopened,0)[1],layout(marked,0)[1])
        const brep=runtime.nodecPNurbsToNurbs(restored)
        try {
          assert(brep?.isValid && brep.isSolid)
          const faces=brep.faces()
          try { assert.equal(faces.count,2) } finally { faces.delete() }
        } finally { brep?.delete() }
        if (level<2) marked=make('101cb5b2-014f-5313-85ac-299cc10bddd5', [[reopened],[1]])
      } finally { restored.delete(); item.delete(); releaseClassHandle(objects); saved.delete() }
    } finally { attrs.delete(); releaseClassHandle(table); file.delete(); geometry.delete() }
  }
  const local = make('101cb5b2-014f-5313-85ac-299cc10bddd5', [[patch],[5]])
  for (const packet of [patch, local]) {
    const source = runtime.CommonObject.decode(packet.data)
    try {
      const { positions, ids } = runtime.nodecPNurbsExtractControlEdges(source)
      // Local refinement moves these cage grips from -0.5 toward -2/3.
      const onFirstInteriorLine = value => value >= -0.68 && value <= -0.49
      const horizontal = [], vertical = []
      for (let i=0;i<ids.length;i++) {
        const [x,y,,xx,yy] = positions.subarray(i*6,i*6+6)
        if (onFirstInteriorLine(y) && onFirstInteriorLine(yy)) horizontal.push(ids[i])
        if (onFirstInteriorLine(x) && onFirstInteriorLine(xx)) vertical.push(ids[i])
      }
      assert.equal(horizontal.length,packet===local ? 4 : 3)
      assert.equal(vertical.length,horizontal.length)
      for (const [edges, count] of [[[horizontal[0]],2], [vertical,2],
        [[...horizontal,vertical[0]],3], [[...horizontal,...vertical],4]]) {
        const edited = runtime.CommonObject.decode(runtime.nodecPNurbsSurfaceLayout(source,1,edges).geometry)
        const brep = runtime.nodecPNurbsToNurbs(edited)
        try {
          assert(brep?.isValid)
          const faces = brep.faces()
          try {
            assert.equal(faces.count,count)
            let area=0
            for (let i=0;i<count;i++) {
              const face=faces.get(i)
              try {
                const [u0,u1]=face.domain(0), [v0,v1]=face.domain(1)
                area+=(u1-u0)*(v1-v0)
                const u=(u0+u1)/2,v=(v0+v1)/2
                assert(Math.hypot(...face.pointAt(u,v).map((x,k)=>x-source.pointAt(u,v)[k]))<1e-10)
              } finally { face.delete() }
            }
            assert(Math.abs(area-9)<1e-10)
          } finally { faces.delete() }
        } finally { brep?.delete(); edited.delete() }
      }
    } finally { source.delete() }
  }
  for (const [shape, defaultCount, first] of [
    [make(planeId, [[plane],[3],[3],[3],[false]]),0,1], [patch,0,0], [local,0,0],
    [make('b1b26a5c-719b-4337-8780-d7baafa4ad01', [[plane],[2],[8],[6],[1]]),20,1],
    [make('b1b26a5c-719b-4337-8780-d7baafa4ad06', [[plane],[2],[8]]),24,1],
    [make('b1b26a5c-719b-4337-8780-d7baafa4ad05', [[plane],[4],[1],[8],[6]]),0,0]
  ]) {
    assert.equal(layout(shape,3)[1].length,defaultCount)
    const [[edited],selected] = layout(shape,1,[first+1,first,first+1])
    assert.deepEqual(selected,[first,first+1])
    const file = new runtime.File3dm(), objects = file.objects(), attrs = new runtime.ObjectAttributes()
    const geometry = runtime.CommonObject.decode(edited.data)
    try {
      objects.add(geometry,attrs)
      const saved = runtime.File3dm.fromByteArray(file.toByteArray()), table = saved.objects()
      const obj = table.get(0), loaded = obj.geometry()
      try {
        const reopened = {__geo:'panda.geometry',data:loaded.encode()}
        assert.deepEqual(layout(reopened,0)[1],selected)
        const [[cleared]] = layout(reopened,2)
        assert.deepEqual(layout(cleared,0)[1],[])
      } finally { loaded.delete(); obj.delete(); releaseClassHandle(table); saved.delete() }
    } finally { geometry.delete(); attrs.delete(); releaseClassHandle(objects); file.delete() }
    assert.deepEqual(layout(shape,0)[1],[])
  }
  const node = manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===id)
  for (const [edges,action] of [[[999999],1],[[],1],[[],4]]) {
    const result = global.PandaUIPackageExecution.execute(runtime,{
      ...node.execution, inputs:[[patch],edges,[action]].map(tree)
    })
    assert(result.runtimeMessages.errors.length)
  }
}

function testPNurbsEdgeSurfaceCurves (runtime) {
  const { net, inner, outer } = require('./helpers/pnurbs-hole-fixture.cjs')(runtime, 12)
  const filled = net.withHoleFilled(inner), edges = filled.edges()
  let patchEdges = 0
  try {
    for (let i = 0; i < edges.count; i++) {
      const edge = i ? edges.next() : edges.first()
      try {
        const boundary = outer.includes(edge.id)
        if (!boundary) {
          const curve = edge.surfaceCurve(true)
          if (!curve) continue
          const a = edge.vertex(0), b = edge.vertex(1)
          try {
            for (const [actual, expected] of [[curve.pointAtStart, a.surfacePoint], [curve.pointAtEnd, b.surfacePoint]]) {
              assert(Math.hypot(...actual.map((v,k) => v-expected[k])) < 1e-10)
            }
            patchEdges++
          } finally { a.delete(); b.delete(); curve.delete() }
          continue
        }
        const a = edge.vertex(0), b = edge.vertex(1)
        const clamped = edge.surfaceCurve(true), uniform = edge.surfaceCurve(false)
        try {
          assert(clamped?.isValid && uniform?.isValid)
          assert.equal(clamped.degree, 3)
          assert.deepEqual(clamped.domain, [0,1])
          const knots = clamped.knots(), originalKnots = uniform.knots()
          try {
            assert(knots.isClampedStart && knots.isClampedEnd)
            assert(!originalKnots.isClampedStart && !originalKnots.isClampedEnd)
          } finally { knots.delete(); originalKnots.delete() }
          const near = (p,q) => Math.hypot(...p.map((x,k) => x-q[k])) < 1e-10
          assert(near(clamped.pointAtStart, a.surfacePoint))
          assert(near(clamped.pointAtEnd, b.surfacePoint))
          for (const t of [0,.125,.5,.875,1]) assert(near(clamped.pointAt(t), uniform.pointAt(t)))
          assert(!near(clamped.pointAt(.5), a.surfacePoint.map((x,k) => (x+b.surfacePoint[k])/2)))
        } finally { clamped?.delete(); uniform?.delete(); a.delete(); b.delete() }
      } finally { edge.delete() }
    }
    assert.equal(patchEdges, 6)
  } finally { edges.delete(); filled.delete(); net.delete() }
}

function testPNurbsRectangularHoles (runtime) {
  // XY coordinates identify the directed face loops, independent of vertex IDs.
  const examples = [
    [2, ['12 11 21 13', '21 31 32 33', '23 13 21 33']],
    [3, ['12 11 21 13', '31 41 42 43', '23 13 21 33', '31 43 33 21']],
    [4, ['12 11 21 13', '23 13 21', '41 51 52 53', '33 23 21 43', '41 53 43', '43 21 31 41']]
  ]
  const canonical = ring => {
    const first = ring.indexOf([...ring].sort()[0])
    return [...ring.slice(first), ...ring.slice(0, first)].join(' ')
  }
  for (const [width, expected] of examples) {
    const mesh = new runtime.Mesh(), vertices = mesh.vertices(), faces = mesh.faces()
    let source, filled
    try {
      const indices = new Map()
      for (let y = 0; y <= 4; y++) {
        for (let x = 0; x <= width + 2; x++) {
          if (y === 2 && x > 1 && x < width + 1) continue
          indices.set(x + ',' + y, vertices.count)
          vertices.add(x, y, 0.03 * x * y)
        }
      }
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < width + 2; x++) {
          if (x > 0 && x <= width && y > 0 && y < 3) continue
          const quad = [[x,y], [x+1,y], [x+1,y+1], [x,y+1]]
          faces.addQuadFace(...quad.map(p => indices.get(p.join(','))))
        }
      }
      source = runtime.nodecSubDFromMesh(mesh)
      const cage = runtime.nodecSubDControlPoints(source)
      const inner = cage.points.map(([x,y]) => x >= 1 && x <= width+1 && y >= 1 && y <= 3)
      const ids = cage.edges.flatMap(([a,b], i) => inner[a] && inner[b] ? [cage.edgeIds[i]] : [])
      filled = source.withHoleFilled(ids)
      assert(filled?.isValid)
      const result = controlPoints.read(runtime, filled, true)
      const actual = result.faces.slice(source.faceCount).map(face =>
        canonical(face.corners.map(i => result.points[i].slice(0,2).join(''))))
      assert.deepEqual(actual.sort(), expected.map(loop => canonical(loop.split(' '))).sort())
    } finally {
      filled?.delete()
      source?.delete()
      faces.delete()
      vertices.delete()
      mesh.delete()
    }
  }
}

function testPNurbsMerge (runtime, run, plane, manifests, tree) {
  const id = 'd45ed0ad-a095-58a0-8cb9-1ff0c1e34333'
  const makeGrid = (x, rows = 2) => run('nodexformc', 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
    [[{ ...plane, data: [x,1,...plane.data.slice(2)] }],[2],[2],[rows],[false]])[0][0]
  const atX = (net, x) => {
    const cage = controlPoints.read(runtime, net)
    return cage.edgeIds.filter((_, i) => cage.edges[i].every(v => cage.points[v][0] === x))
  }
  const left = makeGrid(1), right = makeGrid(5)
  const first = runtime.CommonObject.decode(left.data), second = runtime.CommonObject.decode(right.data)
  try {
    const a = atX(first, 2), b = atX(second, 4)
    assert.equal(a.length, 2)
    assert.equal(b.length, 2)
    for (const reverse of [false, true]) for (const midpoint of [false, true]) for (const crease of [false, true]) {
      const owners = reverse ? [right, left] : [left, right]
      const chains = reverse ? [b, a] : [a, b]
      const [[packet]] = run('nodexformc', id, [owners, [...chains[0]].reverse(), chains[1], [midpoint], [crease]])
      const net = runtime.CommonObject.decode(packet.data)
      const edges = net.edges()
      try {
        assert(net.isValid)
        assert.equal(net.faceCount, 8)
        assert.equal(net.vertexCount, 15)
        const seam = atX(net, midpoint ? 3 : reverse ? 2 : 4)
        assert.equal(seam.length, 2)
        for (const edgeId of seam) {
          const edge = edges.get(edgeId)
          try {
            assert.equal(edge.faceCount, 2)
            assert.equal(edge.isCrease, crease)
          } finally { edge.delete() }
        }
        const points = controlPoints.read(runtime, net).points
        for (const x of [0, 1, midpoint ? 3 : reverse ? 2 : 4, 5, 6]) {
          for (const y of [0, 1, 2]) assert(points.some(p => p[0] === x && p[1] === y && p[2] === 0))
        }
      } finally { edges.delete(); net.delete() }
    }
    const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === id)
    for (const rows of [1,3]) {
      const uneven = makeGrid(5, rows)
      const other = runtime.CommonObject.decode(uneven.data)
      try {
        for (const midpoint of [false,true]) for (const crease of [false,true]) {
          const [[packet]] = run('nodexformc', id, [[left,uneven],a,atX(other,4),[midpoint],[crease]])
          const joined = runtime.CommonObject.decode(packet.data)
          const table = joined.edges()
          try {
            assert(joined.isValid)
            assert.equal(joined.faceCount, 4 + rows * 2)
            assert.equal(joined.vertexCount, rows === 1 ? 13 : 19)
            const x = midpoint ? 3 : 4
            const seam = [[x,0],[crease ? (x + 5/3)/2 : x,1],[x,2]]
            if (rows === 3) {
              for (const y of [2/3,4/3]) seam.push([crease ? (x + 13/3)/2 : x,y])
            }
            seam.sort((p,q) => p[1]-q[1])
            const cage = controlPoints.read(runtime,joined)
            const indices = seam.map(([x,y]) => cage.points.findIndex(p => Math.hypot(p[0]-x,p[1]-y,p[2]) < 1e-9))
            assert(indices.every(index => index >= 0))
            for (let i=1;i<indices.length;i++) {
              const k = cage.edges.findIndex(pair => pair.includes(indices[i-1]) && pair.includes(indices[i]))
              assert(k >= 0)
              const edge = table.get(cage.edgeIds[k])
              try {
                assert.equal(edge.faceCount,2)
                assert.equal(edge.isCrease,crease)
              } finally { edge.delete() }
            }
          } finally { table.delete(); joined.delete() }
        }
      } finally { other.delete() }
    }
    for (const chain of [[a[0],a[0]], atX(first, 1), [a[0],99999], [a[0],atX(first, 0)[0]]]) {
      const inputs = [[left,right],chain,b,[true],[true]].map(tree)
      const result = global.PandaUIPackageExecution.execute(runtime, { ...node.execution, inputs })
      assert(result.runtimeMessages.errors.length > 0)
      assert(Object.values(result.outputs[0]).every(branch => branch[1].every(item => item == null)))
    }
    const mesh = new runtime.Mesh(), vertices = mesh.vertices(), faces = mesh.faces()
    try {
      for (const x of [0, 4]) {
        const index = vertices.count
        for (const [dx,y] of [[0,0],[1,0],[1,1],[0,1]]) vertices.add(x + dx, y, 0)
        faces.addQuadFace(index, index + 1, index + 2, index + 3)
      }
      const disconnected = runtime.nodecSubDFromMesh(mesh)
      try {
        const packet = { ...left, data: disconnected.encode() }
        const [[output]] = run('nodexformc', id, [[packet], atX(disconnected, 1), atX(disconnected, 4), [true], [true]])
        const joined = runtime.CommonObject.decode(output.data)
        try {
          assert(joined.isValid)
          assert.equal(joined.faceCount, 2)
          assert.equal(joined.vertexCount, 6)
          assert.equal(atX(joined, 2.5).length, 1)
          assert.equal(disconnected.vertexCount, 8)
        } finally { joined.delete() }
      } finally { disconnected.delete() }
    } finally { faces.delete(); vertices.delete(); mesh.delete() }
  } finally { first.delete(); second.delete() }
}

function testPNurbsWeld (runtime, run, plane) {
  const id = '8d8f6a31-5fb0-4f04-9f54-6c2f3f4d7a11'
  const makePlane = x => run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
    [[{ ...plane, data:[x,...plane.data.slice(1)] }],[2],[1],[1],[false]])[0][0]
  const left=makePlane(0), right=makePlane(2), distant=makePlane(20)
  const box = (x, spans) => run('nodexformc','b1b26a5c-719b-4337-8780-d7baafa4ad01',
    [[{ ...plane, data:[x,...plane.data.slice(1)] }],[1],[1],[spans],[spans]])[0][0]
  const wall = (sources, remove) => [sources,[],[],[true],[0.001],[],[false],...(remove===undefined ? [] : [[remove]])]
  const cubes = [box(0,1),box(2,1)], divided = [box(0,2),box(2,2)]
  // A complete edge of the small patch joins an end or middle band of the large patch.
  const bandPlane = (x,y,spans,direction) => run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
    [[{...plane,data:[x,y,0,1,0,0,0,direction,0]}],[spans],[spans],[spans],[true]])[0][0]
  const large = bandPlane(0,0,3,1)
  // Rotate each source chart independently. A welded ID must still identify
  // the same control in world space after transposition and seam reversal.
  const frames = [[1,0,0,1], [0,1,-1,0], [-1,0,0,-1], [0,-1,1,0]]
  function weldPatch (x, [ux,uy,vx,vy]) {
    const packet = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
      [[{...plane,data:[x,0,0,ux,uy,0,vx,vy,0]}],[3],[3],[3],[true]])[0][0]
    return runtime.CommonObject.decode(packet.data)
  }
  for (const frameA of frames) for (const frameB of frames) {
    const a=weldPatch(0,frameA), b=weldPatch(3,frameB)
    try {
      const inputs=[...controlPoints.read(runtime,a).points,...controlPoints.read(runtime,b).points]
      for (const retain of [true,false]) {
        const mapping={}
        const result=runtime.nodecPNurbsWeldMappedTensorEdge(a,b,.001,retain,true,[],[],mapping)
        assert.ok(result)
        try {
          const {points}=controlPoints.read(runtime,result)
          assert.equal(mapping.indices.length,inputs.length)
          const included=new Set()
          mapping.indices.forEach((id,i)=>{
            if(id===-1) { assert.equal(retain,false); return }
            assert.ok(Math.hypot(...points[id].map((v,k)=>v-inputs[i][k]))<1e-9)
            included.add(id)
          })
          assert.equal(included.size,points.length)
        } finally {result.delete()}
      }
    } finally {a.delete();b.delete()}
  }
  // Unequal boundary subdivisions can share vertices without sharing a
  // topological edge. The surviving intermediate controls remain editable.
  for (const [u,v,expected] of [[1,2,22],[1,3,26],[1,4,30],[2,1,31],[2,3,41],[2,4,43],
    [3,1,46],[3,2,52],[3,4,64],[4,1,63],[4,2,67],[4,3,77]]) {
    const planes=[u,v].map((nv,i)=>run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
      [[{...plane,data:[i*u,0,0,1,0,0,0,1,0]}],[u],[u],[nv],[true]])[0][0])
    const pairs=[]
    for (let k=0;k<=u;k++) if (k*v%u===0) {
      const cv=(i,n)=>i===0?0:i===n?n+2:i+1
      pairs.push([(u+2)*(u+3)+cv(k,u),cv(k*v/u,v)])
    }
    for (const keep of [false,true]) for (const auto of [false,true]) {
      const selected=auto ? []:pairs.flat()
      const owners=auto ? []:pairs.flatMap(()=>[0,1])
      const [[packet]]=run('nodexformc',id,[planes,selected,owners,[auto],[.001],[],[keep]])
      const mesh=runtime.CommonObject.decode(packet.data)
      try {
        const controls=controlPoints.read(runtime,mesh)
        const collapsed=auto && u===1 && v===3
        const movedAnchor=auto && u===3 && v===1
        const gripCount=expected+(collapsed ? -2:movedAnchor ? 2:0)
        assert.equal(controls.count,gripCount)
        const preview=runtime.nodecMeshPreview(mesh)
        assert.equal(preview.indices.length,6*u*(u+v)-(collapsed ? 3:0))
        assert.equal(preview.positions.length/3,(u+1)*(u+v+2)-pairs.length-Number(collapsed))
        const contactY=collapsed ? 5/12:movedAnchor ? 1:-u/2
        const anchor=controls.points.findIndex(p=>p[0]===u/2 && Math.abs(p[1]-contactY)<1e-10)
        assert(anchor>=0)
        const edit=controlPoints.set(runtime,mesh,{updates:[{index:anchor,point:[1,2,3],weight:2}]})
        const reopened=runtime.CommonObject.decode(edit.geometry)
        try {
          const after=controlPoints.read(runtime,reopened)
          assert.equal(after.count,gripCount)
          assert.deepEqual(after.points[anchor],[1,2,3])
          assert.equal(after.weights[anchor],2)
        } finally {reopened.delete()}
      } finally {mesh.delete()}
    }
  }
  // Directed five-span boundary against a two-span patch. The first interior
  // row and the seam midpoint have distinct shares in the generated grip.
  for (const direction of [1,-1]) {
    const longPatch=bandPlane(0,0,5,direction)
    const shape=runtime.CommonObject.decode(longPatch.data),cv=shape.points()
    try {
      cv.makeRational()
      const row=direction===1 ? 2:4
      const [x,y]=cv.get(5,row)
      cv.set(5,row,[2*x,2*y,2,2])
      const small=bandPlane(3.5,-.5,2,1)
      const along=direction===1 ? [2,3,4]:[3,4,5]
      const selected=[...along.map(v=>6*8+v),5,7,9]
      const [[output]]=run('nodexformc',id,[[{...longPatch,data:shape.encode()},small],selected,[0,0,0,1,1,1],[false],[.001],[],[true]])
      const mesh=runtime.CommonObject.decode(output.data)
      try {
        const grips=controlPoints.read(runtime,mesh)
        const first=grips.count-2
        const w=direction===1 ? 11/54 : 7/54
        const base=direction===1 ? -1.5+10/27 : .5-10/27
        assert(Math.abs(grips.weights[first]-(1+w))<1e-9)
        assert(Math.abs(grips.points[first][1]-(base+w*y)/(1+w))<1e-9)
        assert(Math.abs(grips.points[first][2]-2*w/(1+w))<1e-9)
      } finally {mesh.delete()}
    } finally {cv.delete();shape.delete()}
  }
  // Reference midpoint weld with one rational control on the long chart.
  const weighted=runtime.CommonObject.decode(large.data), points=weighted.points()
  try {
    points.makeRational()
    const [x,y]=points.get(3,2)
    points.set(3,2,[2*x,2*y,2,2])
    const short=bandPlane(2,0,1,1)
    const [[output]]=run('nodexformc',id,[[{...large,data:weighted.encode()},short],[26,27,4,7],[0,0,1,1],[false],[.001],[],[true]])
    const mesh=runtime.CommonObject.decode(output.data)
    try {
      const grips=controlPoints.read(runtime,mesh),lower=grips.count-2
      const expected=[7/6-1/9,-.1-1/15,1/3]
      assert(Math.abs(grips.weights[lower]-1.2)<1e-8)
      assert(expected.every((v,k)=>Math.abs(v-grips.points[lower][k])<1e-8))
    } finally {mesh.delete()}
  } finally {points.delete();weighted.delete()}
  // Coincident uses the homogeneous mean of both anchors. Manual targets
  // carry unit weight, so a manual regression cannot verify this path.
  const gapPair=[large,bandPlane(2.0006,0,1,1)].map((packet,i)=>{
    const s=runtime.CommonObject.decode(packet.data),cv=s.points()
    try {
      cv.makeRational()
      const u=i ? 0:5,v=i ? 0:2,w=i ? 4:2
      const [x,y,z]=cv.get(u,v)
      cv.set(u,v,[x*w,y*w,z*w,w])
      return {...packet,data:s.encode()}
    } finally {cv.delete();s.delete()}
  })
  for (const shapes of [gapPair,[...gapPair].reverse()]) {
    const [[output]]=run('nodexformc',id,[shapes,[],[],[true],[.001],[],[true]])
    const mesh=runtime.CommonObject.decode(output.data)
    try {
      const data=controlPoints.read(runtime,mesh)
      const anchor=data.weights.indexOf(3)
      assert(anchor>=0 && Math.abs(data.points[anchor][0]-1.5004)<1e-10)
      const diagonal=data.weights.findIndex(w=>Math.abs(w-1.8)<1e-10)
      assert(diagonal>=0)
      assert(Math.abs(data.points[diagonal][0]-(2.8151259259259263-1.5))<1e-10)
      assert(Math.abs(data.points[diagonal][1]-(1.2222222222222223-1.5))<1e-10)
    } finally {mesh.delete()}
  }
  const [gapA,gapB]=gapPair.map(packet=>runtime.CommonObject.decode(packet.data))
  try {
    assert.equal(runtime.nodecPNurbsWeldCoincidentTensorBand(gapA,gapB,.0001,true),null)
    assert.equal(runtime.nodecPNurbsWeldCoincidentTensorBand(gapA,gapB,20,true),null)
  } finally {gapA.delete();gapB.delete()}
  for (const size of [1,2]) for (let start=0;start<=3-size;start++) {
    const anchors = [0,2,3,5].slice(start,start+size+1).map(v=>4*6+v)
    const shortIds = (size===1 ? [0,3] : [0,2,4]).map(v=>size+3+v)
    for (const direction of [1,-1]) for (const swap of [false,true]) for (const keep of [false,true]) {
      const short = bandPlane((3+size)/2,start+(size-3)/2,size,direction)
      const owners = [...anchors.map(()=>Number(swap)),...shortIds.map(()=>Number(!swap))]
      const shapes = swap ? [short,large] : [large,short]
      const [[joined]] = run('nodexformc',id,[shapes,[...anchors,...shortIds],owners,[false],[.001],[],[keep]])
      const mesh = runtime.CommonObject.decode(joined.data)
      try {
        assert(mesh instanceof runtime.Mesh && mesh.isValid)
        const controls = controlPoints.read(runtime,mesh)
        const [[auto]]=run('nodexformc',id,[shapes,[],[],[true],[.001],[],[keep]])
        const automatic=runtime.CommonObject.decode(auto.data)
        try {
          const found=controlPoints.read(runtime,automatic)
          assert.deepEqual(found.points,controls.points)
          assert.deepEqual(found.weights,controls.weights)
        } finally {automatic.delete()}
        const smoothCount=size===2 ? 46 : start===1 ? 42 : 40
        assert.equal(controls.count,smoothCount+(keep ? (size===2 ? 12:10):0))
        const preview = runtime.nodecMeshPreview(mesh)
        assert.equal(preview.positions.length/3,size===1 ? 18 : 22)
        assert.equal(preview.indices.length,6*(9+size*size))
        const seam = [1.5,start-1.5,0]
        const shared = controls.points.findIndex(p=>p.every((v,k)=>Math.abs(v-seam[k])<1e-8))
        assert(shared>=0)
        const point = [seam[0],seam[1],1]
        const updates=[{index:shared,point,weight:1.5}]
        if (keep) {
          const diagonal=controls.count-1
          assert(Math.abs(controls.points[diagonal][0]-7/6)<1e-8)
          if (size===1 && start===1) {
            const y=controls.points.slice(-2).map(p=>p[1]).sort((a,b)=>a-b)
            assert(Math.abs(y[0]+.1)<1e-8 && Math.abs(y[1]-.1)<1e-8)
          }
          updates.push({index:diagonal,point:[3,2,1],weight:2.5})
        }
        const edit = controlPoints.set(runtime,mesh,{updates})
        const reopened = runtime.CommonObject.decode(edit.geometry)
        try {
          const saved = controlPoints.read(runtime,reopened)
          assert.deepEqual(saved.points[shared],point)
          assert.equal(saved.weights[shared],1.5)
          if (keep) {
            assert.deepEqual(saved.points.at(-1),[3,2,1])
            assert.equal(saved.weights.at(-1),2.5)
            const move=runtime.Transform.translationXYZ(2,3,4)
            try { assert(reopened.transform(move)) } finally {move.delete()}
            assert.deepEqual(controlPoints.read(runtime,reopened).points.at(-1),[5,5,5])
          }
        } finally { reopened.delete() }
      } finally { mesh.delete() }
    }
  }
  for (const spans of [1,2,3]) {
    const patch=(x,y,axes)=>run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
      [[{...plane,data:[x,y,0,...axes]}],[spans],[spans],[spans],[true]])[0][0]
    const axes=[1,0,0,0,1,0],origin=patch(0,0,axes)
    const n=spans+3,last=patch(2*spans,0,axes)
    const neighborCorner=patch(spans+.0006,spans,axes)
    const weightedCorners=[origin,neighborCorner].map((packet,part)=>{
      const s=runtime.CommonObject.decode(packet.data),cv=s.points()
      try {
        cv.makeRational()
        const k=part ? 0:n-1,w=part ? 4:2
        const [x,y,z]=cv.get(k,k)
        cv.set(k,k,[w*x,w*y,w*z,w])
        return {...packet,data:s.encode()}
      } finally {cv.delete();s.delete()}
    })
    for (const order of [weightedCorners,[...weightedCorners].reverse()]) for (const keep of [false,true]) {
      const [[output]]=run('nodexformc',id,[order,[],[],[true],[.001],[],[keep]])
      const mesh=runtime.CommonObject.decode(output.data)
      try {
        const grips=controlPoints.read(runtime,mesh)
        assert.equal(grips.count,2*n*n-7)
        const shared=grips.weights.indexOf(3)
        assert(shared>=0 && Math.abs(grips.points[shared][0]-(spans/2+.0004))<1e-9)
        assert.equal(grips.points[shared][1],spans/2)
        const preview=runtime.nodecMeshPreview(mesh)
        assert.equal(preview.positions.length/3,2*(spans+1)**2-1)
        assert.equal(preview.indices.length,12*spans*spans)
        const {geometry}=controlPoints.set(runtime,mesh,{updates:[{index:shared,point:[0,0,3],weight:1.5}]})
        const reopened=runtime.CommonObject.decode(geometry)
        try {
          const moved=controlPoints.read(runtime,reopened)
          assert.deepEqual(moved.points[shared],[0,0,3])
          assert.equal(moved.weights[shared],1.5)
        } finally {reopened.delete()}
      } finally {mesh.delete()}
    }
    const target=[spans,0,0.75]
    const [[corner]]=run('nodexformc',id,[[origin,last],[(n-2)*n+1,n+1],[0,1],[false],[.001],
      [{__geo:'panda.point',data:target}],[false]])
    const welded=runtime.CommonObject.decode(corner.data)
    try {
      assert(welded instanceof runtime.Mesh && welded.isValid)
      const data=controlPoints.read(runtime,welded)
      assert.equal(data.count,2*n*n-7)
      const shared=data.points.findIndex(p=>p.every((value,d)=>value===target[d]))
      assert(shared>=0)
      const preview=runtime.nodecMeshPreview(welded)
      assert.equal(preview.positions.length/3,2*(spans+1)**2-1)
      assert.equal(preview.indices.length,12*spans*spans)
      const edited=controlPoints.set(runtime,welded,{updates:[{index:shared,point:[spans,0,1],weight:2}]})
      const restored=runtime.CommonObject.decode(edited.geometry)
      try {
        const moved=controlPoints.read(runtime,restored)
        assert.deepEqual(moved.points[shared],[spans,0,1])
        assert.equal(moved.weights[shared],2)
        const placement=runtime.Transform.translationXYZ(4,-2,1)
        try { assert(restored.transform(placement)) } finally { placement.delete() }
        assert.deepEqual(controlPoints.read(runtime,restored).points[shared],[spans+4,-2,2])
      } finally { restored.delete() }
    } finally { welded.delete() }
    for (let length=2;length<=spans;length++) for (const keep of [false,true]) {
      const neighbor=patch(spans,0,axes)
      const along=[0,...Array.from({length:length-1},(_,i)=>i+2)]
      const picks=[...along.map(v=>(n-2)*n+v),...along.map(v=>n+v)]
      const owners=[...along.map(()=>0),...along.map(()=>1)]
      const [[output]]=run('nodexformc',id,[[origin,neighbor],picks,owners,[false],[.001],[],[keep]])
      const cage=runtime.CommonObject.decode(output.data)
      try {
        const expected=spans===2 ? [40,47] : length===2 ? [62,69] : [59,68]
        const data=controlPoints.read(runtime,cage)
        assert.equal(data.count,expected[Number(keep)])
        const editNet = controlPoints.read(runtime,cage,true,true,true,true)
        const wire = runtime.nodecPNurbsCornerViewportEdges(cage)
        const polygon = runtime.nodecPNurbsExtractControlEdges(cage)
        assert.equal(polygon.collapsed,0)
        assert.deepEqual(Array.from(polygon.ids),Array.from(editNet.edgeIds))
        const [curves,skipped] = run('nodexformc','2a3e414c-1ee0-49e1-b204-295b2ed8230a',[[output]])
        assert.deepEqual(skipped,[0])
        assert.equal(curves.length,editNet.edges.length)
        assert.equal(wire.positions.length,editNet.edges.length*6)
        for (const [i, ends] of editNet.edges.entries()) {
          const endpoints = ends.flatMap(grip => editNet.points[grip])
          assert.deepEqual(Array.from(polygon.positions.subarray(6*i,6*i+6)),endpoints)
          const line = runtime.CommonObject.decode(curves[i].data)
          try {
            assert(line instanceof runtime.LineCurve && line.isValid)
            assert.deepEqual(line.domain.flatMap(t=>line.pointAt(t)),endpoints)
          } finally { line.delete() }
          assert.deepEqual(Array.from(wire.edgeRanges.subarray(2*i,2*i+2)),[editNet.edgeIds[i],i])
          const expectedEnds = ends.flatMap(grip => editNet.points[grip]).map(Math.fround)
          assert.deepEqual(Array.from(wire.positions.subarray(6*i,6*i+6)),expectedEnds)
        }
        assert.equal(editNet.faces.length,2*spans**2)
        const chartEdges = from => new Set(editNet.faces.slice(from,from+spans**2).flatMap(face => face.edgeIds))
        const secondEdges = chartEdges(spans**2)
        assert.equal([...chartEdges(0)].filter(id => secondEdges.has(id)).length,length-1)
        assert.equal(editNet.gripOwner.length,editNet.count)
        assert(editNet.gripOwner.every(i => i>=0 && i<data.count && editNet.gripOwner[i]===i))
        const mesh=runtime.nodecMeshPreview(cage)
        assert.equal(mesh.positions.length/3,2*(spans+1)**2-length)
        assert.equal(mesh.indices.length,12*spans**2)
        const index=data.points.findIndex(p=>p[0]===spans/2 && Math.abs(p[1]+spans/2-1)<1e-9)
        assert(index>=0)
        const {geometry}=controlPoints.set(runtime,cage,{updates:[{index,point:[1,2,3],weight:1.5}]})
        const restored=runtime.CommonObject.decode(geometry)
        try {
          const changed=controlPoints.read(runtime,restored)
          assert.equal(changed.count,data.count)
          const reopenedNet = controlPoints.read(runtime,restored,true,true,true,true)
          const reopenedPolygon = runtime.nodecPNurbsExtractControlEdges(restored)
          assert.deepEqual(reopenedPolygon.ids,polygon.ids)
          assert.deepEqual(Array.from(reopenedPolygon.positions),reopenedNet.edges.flatMap(edge=>edge.flatMap(v=>reopenedNet.points[v])))
          assert.deepEqual(reopenedNet.faces,editNet.faces)
          assert.deepEqual(reopenedNet.gripOwner,editNet.gripOwner)
          assert.deepEqual(changed.points[index],[1,2,3])
          assert.equal(changed.weights[index],1.5)
        } finally {restored.delete()}
      } finally {cage.delete()}
    }
    for (const [x,y,otherAxes,dir] of [[spans,0,axes,0],[-spans,0,[0,-1,0,1,0,0],0],[0,spans,[0,1,0,-1,0,0],1]]) {
      const neighbor=patch(x,y,otherAxes)
      for (const keep of [false,true]) {
        const [[result]]=run('nodexformc',id,[[origin,neighbor],[],[],[true],[0.001],[],[keep]])
        const surface=runtime.CommonObject.decode(result.data)
        try {
          assert(surface instanceof runtime.NurbsSurface && surface.isValid)
          const data=controlPoints.read(runtime,surface)
          assert.equal(data.count,(keep ? [28,45,66] : [18,33,52])[spans-1])
          if (x===spans) {
            const n=spans+3
            // Pick each anchor through the inward tangent column on both patches.
            const along=Array.from({length:n},(_,v)=>v).filter(v=>v!==1 && v!==n-2)
            const leftIds=along.map(v=>(n-2)*n+v),rightIds=along.map(v=>n+v)
            const picks=[...leftIds,...rightIds]
            const owners=[...leftIds.map(()=>0),...rightIds.map(()=>1)]
            const [[manual]]=run('nodexformc',id,[[origin,neighbor],picks,owners,[false],[0.001],[],[keep]])
            const shape=runtime.CommonObject.decode(manual.data)
            try {
              assert.equal(controlPoints.read(runtime,shape).count,data.count)
              assert.deepEqual(shape.pointAt(spans,.5),surface.pointAt(spans,.5))
            } finally { shape.delete() }
            const a=runtime.CommonObject.decode(origin.data),b=runtime.CommonObject.decode(neighbor.data)
            try {
              assert.equal(runtime.nodecPNurbsWeldSelectedTensorEdge(a,b,.001,keep,leftIds.slice(1),rightIds),null)
            } finally { a.delete(); b.delete() }
          }
          if (!keep && spans===1 && x===1) {
            const end=data.points.findIndex(p=>Math.hypot(p[0]-.5,p[1]+.5,p[2])<1e-9)
            assert(end>=0)
            const edited=runtime.nodecPNurbsEditLocalGrips(surface,[end],[.5,-.5,1],undefined)
            try {
              for (const v of [0,.25,.5,.75,1]) assert(Math.abs(edited.pointAt(1,v)[2]-(1-v)/2)<1e-10)
            } finally { edited?.delete() }
          }
          const net=runtime.nodecPNurbsReadControlFaces(surface)
          assert.equal(net.sizes.length,2*spans*spans)
          assert.equal(net.positions.length/3,(2*spans+1)*(spans+1))
          for (let i=0;i<=8;++i) for (let j=0;j<=8;++j) {
            const u=(dir===0 ? 2*spans : spans)*i/8+(x<0?-spans:0)
            const v=(dir===1 ? 2*spans : spans)*j/8
            assert(Math.hypot(...surface.pointAt(u,v).map((n,k)=>n-[u-spans/2,v-spans/2,0][k]))<1e-9)
          }
        } finally { surface.delete() }
      }
    }
  }
  // Boundary anchors can pair even when their tangents and weights differ.
  const rationalPair=[0,1].map(side=>{
    const x=side*(1+.0006)
    const packet=run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
      [[{...plane,data:[x,...plane.data.slice(1)]}],[1],[1],[1],[true]])[0][0]
    const shape=runtime.CommonObject.decode(packet.data),points=shape.points()
    try {
      points.makeRational()
      for (let v=0;v<4;++v) {
        const u=side ? 0 : 3, [x,y]=points.get(u,v)
        const w=1+2*side+v/3
        points.set(u,v,[w*x,w*y,v===1 ? w*(side?5:1) : 0,w])
      }
      return {...packet,data:shape.encode()}
    } finally { points.delete(); shape.delete() }
  })
  for (const swap of [false,true]) for (const coincident of [false,true]) {
    const inputs=swap ? [...rationalPair].reverse() : rationalPair
    const grips=swap ? [0,3,12,15] : [12,15,0,3]
    const [[result]]=run('nodexformc',id,[inputs,grips,[0,0,1,1],[coincident],[.001],[],[true]])
    const shape=runtime.CommonObject.decode(result.data),points=shape.points()
    try {
      const anchor=points.get(3,0),tangent=points.get(3,1)
      assert(Math.abs(anchor[3]-(coincident?2:1))<1e-10)
      assert(Math.abs(anchor[0]/anchor[3]-(.5+(coincident?.00045:.0003)))<1e-10)
      assert(Math.abs(tangent[2]/tangent[3]-(swap?5:1))<1e-10)
      assert(Math.abs(tangent[3]-(swap?10/3:4/3))<1e-10)
      const mesh=runtime.nodecPNurbsPatchDisplayMesh(shape,2)
      try {
        const {positions,normals,indices}=runtime.nodecMeshPreview(mesh)
        assert.equal(indices.length,2*4*4*6)
        const seamNormals=[]
        for (let i=0;i<positions.length;i+=3) {
          const other=seamNormals.find(s=>s.position.every((value,j)=>value===positions[i+j]))
          if (other) other.bend=Math.hypot(...other.normal.map((value,j)=>value-normals[i+j]))
          else seamNormals.push({position:positions.slice(i,i+3),normal:normals.slice(i,i+3)})
        }
        assert(seamNormals.some(sample=>sample.bend>.1))
      } finally { mesh?.delete() }
    } finally { points.delete(); shape.delete() }
  }
  const grid = x => run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
    [[{ ...plane, data:[x,1,...plane.data.slice(2)] }],[2],[2],[2],[false]])[0][0]
  const a=grid(1), b=grid(3)
  const source=runtime.CommonObject.decode(a.data)
  let marks, seam
  try {
    const data=controlPoints.read(runtime,source)
    const matching=predicate=>data.edges.flatMap(([i,j],k)=>predicate(data.points[i],data.points[j])?[data.edgeIds[k]]:[])
    seam=matching((p,q)=>p[0]===2 && q[0]===2)
    marks=seam.concat(matching((p,q)=>p[1]===1 && q[1]===1))
    assert.equal(marks.length,4)
  } finally { source.delete() }
  const marked=run('nodexformc','fb6bc9e0-96f4-458f-940f-016c33b9be08',[[a],marks])[0][0]
  const cleared=run('nodexformc','b9a2dcf8-9edb-42d2-b0f9-fd4ffb87ae85',[[marked],seam])[0][0]
  for (const left of [a,marked,cleared]) for (const keep of [false,true]) for (const sub of [false,true]) {
    const [[packet]]=run('nodexformc',id,[[left,b],[],[],[true],[0.001],[],[keep],[true],[sub]])
    const net=runtime.CommonObject.decode(packet.data), edges=net.edges()
    try {
      assert(net.isValid && net.vertexCount===15 && net.faceCount===8)
      const data=controlPoints.read(runtime,net)
      data.edges.forEach(([i,j],k)=>{
        const edge=edges.get(data.edgeIds[k])
        try {
          if (edge.faceCount!==2) return
          const p=data.points[i],q=data.points[j]
          const row=left!==a && p[1]===1 && q[1]===1 && Math.max(p[0],q[0])<=2
          const joint=left===marked && sub && p[0]===2 && q[0]===2
          assert.equal(edge.isCrease,row || joint)
        } finally { edge.delete() }
      })
    } finally { edges.delete(); net.delete() }
  }
  const cases=[
    {inputs:wall([left,left],true),counts:[[4,4,1]]},
    {inputs:wall([cubes[0],cubes[0]],true),counts:[[8,12,6]]},
    {inputs:wall(cubes),counts:[[12,20,10]]},
    {inputs:wall(cubes,false),counts:[[12,20,11]]},
    {inputs:wall(divided,true),counts:[[26,48,24]]},
    {inputs:wall(divided,false),counts:[[27,52,28]]},
    {inputs:[[left,right],[],[],[true],[0.001],[],[false]],counts:[[6,7,2]]},
    {inputs:[[left,right,distant],[],[],[true],[0.001],[],[false]],counts:[[6,7,2],[4,4,1]]},
    {inputs:[[left,distant],[1,1],[0,1],[false],[0.001],[],[false]],counts:[[7,8,2]],target:[9,-1,0]},
    {inputs:[[left],[1,2],[],[false],[0.001],[{__geo:'panda.point',data:[0,-2,1]}],[false]],
      counts:[[3,3,1]],target:[0,-2,1]}
  ]
  for (const {inputs,counts,target} of cases) {
    const [pieces]=run('nodexformc',id,inputs)
    const actual=pieces.map(packet => {
      const cage=runtime.CommonObject.decode(packet.data)
      try {
        assert(cage instanceof runtime.PNurbs && cage.isValid)
        if (target) assert(controlPoints.read(runtime,cage).points.some(p=>p.every((x,i)=>x===target[i])))
        const mesh=runtime.nodecPNurbsDisplayMesh(cage,true,2)
        try { assert(mesh && mesh.isValid) } finally { mesh?.delete() }
        return [cage.vertexCount,cage.edgeCount,cage.faceCount]
      } finally { cage.delete() }
    })
    assert.deepEqual(actual.sort(),counts.sort())
  }
}

function testPNurbsUnweld (runtime, run, plane, manifests, tree) {
  const id = '55fc8484-726b-5515-add2-e1266232ce47'
  const [[packet]] = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[2],[2],[2],[false]])
  const original = runtime.CommonObject.decode(packet.data)
  try {
    const cage = controlPoints.read(runtime,original,true)
    const line = (axis,t) => cage.edgeIds.filter((_,i) => cage.edges[i].every(k => cage.points[k][axis]===t))
    const h=line(1,0), v=line(0,0)
    for (const [selection,counts] of [
      [line(1,-1),[[9,12,4]]], [[h[0],h[0]],[[10,13,4]]],
      [h,[[6,7,2],[6,7,2]]], [[h[0],v[0]],[[4,4,1],[8,10,3]]],
      [[...h,...v],Array(4).fill([4,4,1])]
    ]) {
      const [outputs]=run('nodexformc',id,[[packet],selection])
      const actual=outputs.map(output => {
        const part=runtime.CommonObject.decode(output.data)
        try {
          assert(part instanceof runtime.PNurbs && part.isValid)
          const preview=runtime.nodecPNurbsDisplayMesh(part,true,2)
          try { assert(preview.isValid) } finally { preview.delete() }
          if (selection.length===2 && selection[0]===selection[1]) {
            const grips=runtime.nodecPNurbsControlPoints(part)
            const seam=grips.points.findIndex((p,i)=>grips.points.slice(i+1).some(q=>p.every((x,k)=>x===q[k])))
            assert(seam>=0)
            const moved=runtime.nodecPNurbsSetControlPoints(part,[grips.vertexIds[seam]],[...grips.points[seam].slice(0,2),1])
            const reopened=runtime.CommonObject.decode(moved.encode())
            try {
              const positions=runtime.nodecPNurbsControlPoints(reopened).points
              assert.equal(positions.filter(p=>p[2]===1).length,1)
              assert(positions.some(p=>p.every((x,k)=>x===grips.points[seam][k])))
            } finally { reopened.delete(); moved.delete() }
          }
          return [part.vertexCount,part.edgeCount,part.faceCount]
        } finally { part.delete() }
      })
      assert.deepEqual(actual.sort((a,b)=>a[0]-b[0]),counts)
    }
    assert.equal(original.vertexCount,9)
    const entry=manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===id)
    const invalid=global.PandaUIPackageExecution.execute(runtime,{...entry.execution,inputs:[[packet],[h[0],99999]].map(tree)})
    assert(invalid.runtimeMessages?.errors?.length)
    assert(Object.values(invalid.outputs[0]).every(branch=>branch[1].every(item=>item==null)))
    const [[tensorSource]] = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',
    [[plane],[6],[3],[3],[true]])
    const tensor = runtime.CommonObject.decode(tensorSource.data)
    const tensorFaces = runtime.nodecPNurbsReadControlFaces(tensor)
    assert(tensorFaces)
    const tensorPositions = Array.from(tensorFaces.positions)
    const tensorSizes = Array.from(tensorFaces.sizes)
    const tensorIndices = Array.from(tensorFaces.indices)
    tensor.delete()
    const tensorEdges = []
    const tensorEdgeIds = new Map()
    let tensorOffset = 0
    for (const size of tensorSizes) {
      const face = tensorIndices.slice(tensorOffset, tensorOffset + size)
      tensorOffset += size
      for (let side = 0; side < face.length; side++) {
        const a = face[side]
        const b = face[(side + 1) % face.length]
        const key = `${Math.min(a, b)},${Math.max(a, b)}`
        if (!tensorEdgeIds.has(key)) {
          tensorEdgeIds.set(key, tensorEdges.length)
          tensorEdges.push({ a, b, faces: 1 })
        } else {
          tensorEdges[tensorEdgeIds.get(key)].faces++
        }
      }
    }
    const point = index => tensorPositions.slice(index * 3, index * 3 + 3)
    const seams = new Map()
    tensorEdges.forEach((edge, edgeId) => {
      if (edge.faces !== 2) return
      const a = point(edge.a), b = point(edge.b)
      if (Math.abs(a[0] - b[0]) > 1e-9) return
      const key = a[0].toPrecision(15)
      const group = seams.get(key) || []
      group.push({ edgeId, min: Math.min(a[1], b[1]), max: Math.max(a[1], b[1]) })
      seams.set(key, group)
    })
    const seam = [...seams.values()].find(group => group.length === 3)
    assert(seam)
    const [tensorPieces] = run('nodexformc',id,[[tensorSource], seam.map(edge => edge.edgeId)])
  assert.equal(tensorPieces.length,2)
  for (const packet of tensorPieces) {
    const piece = runtime.CommonObject.decode(packet.data)
    try {
      assert(piece instanceof runtime.NurbsSurface && piece.isValid)
      const brep = runtime.nodecPNurbsToNurbs(piece)
      try { assert(brep && brep.isValid) } finally { brep?.delete() }
    } finally { piece.delete() }
    }
  } finally { original.delete() }
}

function testPNurbsBevel (runtime, run, plane, manifests, tree) {
  const id = 'd135b7f4-b6c6-4e74-924e-1dd8ecdf24aa'
  const source = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[2],[2],[2],[false]])[0][0]
  const original = runtime.CommonObject.decode(source.data)
  let cage
  try { cage = controlPoints.read(runtime,original,true) } finally { original.delete() }
  const edgesAt = y => cage.edgeIds.filter((_,i) => cage.edges[i].every(k => cage.points[k][1] === y))
  const interior = edgesAt(0)
  for (const segments of [1,2,3]) {
    const packet = run('nodexformc',id,[[source],[interior[0]],[0.1],[segments]])[0][0]
    const shape = runtime.CommonObject.decode(packet.data)
    try {
      assert(shape instanceof runtime.PNurbs && shape.isValid)
      const grid = controlPoints.read(runtime,shape,true)
      assert.equal(grid.faces.length,4 + segments)
      assert.equal(grid.points.length,[12,13,16][segments-1])
      assert.equal(grid.edges.length,[16,18,22][segments-1])
      for (const y of [-0.1,0.1]) assert(grid.points.some(p => Math.abs(p[1]-y) < 1e-9))
      const smooth = runtime.nodecSubDDisplayMesh(shape,true,2)
      try { assert(smooth.isValid) } finally { smooth.delete() }
    } finally { shape.delete() }
  }
  const spokes = cage.edgeIds.filter((_,i) => cage.edges[i].some(k => cage.points[k].every(v => v === 0)))
  assert.equal(spokes.length,4)
  const vertical = spokes.filter(edge => !interior.includes(edge))
  const unedited = runtime.CommonObject.decode(source.data)
  const creased = unedited.withEdgeCreases([interior[0],vertical[0]],true)
  try {
    for (const segments of [1,2,3]) {
      const packet = run('nodexformc',id,[[{...source,data:creased.encode()}],[interior[0]],[0.1],[segments]])[0][0]
      const shape = runtime.CommonObject.decode(packet.data)
      const table = shape.edges()
      try {
        assert(shape.isValid)
        const output = controlPoints.read(runtime,shape,true)
        const rims = [], rail = []
        for (let i = 0; i < output.edgeIds.length; ++i) {
          const edge = table.get(output.edgeIds[i])
          try {
            if (edge.faceCount !== 2 || !edge.isCrease) continue
            const [a,b] = output.edges[i].map(k => output.points[k])
            if (a[1] === b[1]) rims.push(a[1])
            else { assert.equal(a[0],0); assert.equal(b[0],0); rail.push(Math.abs(a[1]-b[1])) }
          } finally { edge.delete() }
        }
        assert.deepEqual(rims.sort((a,b) => a-b),[-0.1,0.1])
        assert.equal(rail.length,segments === 3 ? 3 : 2)
        assert(Math.abs(rail.reduce((a,b) => a+b,0)-1) < 1e-9)
        const smooth = runtime.nodecSubDDisplayMesh(shape,true,2)
        try { assert(smooth.isValid) } finally { smooth.delete() }
      } finally { table.delete(); shape.delete() }
    }
  } finally { creased.delete(); unedited.delete() }
  for (const [ids,faces] of [[[interior[0],vertical[0]],8],[[...interior,vertical[0]],11],[spokes,13]]) {
    const packet = run('nodexformc',id,[[source],ids,[0.1],[2]])[0][0]
    const shape = runtime.CommonObject.decode(packet.data)
    try {
      const output = controlPoints.read(runtime,shape,true)
      assert(shape.isValid && output.faces.length === faces)
      if (ids.length >= 3) assert(output.faces.some(face => face.corners.length === 2 * ids.length))
      const mesh = runtime.nodecSubDDisplayMesh(shape,true,2)
      try { assert(mesh.isValid) } finally { mesh.delete() }
    } finally { shape.delete() }
  }
  const entry = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === id)
  for (const [edges,distance,segments] of [[edgesAt(-1),0.1,1],[interior,0,1],[interior,0.1,0]]) {
    const result = global.PandaUIPackageExecution.execute(runtime,{
      ...entry.execution,inputs:[[source],edges,[distance],[segments]].map(tree)
    })
    assert(result.runtimeMessages.errors.length)
  }
}

function testPNurbsBridge (runtime, run, plane, manifests, tree) {
  const id = '471b4747-6432-4c6b-8774-51359e91efa7'
  const source = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[2],[2],[2],[false]])[0][0]
  const cage = runtime.CommonObject.decode(source.data)
  let grid
  try { grid = controlPoints.read(runtime, cage, true) } finally { cage.delete() }
  const boundary = y => grid.edgeIds.filter((_, i) => grid.edges[i].every(v => grid.points[v][1] === y))
  const top = boundary(1), bottom = boundary(-1)
  assert.equal(top.length, 2)
  for (const first of [bottom, bottom.slice(0,1)]) {
    const result = run('nodexformc', id, [[source],first,top,[3],[false]])[0][0]
    const geometry = runtime.CommonObject.decode(result.data)
    try {
      assert(geometry instanceof runtime.PNurbs && geometry.isValid)
      const output = controlPoints.read(runtime, geometry, true)
      assert.equal(geometry.faceCount, 4 + 3 * first.length)
      assert.equal(output.faces.filter(face => face.corners.length === 5).length, 2 - first.length)
      assert(output.points.some(p => Math.abs(p[1] - 1/3) < 1e-10))
      assert(output.points.some(p => Math.abs(p[1] + 1/3) < 1e-10))
      const smooth = runtime.nodecSubDDisplayMesh(geometry, true, 2)
      try { assert(smooth.isValid) } finally { smooth.delete() }
    } finally { geometry.delete() }
  }
  const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === id)
  for (const inputs of [[bottom,bottom,[2]], [bottom,top,[0]]]) {
    const result = global.PandaUIPackageExecution.execute(runtime, {
      ...node.execution, inputs: [[source],...inputs,[false]].map(tree)
    })
    assert(result.runtimeMessages.errors.length)
  }

  const wide = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[6],[6],[2],[false]])[0][0]
  const wideCage = runtime.CommonObject.decode(wide.data)
  try { grid = controlPoints.read(runtime, wideCage, true) } finally { wideCage.delete() }
  const shortChain = boundary(-3).slice(0,2), longChain = boundary(3)
  for (const [first, second] of [[shortChain,longChain],[longChain,shortChain]]) {
    const result = run('nodexformc', id, [[wide],first,second,[3],[false]])[0][0]
    const geometry = runtime.CommonObject.decode(result.data)
    try {
      const output = controlPoints.read(runtime, geometry, true)
      assert(geometry.isValid)
      assert.equal(geometry.faceCount, 18)
      assert.equal(output.faces.filter(face => face.corners.length === 6).length, 2)
      assert.equal(output.points.length, grid.points.length + 6)
    } finally { geometry.delete() }
  }
  const incompatible = global.PandaUIPackageExecution.execute(runtime, {
    ...node.execution, inputs: [[wide], shortChain, longChain.slice(0,5), [1], [false]].map(tree)
  })
  assert(incompatible.runtimeMessages.errors.length)
  const patch = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[8],[8],[8],[false]])[0][0]
  const patchCage = runtime.CommonObject.decode(patch.data)
  try { grid = controlPoints.read(runtime, patchCage, true) } finally { patchCage.delete() }
  const cap = (min, max) => grid.faces.filter(({corners}) => corners.every(i =>
    grid.points[i].slice(0, 2).every(v => v >= min && v <= max))).map(face => face.id)
  const small = cap(-3,-2), large = cap(0,2)
  assert.equal(small.length,1)
  assert.equal(large.length,4)
  for (const [first,second] of [[small,large],[large,small]]) {
    const packet = run('nodexformc',id,[[patch],first,second,[3],[true]])[0][0]
    const shape = runtime.CommonObject.decode(packet.data)
    try {
      const output = controlPoints.read(runtime,shape,true)
      assert(shape.isValid)
      assert.equal(shape.faceCount,71)
      assert.equal(output.faces.filter(f => f.corners.length === 5).length,4)
      const anchor = [-2,-4/3,-2/3,0].map(x => output.points.findIndex(p =>
        Math.hypot(p[0]-x,p[1]-x,p[2]) < 1e-9))
      for (let i = 1; i < anchor.length; ++i)
        assert(output.edges.some(edge => edge.includes(anchor[i-1]) && edge.includes(anchor[i])))
    } finally { shape.delete() }
  }
  const box = run('nodexformc','b1b26a5c-719b-4337-8780-d7baafa4ad01',[[plane],[1],[2],[2],[2]])[0][0]
  const boxCage = runtime.CommonObject.decode(box.data)
  try { grid = controlPoints.read(runtime, boxCage, true) } finally { boxCage.delete() }
  const faceAt = center => grid.faces.find(({corners}) => center.every((value,k) =>
    corners.reduce((sum,i) => sum + grid.points[i][k],0) / corners.length === value)).id
  const front = faceAt([-0.5,-1,-0.5]), base = faceAt([-0.5,-0.5,-1])
  // These caps need a transverse edge whose endpoints already have a full cage edge.
  const left = faceAt([-1,0.5,0.5])
  const bridged = run('nodexformc',id,[[box],[base],[left],[1],[true]])[0][0]
  const restored = runtime.CommonObject.decode(bridged.data)
  try {
    assert(restored instanceof runtime.PNurbs && restored.isValid)
    const output = controlPoints.read(runtime,restored,true)
    assert.equal(output.faces.length,26)
    assert.equal(output.edges.length,52)
    const pairs = output.edges.map(([a,b]) => [Math.min(a,b), Math.max(a,b)].join(','))
    assert.equal(new Set(pairs).size,51)
    const smooth = runtime.nodecSubDDisplayMesh(restored,true,2)
    try { assert(smooth.isValid) } finally { smooth.delete() }
  } finally { restored.delete() }
  for (const center of [[-0.5,0.5,-1], [0.5,-0.5,-1], [0.5,0.5,1]]) {
    const packet = run('nodexformc',id,[[box],[base],[faceAt(center)],[2],[true]])[0][0]
    const shape = runtime.CommonObject.decode(packet.data)
    try {
      assert(shape.isValid)
      const output = controlPoints.read(runtime,shape,true)
      assert.equal(output.faces.length,30)
      for (const [a,b] of output.edges) assert.notDeepEqual(output.points[a],output.points[b])
      if (center[2] === 1) {
        const middle = output.points.filter(p => p[2] === 0 && Math.abs(p[0]) < 1 && Math.abs(p[1]) < 1)
        assert.deepEqual(middle.sort((a,b) => a[0] - b[0]),
          [[-0.5,0.5,0],[0,0,0],[0,0,0],[0.5,-0.5,0]])
      }
      const smooth = runtime.nodecSubDDisplayMesh(shape,true,2)
      try { assert(smooth.isValid) } finally { smooth.delete() }
    } finally { shape.delete() }
  }
  for (const segments of [1,3]) {
    const packet = run('nodexformc',id,[[box],[base],[front],[segments],[true]])[0][0]
    const shape = runtime.CommonObject.decode(packet.data)
    try {
      const output = controlPoints.read(runtime,shape,true)
      assert(shape.isValid)
      assert.equal(shape.faceCount,22 + 3 * segments)
      assert.equal(output.faces.filter(f => f.corners.length === 3).length,2 * segments)
      for (const [a,b] of output.edges) assert.notDeepEqual(output.points[a],output.points[b])
    } finally { shape.delete() }
  }
}

function testPNurbsThicken (runtime, run, plane, manifests, tree) {
  const id = '64ff5361-2b36-4d5c-b281-6857ee4296ca'
  const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === id)
  for (const tensor of [false, true]) {
    const source = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[2],[2],[2],[tensor]])[0][0]
    for (const treatment of [0,1,2]) {
      const result = run('nodexformc', id, [[source],[-2],[treatment]])[0][0]
      const geometry = runtime.CommonObject.decode(result.data)
      try {
        assert(geometry instanceof runtime.PNurbs && geometry.isValid)
        assert.equal(geometry.faceCount, treatment === 2 ? 8 : 16)
        const cage = controlPoints.read(runtime, geometry, true)
        assert.deepEqual([...new Set(cage.points.map(p => p[2]))].sort(), [-2,0])
        assert(cage.points.some(([x,y]) => x === 0 && Math.abs(y - (treatment === 1 ? 5/6 : 1)) < 1e-10))
        const edges = geometry.edges()
        let creased = 0
        try {
          for (const edgeId of cage.edgeIds) {
            const edge = edges.get(edgeId)
            try { if (edge.isCrease) creased++ } finally { edge.delete() }
          }
        } finally { edges.delete() }
        assert.equal(creased, [0,20,16][treatment])
        if (treatment === 1) {
          const file = new runtime.File3dm(), objects = file.objects(), attrs = new runtime.ObjectAttributes()
          let restored
          try {
            objects.add(geometry, attrs)
            restored = runtime.File3dm.fromByteArray(file.toByteArray())
          } finally { attrs.delete(); releaseClassHandle(objects); file.delete() }
          const table = restored.objects(), obj = table.get(0), shape = obj.geometry()
          try {
            assert(shape instanceof runtime.PNurbs && shape.isValid)
            assert.deepEqual(controlPoints.read(runtime, shape, true), cage)
            const smooth = runtime.nodecSubDDisplayMesh(shape, true, 2)
            try { assert(smooth.isValid) } finally { smooth.delete() }
          } finally { shape.delete(); obj.delete(); releaseClassHandle(table); restored.delete() }
        }
      } finally { geometry.delete() }
    }
    for (const info of [[0,1],[2,3]]) {
      const failure = global.PandaUIPackageExecution.execute(runtime,{
        ...node.execution, inputs:[tree([source]), ...info.map(v => tree([v]))]
      })
      assert(failure.runtimeMessages.errors.length)
    }
  }
}

function testPNurbsFromLines (runtime, run, manifests, tree) {
  const id = 'af9b1204-9e43-414a-af5c-75357e61fee0'
  const a = [0,0,0], b = [1,0,0], c = [1,1,0], d = [0,1,0]
  const loop = points => points.map((p,i) => ({ __geo:'panda.line',data:p.concat(points[(i+1)%points.length]) }))
  const quad = loop([a,b,c,d])
  const solve = (lines,sides=4) => run('nodexformc',id,[lines,[0.001],[sides]])[0]
  // Round-trip the complete pipe cage, including the side faces between
  // the end rings. Compare face memberships using control-point positions.
  const [[pipe]]=run('nodexformc','9fdcc5f2-a6e2-4a7c-b8f7-8e8aefc5916a',
    [[{__geo:'panda.line',data:[0,0,0,830,0,0]}],[83],[0.001]])
  const [pipeLines]=run('nodexformc','2183c4c6-b5b3-45d2-9261-2096c9357f92',[[pipe]])
  const faceKeys=packet=>{
    const shape=runtime.CommonObject.decode(packet.data)
    try {
      assert(shape.isValid)
      const cage=controlPoints.read(runtime,shape,true)
      return cage.faces.map(face=>face.corners.map(i=>cage.points[i].join(',')).sort().join('|')).sort()
    } finally { shape.delete() }
  }
  const originalFaces=faceKeys(pipe)
  assert.equal(pipeLines.length,52)
  assert.equal(originalFaces.length,26)
  const reordered=pipeLines.map((_,i)=>{
    const line=pipeLines[(i*17)%pipeLines.length]
    return i%2 ? {...line,data:[...line.data.slice(3),...line.data.slice(0,3)]}:line
  })
  for (const lines of [pipeLines,reordered]) {
    const outputs=solve(lines)
    assert.equal(outputs.length,1)
    assert.deepEqual(faceKeys(outputs[0]),originalFaces)
  }
  const translated=pipeLines.map(line=>({...line,data:line.data.map((v,i)=>v+(i%3===1?1000:0))}))
  assert.equal(solve([...translated,...pipeLines]).length,2)
  const near = [...quad.slice(0,3),{ __geo:'panda.line',data:d.concat([0,0,0.0005]) }]
  const touch = loop([c,[2,1,0],[2,2,0],[1,2,0]])
  const diagonal = {__geo:'panda.line',data:a.concat(c)}
  for (const [packets,faces] of [[solve(near),[1]],[solve([...quad,...touch]),[1,1]],
    [solve([...quad,diagonal],3),[2]],[solve([...quad,diagonal]),[3]]]) {
    assert.equal(packets.length,faces.length)
    for (const [i,packet] of packets.entries()) {
      const shape = runtime.CommonObject.decode(packet.data)
      try {
        assert(shape instanceof runtime.PNurbs && shape.isValid)
        assert.equal(shape.faceCount,faces[i])
        if (packets.length === 1 && faces[i] === 1)
          assert(controlPoints.read(runtime,shape,true).points.some(p => Math.abs(p[2]-0.00025) < 1e-12))
        const mesh = runtime.nodecSubDDisplayMesh(shape,true,2)
        try { assert(mesh.isValid) } finally { mesh.delete() }
      } finally { shape.delete() }
    }
  }
  const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === id)
  for (const lines of [quad.slice(0,3), [...quad,quad[1]]]) {
    const result = global.PandaUIPackageExecution.execute(runtime,{ ...node.execution, inputs:[tree(lines),null,null] })
    assert(result.runtimeMessages.errors.length)
  }
}

function verifySkinEdgeSpans (net,face,us,vs) {
  const grid = []
  for (let j=0; j<vs.length; j+=8) for (let i=0; i<us.length; i+=8)
    grid.push({i,j,point:face.pointAt(us[i],vs[j])})
  const distance = (p,q) => Math.hypot(...p.map((x,i) => x-q[i]))
  const edges = net.edges(), visited = new Set()
  try {
    for (let k=0; k<edges.count; k++) {
      const edge = k ? edges.next():edges.first()
      const a = edge.vertex(0), b = edge.vertex(1)
      try {
        const ends = [a,b].map(vertex => grid.find(g => distance(g.point,vertex.surfacePoint)<1e-9))
        assert(ends.every(Boolean),'Skin edge endpoints must lie on the fitted surface')
        const [start,end] = ends
        assert.equal(Math.abs(start.i-end.i)+Math.abs(start.j-end.j),8)
        visited.add([grid.indexOf(start),grid.indexOf(end)].sort((a,b)=>a-b).join('/'))
        for (const clamp of [true,false]) {
          const curve = edge.surfaceCurve(clamp)
          try {
            assert(curve?.isValid)
            assert.deepEqual(curve.domain,[0,1])
            for (let step=0; step<=8; step++) {
              const t=step/8
              const expected=face.pointAt(us[start.i+(end.i-start.i)*t],vs[start.j+(end.j-start.j)*t])
              assert(distance(curve.pointAt(t),expected)<1e-9)
            }
          } finally { curve?.delete() }
        }
      } finally { a.delete(); b.delete(); edge.delete() }
    }
    assert.equal(visited.size,22)
  } finally { edges.delete() }
}

function testPNurbsLoft (runtime, run, manifests, tree) {
  const sections = [0,2].map(z => ({ __geo:'panda.line',data:[0,0,z,6,0,z] }))
  const [[packet]] = run('nodexformc','42a7ae80-61f1-413b-ba31-382638a15ec7',[sections])
  const loft = runtime.CommonObject.decode(packet.data)
  try {
    assert(loft instanceof runtime.NurbsSurface && loft.isValid)
    assert.deepEqual([loft.degree(0),loft.degree(1)],[3,3])
    assert.equal(loft.getUserString('PandaUI.PNurbs.Cage'),'tensor-grips-v1')
    const u = loft.domain(0), v = loft.domain(1)
    const mid = loft.pointAt((u[0]+u[1])/2,(v[0]+v[1])/2)
    assert(Math.hypot(mid[0]-3,mid[1],mid[2]-1)<1e-12)
    const brep=runtime.nodecPNurbsToNurbs(loft)
    try { assert(brep?.isValid) } finally { brep?.delete() }
    assert.equal(runtime.nodecPNurbsLoft([]),null)
  } finally { loft.delete() }
  const weightId = '354b20e6-7d3e-4d78-a520-0648380cf719'
  const profiles = [0,3].map(z => runtime.NurbsCurve.create(false,3,[[0,0,z],[1,1,z],[2,3,z],[3,2,z],[4,0,z]]))
  try {
    const curves = profiles.map(curve => ({ __geo:'panda.geometry', data:curve.encode() }))
    const [[open]] = run('nodexformc','42a7ae80-61f1-413b-ba31-382638a15ec7',[curves])
    const original = runtime.CommonObject.decode(open.data), cvs = original.points()
    try {
      assert.deepEqual([cvs.countU,cvs.countV],[4,5])
      // Reference SetGripWeights followed by ExtractNurbs on the same open loft.
      for (const [id,weight,expected] of [
        [0,2,[0.5902777777777778,0.6562500000000001,0.888888888888889]],
        [6,0.4,[0.6402677077523702,0.7197434467373117,0.9291689905186837]],
        [15,3.75,[0.6649915036696915,0.7387830362630609,1.0007954011352544]]
      ]) {
        const [[result]] = run('nodexformc',weightId,[[open],[id],[weight]])
        const restored = runtime.CommonObject.decode(result.data), edited = restored.points()
        try {
          for (let v=0; v<cvs.countV; v++) for (let u=0; u<cvs.countU; u++) {
            const before = cvs.get(u,v)
            assert.equal(before[3],1)
            const factor = v*cvs.countU+u === id ? weight : 1
            assert.deepEqual(edited.get(u,v),before.map(x => x*factor))
          }
          const sample = restored.pointAt(restored.domain(0)[1]/3,restored.domain(1)[1]/8)
          assert(Math.hypot(...sample.map((x,k) => x-expected[k])) < 1e-12)
        } finally { edited.delete(); restored.delete() }
      }
      const entry = manifests.find(m => m.id==='nodexformc').nodes.find(n => n.id===weightId)
      for (const invalid of [-1,20]) {
        const result = global.PandaUIPackageExecution.execute(runtime,{
          ...entry.execution,inputs:[[open],[0,invalid],[2]].map(tree)
        })
        assert(result.runtimeMessages?.errors?.length)
        assert(Object.values(result.outputs[0]).every(branch => branch[1].every(item => item == null)))
      }
    } finally { cvs.delete(); original.delete() }
  } finally { profiles.forEach(curve => curve.delete()) }
  const circles = [0,3].map(z => runtime.NurbsCurve.create(true,3,[[2,0,z],[0,2,z],[-2,0,z],[0,-2,z]]))
  try {
    const profiles = circles.map(curve => ({ __geo:'panda.geometry', data:curve.encode() }))
    const [[periodic]] = run('nodexformc','42a7ae80-61f1-413b-ba31-382638a15ec7',[profiles])
    const surface = runtime.CommonObject.decode(periodic.data)
    try {
      const cage = controlPoints.read(runtime,surface)
      assert.equal(cage.count,16)
      assert.deepEqual(Array.from(cage.cvIndices),[1,8,15,22,2,9,16,23,3,10,17,24,0,7,14,21])
      const topology = controlPoints.read(runtime,surface,true)
      assert.deepEqual([topology.count,topology.edges.length,topology.faces.length],[8,12,4])
      assert.deepEqual(topology.faces[3].corners,[6,7,1,0])
      for (const smooth of [false,true]) {
        const mesh = smooth ? runtime.nodecPNurbsPatchDisplayMesh(surface,3) : runtime.nodecPNurbsPatchControlMesh(surface)
        try {
          const preview = runtime.nodecMeshPreview(mesh)
          const wires = runtime.nodecPNurbsPatchViewportEdges(surface,3,smooth)
          assert.equal(preview.indices.length / 3, smooth ? 512 : 8)
          assert.equal(wires.positions.length / 6, smooth ? 96 : 12)
          assert.deepEqual(Array.from(wires.edgeRanges).filter((_,i)=>i%2===0),topology.edgeIds)
          if (smooth) {
            const firstRow = preview.positions.slice(0,27)
            assert.deepEqual(preview.positions.slice(-27),firstRow)
          }
        } finally { mesh.delete() }
      }
      const edit = controlPoints.read(runtime,surface,true,true,true,true)
      assert.deepEqual(Array.from(edit.gripOwner),[0,0,3,3,4,4,7,7,8,8,11,11,12,12,15,15])
      const seam = edit.faces[3].edgeIds.filter(id => edit.faces[0].edgeIds.includes(id))
      assert.equal(seam.length,1)
      const ends = new Set(edit.edges[edit.edgeIds.indexOf(seam[0])])
      const seamGrips = edit.points.flatMap((point,i) => ends.has(edit.gripOwner[i])
        ? [{index:i,point:[point[0]+0.25,point[1],point[2]]}] : [])
      assert.deepEqual(seamGrips.map(g=>g.index),[0,1,2,3])
      const moved = runtime.CommonObject.decode(controlPoints.set(runtime,surface,{updates:seamGrips}).geometry)
      try {
        assert(moved.isPeriodic(1))
        const [v0,v1]=moved.domain(1), [u0,u1]=moved.domain(0)
        for(let i=0;i<=16;++i) {
          const u=u0+(u1-u0)*i/16, a=moved.pointAt(u,v0), b=moved.pointAt(u,v1)
          assert(Math.hypot(...a.map((x,k)=>x-b[k]))<1e-10)
        }
      } finally { moved.delete() }
      for (const [i,edge] of topology.edgeIds.entries()) for (const exact of [false,true]) {
        const node=exact ? '8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996' : '122905f5-b1d9-58dc-958f-7afe1d2e03a9'
        const [[output]]=run('nodexformc',node,[[periodic],[edge],[.5],[false]])
        const inserted=runtime.CommonObject.decode(output.data)
        try {
          const edited=controlPoints.read(runtime,inserted,true)
          assert(inserted.isValid && inserted.isPeriodic(1))
          assert.deepEqual([edited.count,edited.edges.length,edited.faces.length],[10,15,5])
          const axial=topology.edges[i].map(index=>topology.points[index][2])
          const grips=controlPoints.read(runtime,inserted)
          assert.equal(grips.count,exact && axial[0]!==axial[1] ? 20 : 18)
          for (let j=0;j<8;j++) {
            const u=inserted.domain(0)[1]*(j+.5)/8
            const v=inserted.domain(1)[1]*(j+.25)/8
            const distance=(a,b)=>Math.hypot(...a.map((x,k)=>x-b[k]))
            assert(distance(inserted.pointAt(u,inserted.domain(1)[0]),inserted.pointAt(u,inserted.domain(1)[1]))<1e-10)
            if (exact) assert(distance(inserted.pointAt(u,v),surface.pointAt(u,v))<1e-10)
          }
          if (i===0 && !exact) {
            const u=surface.domain(0)[1]/2,v=surface.domain(1)[1]/8
            const sample=inserted.pointAt(u,v)
            assert(Math.hypot(sample[0]+.25,sample[1]-1.75,sample[2]-1.5)<1e-10)
            const index=grips.count-1, p=grips.points[index]
            const revised=controlPoints.set(runtime,inserted,{updates:[{index,point:[p[0],p[1],p[2]+1],weight:2}]})
            const restored=runtime.CommonObject.decode(revised.geometry)
            try {
              assert(restored.isPeriodic(1))
              assert.equal(controlPoints.read(runtime,restored).weights[index],2)
              assert(restored.pointAt(u,v)[2]>sample[2])
            } finally { restored.delete() }
          }
        } finally { inserted.delete() }
      }
      for (const id of [1,2,3,4]) {
        const refined = runtime.nodecPNurbsSubdivideFacesExact(surface,[id])
        const reopened = runtime.CommonObject.decode(refined.encode())
        try {
          const mesh = controlPoints.read(runtime,reopened,true)
          assert(reopened.isPeriodic(1))
          assert.deepEqual([mesh.count,mesh.edges.length,mesh.faces.length],[13,20,7])
          const grips = controlPoints.read(runtime,reopened)
          assert.equal(grips.count,23)
          const opposite = (id+1)%4+1
          const across = runtime.nodecPNurbsSubdivideFacesExact(reopened,[opposite])
          const complete = runtime.CommonObject.decode(across.encode())
          try {
            const joined = controlPoints.read(runtime,complete,true)
            assert.deepEqual([joined.count,joined.edges.length,joined.faces.length],[18,30,12])
            assert(joined.faces.every(f => f.corners.length===4))
            assert.equal(controlPoints.read(runtime,complete).count,30)
            assert(complete.isPeriodic(1))
          } finally { complete.delete(); across.delete() }
          const index = 20
          const center = grips.points[index]
          const point = [center[0],center[1],center[2]+1]
          const moved = controlPoints.set(runtime,reopened,{updates:[{index,point,weight:2}]})
          const edited = runtime.CommonObject.decode(moved.geometry)
          try {
            assert(edited.isPeriodic(1))
            const stored = controlPoints.read(runtime,edited)
            assert.deepEqual(stored.points[index],point)
            assert.equal(stored.weights[index],2)
            const u = edited.domain(0)[1]/2, v = edited.domain(1)[1]*(id-0.5)/4
            assert(edited.pointAt(u,v)[2]>reopened.pointAt(u,v)[2]+0.1)
          } finally { edited.delete() }
          for (const [a,b] of mesh.edges) {
            const uses = mesh.faces.filter(({corners}) => corners.some((p,i) => {
              const q = corners[(i+1)%corners.length]
              return (p===a && q===b) || (p===b && q===a)
            })).length
            const z = mesh.points[a][2]
            const boundary = (Math.abs(z)<1e-12 || Math.abs(z-3)<1e-12) && Math.abs(z-mesh.points[b][2])<1e-12
            assert.equal(uses,boundary ? 1 : 2)
          }
        } finally { reopened.delete(); refined.delete() }
      }
      for (const [index,weight,expected] of [
        [0,2,[-0.802702702702703,1.051351351351352,0.875675675675676]],
        [6,0.4,[-0.8427299703264095,0.9792284866468843,0.9317507418397625]],
        [15,3.75,[-0.9104908565928778,0.9147256977863332,1.0042348411934554]]
      ]) {
        const [[result]] = run('nodexformc','354b20e6-7d3e-4d78-a520-0648380cf719',[[periodic],[index],[weight]])
        const weighted = runtime.CommonObject.decode(result.data)
        try {
          const p = weighted.pointAt(weighted.domain(0)[1]/3,weighted.domain(1)[1]/8)
          assert(Math.hypot(...p.map((x,i) => x-expected[i])) < 1e-12)
        } finally { weighted.delete() }
      }
      const edited = controlPoints.set(runtime,surface,{updates:[{index:0,point:[1,3,1],weight:2}]})
      const plane = { __geo:'panda.plane', data:[0,0,4,1,0,0,0,1,0] }
      // Saved graph inputs can address the duplicate CV on the far side of the seam.
      const [[flattened]] = run('nodexformc','ef18e7f3-fba8-4b32-9043-5559b7f91a35',[[periodic],[5],[false],[plane]])
      for (const [archive,point,weight] of [[edited.geometry,[1,3,1],2],[flattened.data,[0,2,4],1]]) {
        const restored = runtime.CommonObject.decode(archive), cvs = restored.points()
        try {
          assert(restored.isValid && restored.isPeriodic(1))
          const updated = controlPoints.read(runtime,restored)
          assert.deepEqual(updated.points,[point,...cage.points.slice(1)])
          assert.deepEqual(Array.from(updated.weights),[weight,...cage.weights.slice(1)])
          assert.deepEqual(cvs.get(0,1),cvs.get(0,5))
        } finally { cvs.delete(); restored.delete() }
      }
    } finally { surface.delete() }
  } finally { circles.forEach(curve => curve.delete()) }
}

function verifyUniformLocalSkin (runtime, run, packet, local) {
  const id = 'e3b34a19-76db-4c46-815d-0d46bc32d855'
  const key = 'PandaUI.PNurbs.SkinLocal.v1'
  const original = local.getUserString(key)
  const [[output]] = run('nodexformc',id,[[packet]])
  const repaired = runtime.CommonObject.decode(output.data)
  const file = new runtime.File3dm(), table = file.objects(), attrs = new runtime.ObjectAttributes()
  try {
    assert.equal(local.getUserString(key), original)
    assert.notEqual(repaired.getUserString(key), original)
    table.add(repaired,attrs)
    const saved = runtime.File3dm.fromByteArray(file.toByteArray()), objects = saved.objects()
    const obj = objects.get(0), restored = obj.geometry()
    try {
      const cage = runtime.nodecPNurbsControlPoints(restored)
      assert.deepEqual(cage,runtime.nodecPNurbsControlPoints(local))
      const numbers = restored.getUserString(key).trim().split(/\s+/).map(Number)
      const before = original.trim().split(/\s+/).map(Number)
      const uv = new Map()
      for (let i=0;i<numbers.length;i+=4) {
        assert.equal(numbers[i],before[i])
        assert.equal(numbers[i+3],before[i+3])
        uv.set(numbers[i],numbers.slice(i+1,i+3))
      }
      const intervals = cage.edges.map(([a,b]) => {
        const p = uv.get(cage.vertexIds[a]), q = uv.get(cage.vertexIds[b])
        return Math.hypot(p[0]-q[0],p[1]-q[1])
      })
      const expected = [2/3,0.8,1,4/3,1.6]
      assert(intervals.every(d => expected.some(k => Math.abs(d-k)<1e-10)))
      assert(Math.abs(intervals.reduce((sum,d) => sum+Math.abs(d-1),0)-4.8)<1e-10)
      const [[repeated]] = run('nodexformc',id,[[{...output,data:restored.encode()}]])
      const again = runtime.CommonObject.decode(repeated.data)
      try { assert.equal(again.getUserString(key),restored.getUserString(key)) } finally { again.delete() }
      // A common multiplier on homogeneous weights preserves the entire
      // rational surface, including its interior and its trimmed isocurves.
      const scaled = runtime.CommonObject.decode(restored.encode())
      try {
        scaled.setUserString(key,numbers.map((x,i) => i%4===3 ? 2*x:x).join(' '))
        const breps = [restored,scaled].map(s => runtime.nodecPNurbsToNurbs(s))
        const tables = breps.map(b => b.faces()), faces = tables.map(t => t.get(0))
        const edges = scaled.edges()
        try {
          const [u,v] = [0,1].map(d => faces[0].domain(d)[1])
          const close = (a,b) => assert(Math.hypot(...a.map((x,i) => x-b[i]))<1e-9)
          for (let i=0;i<=8;++i) for (let j=0;j<=8;++j)
            close(faces[0].pointAt(i*u/8,j*v/8),faces[1].pointAt(i*u/8,j*v/8))
          for (let i=0;i<edges.count;++i) {
            const e = i ? edges.next():edges.first()
            const curve = e.surfaceCurve(false), clamped = e.surfaceCurve(true)
            try {
              const [a,b] = cage.edges[i].map(j => uv.get(cage.vertexIds[j]))
              for (const t of [0,0.25,0.5,0.75,1]) {
                const p = faces[0].pointAt(...a.map((x,j) => x+(b[j]-x)*t))
                close(curve.pointAt(t),p)
                close(clamped.pointAt(t),p)
              }
            } finally { curve?.delete(); clamped?.delete(); e.delete() }
          }
        } finally {
          edges.delete(); faces.forEach(x => x.delete()); tables.forEach(x => x.delete()); breps.forEach(x => x.delete())
        }
      } finally { scaled.delete() }
      const mesh = runtime.nodecPNurbsDisplayMesh(restored,true,3)
      try { assert(mesh.isValid) } finally { mesh.delete() }
    } finally { restored.delete(); obj.delete(); releaseClassHandle(objects); saved.delete() }
  } finally { attrs.delete(); releaseClassHandle(table); file.delete(); repaired.delete() }
}

function testPNurbsSkin (runtime, run, manifests, tree) {
  function checkArchivedSkinComb (net) {
    const edges=net.edges(), bounds=net.getBoundingBox()
    const size=Math.hypot(...bounds.max.map((v,i)=>v-bounds.min[i]))
    let curved=0
    try {
      for (let i=0;i<edges.count;i++) {
        const edge=i ? edges.next() : edges.first()
        const curve=edge.surfaceCurve(false)
        let marked
        try {
          const edit=runtime.nodecPNurbsCurvatureGraphEdges(net,1,[edge.id])
          marked=runtime.CommonObject.decode(edit.geometry)
          const comb=runtime.nodecPNurbsCurvatureComb(marked)
          const expected=[]
          let previous
          for (let j=0;j<=16;j++) {
            const t=j/16,p=curve.pointAt(t),k=curve.curvatureAt(t)
            const tip=p.map((v,d)=>v-0.005*size*size*k[d])
            if (Math.hypot(...tip.map((v,d)=>v-p[d]))<=1e-12*size) { previous=null; continue }
            expected.push(p,tip)
            if (previous) expected.push(previous,tip)
            previous=tip
          }
          if (expected.length===0) { assert.equal(comb,null); continue }
          curved++
          assert.deepEqual(comb.unavailable,[])
          assert.equal(comb.positions.length,3*expected.length)
          expected.forEach((p,j)=>p.forEach((v,d)=>assert(Math.abs(v-comb.origin[d]-comb.positions[3*j+d])<2e-6)))
        } finally { marked?.delete(); curve.delete(); edge.delete() }
      }
      assert(curved>0)
    } finally { bounds.delete(); edges.delete() }
  }
  const id = 'b149e91b-eb10-45a9-9335-f04f65d715ea'
  const a = [0,0,0], b = [10,0,0], c = [10,10,0], d = [0,10,0]
  const line = (a,b) => ({ __geo:'panda.line',data:a.concat(b) })
  const quad = [line(a,b),line(b,c),line(c,d),line(d,a)]
  const solve = curves => run('nodexformc',id,[curves,[0.001],[4]])[0]
  const grid = [...quad,line(b,[20,0,0]),line([20,0,0],[20,10,0]),line([20,10,0],c)]
  for (const [curves,vertices,faces] of [[quad,9,4],[[quad[0],quad[1],line(c,a)],7,3],[grid,15,8]]) {
    const [packet] = solve(curves)
    const net = runtime.CommonObject.decode(packet.data)
    try {
      assert(net instanceof runtime.PNurbs && net.isValid)
      assert.deepEqual([net.vertexCount,net.faceCount],[vertices,faces])
      const preview = runtime.nodecPNurbsDisplayMesh(net,true,2)
      try { assert(preview.isValid) } finally { preview.delete() }
    } finally { net.delete() }
  }
  const corners = [a,b,c,d]
  const profiles = corners.map((p,i) => runtime.Curve.createControlPointCurve([0,1/6,0.5,5/6,1].map((t,j) => {
    const q = corners[(i+1)%4]
    return [p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1]),j>0 && j<4 ? (i+1)*0.2 : 0]
  }),3))
  try {
    const [packet] = solve(profiles.map(curve => ({ __geo:'panda.geometry',data:curve.encode() })))
    const net = runtime.CommonObject.decode(packet.data)
    try {
      const points = runtime.nodecPNurbsControlPoints(net).points
      const expected = [[5,0,0.337403],[10,5,0.674112],[5,10,1.009473],[0,5,1.342895]]
      for (const target of expected) assert(points.some(p => Math.hypot(...p.map((x,i) => x-target[i]))<0.00001))
    } finally { net.delete() }
    const extension = [[b,[20,0,0]],[[20,0,0],[20,10,0]],[[20,10,0],c]]
    for (const [i,[p,q]] of extension.entries()) {
      profiles.push(runtime.Curve.createControlPointCurve([0,1/6,0.5,5/6,1].map((t,j) =>
        [p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1]),j>0 && j<4 ? (i+5)*0.2 : 0]),3))
    }
    const [joined] = solve(profiles.map(curve => ({ __geo:'panda.geometry',data:curve.encode() })))
    const connected = runtime.CommonObject.decode(joined.data)
    try {
      checkArchivedSkinComb(connected)
      const points = runtime.nodecPNurbsControlPoints(connected).points
      assert.deepEqual([points.length,connected.faceCount],[15,8])
      const cage = runtime.nodecPNurbsControlPoints(connected)
      const [[uniformPacket]] = run('nodexformc','e3b34a19-76db-4c46-815d-0d46bc32d855',[[joined]])
      const uniformSkin = runtime.CommonObject.decode(uniformPacket.data)
      try {
        assert.deepEqual(runtime.nodecPNurbsControlPoints(uniformSkin),cage)
        const brep = runtime.nodecPNurbsToNurbs(uniformSkin), faces = brep.faces(), face = faces.get(0)
        const patch = face.toNurbsSurface()
        try {
          for (const knots of [patch.knotsU(),patch.knotsV()]) {
            try {
              const values = [...new Set(Array.from({length:knots.count},(_,i)=>knots.get(i)))]
              assert(values.length>=3)
              assert(values.slice(1).every((v,i)=>v-values[i]===1))
            } finally { knots.delete() }
          }
        } finally { patch.delete(); face.delete(); faces.delete(); brep.delete() }
      } finally { uniformSkin.delete() }
      const seam = cage.edgeIds.filter((_,i) => cage.edges[i].every(v => Math.abs(points[v][0]-10)<0.2))
      assert.equal(seam.length,2)
      const inserted = connected.withInsertedPointExact([seam[0]],.35)
      try {
        assert(inserted?.isValid)
        const before=runtime.nodecPNurbsToNurbs(connected), after=runtime.nodecPNurbsToNurbs(inserted)
        const oldFaces=before.faces(), newFaces=after.faces()
        const a=oldFaces.get(0), b=newFaces.get(0)
        try {
          for (let i=0;i<=16;++i) for (let j=0;j<=16;++j) {
            const [s,t]=[i,j].map((index,d) => { const [lo,hi]=a.domain(d); return lo+(hi-lo)*index/16 })
            const p=a.pointAt(s,t), q=b.pointAt(s,t)
            assert(Math.hypot(...p.map((x,k)=>x-q[k]))<1e-9)
          }
        } finally { a.delete(); b.delete(); oldFaces.delete(); newFaces.delete(); before.delete(); after.delete() }
      } finally { inserted?.delete() }
      const [halves] = run('nodexformc','55fc8484-726b-5515-add2-e1266232ce47',[[joined],seam])
      assert.equal(halves.length,2)
      const sourceFaces = controlPoints.read(runtime, connected, true).faces
      const rightFaces = sourceFaces.filter(face => face.corners.some(i => points[i][0] > 11)).map(face => face.id)
      assert.equal(rightFaces.length, 4)
      const [kept] = run('nodexformc', '3276171f-cb58-4f7d-8e0d-e35d66cb3595', [[joined], rightFaces])[0]
      const retained = runtime.CommonObject.decode(kept.data)
      const file = new runtime.File3dm(), objects = file.objects(), attrs = new runtime.ObjectAttributes()
      try {
        objects.add(retained, attrs)
        const saved = runtime.File3dm.fromByteArray(file.toByteArray()), table = saved.objects()
        const item = table.get(0), restored = item.geometry()
        try {
          assert.deepEqual(controlPoints.read(runtime, restored, true).faces.map(face => face.id),
            sourceFaces.map(face => face.id).filter(id => !rightFaces.includes(id)))
          const brep = runtime.nodecPNurbsToNurbs(restored), surfaces = brep.faces(), surface = surfaces.get(0)
          try {
            assert(brep.isValid && surfaces.count === 1)
            const lengths = [0,1].map(axis => surface.domain(axis)).map(([lo,hi]) => hi-lo).sort((a,b) => a-b)
            assert(Math.abs(lengths[0]-0.94563)<0.002 || Math.abs(lengths[0]-0.96248)<0.002)
            assert(lengths.some(value => Math.abs(value-0.96248)<0.002))
            assert(lengths.some(value => Math.abs(value-0.94563)<0.002 || Math.abs(value-0.98525)<0.002))
            const grips = controlPoints.read(runtime, restored).points
            for (const u of surface.domain(0)) for (const v of surface.domain(1)) {
              const corner = surface.pointAt(u,v)
              assert(grips.some(p => Math.hypot(...p.map((x,i) => x-corner[i]))<1e-9))
            }
          } finally { surface.delete(); surfaces.delete(); brep.delete() }
        } finally { restored.delete(); item.delete(); releaseClassHandle(table); saved.delete() }
      } finally { attrs.delete(); releaseClassHandle(objects); file.delete(); retained.delete() }
      assert.equal(connected.deleteFaceArchives([rightFaces[0]]), null)
      assert.equal(connected.faceCount, 8)
      const lengths = []
      for (const half of halves) {
        const piece = runtime.CommonObject.decode(half.data)
        const saved = runtime.CommonObject.decode(piece.encode())
        const smooth = runtime.nodecPNurbsToNurbs(saved)
        const table = smooth.faces(), face = table.get(0)
        try {
          assert(saved.isValid && smooth.isValid)
          assert.deepEqual([saved.vertexCount,saved.faceCount,table.count],[9,4,1])
          const spans = [0,1].map(axis => {
            const [lo,hi] = face.domain(axis)
            return hi-lo
          })
          const common = spans.findIndex(length => Math.abs(length-0.96248)<0.002)
          assert(common>=0)
          lengths.push(spans[1-common])
        } finally { face.delete(); table.delete(); smooth.delete(); saved.delete(); piece.delete() }
      }
      lengths.sort((a,b) => a-b)
      assert(Math.abs(lengths[0]-0.94563)<0.002 && Math.abs(lengths[1]-0.98525)<0.002)
      assert.equal(connected.unweldEdgeArchives([seam[0]]),null)
      // Cutting one span off center exposes unequal first and second knot
      // intervals. The new smooth corners must interpolate their corner grips.
      const offCenter = cage.edgeIds.filter((_,i) => cage.edges[i].every(v => Math.abs(points[v][0]-5)<0.2))
      for (const archive of connected.unweldEdgeArchives(offCenter)) {
        const part = runtime.CommonObject.decode(archive), brep = runtime.nodecPNurbsToNurbs(part)
        const faces = brep.faces(), surface = faces.get(0)
        try {
          const grips = runtime.nodecPNurbsControlPoints(part).points
          for (const u of surface.domain(0)) for (const v of surface.domain(1)) {
            const corner = surface.pointAt(u,v)
            assert(grips.some(p => Math.hypot(...p.map((x,i) => x-corner[i]))<1e-9))
          }
        } finally { surface.delete(); faces.delete(); brep.delete(); part.delete() }
      }
      for (const target of [[5.053,0,0.258],[5.080,10,0.891],[15.050,0,1.617],[15.076,10,2.245]])
        assert(points.some(p => Math.hypot(...p.map((x,i) => x-target[i]))<0.025))
      const [[converted]] = run('nodexformc','c7184519-873d-4d18-8b07-53a772f8d142',[[joined]])
      const brep = runtime.CommonObject.decode(converted.data)
      const mesh = runtime.nodecPNurbsDisplayMesh(connected,true,3)
      const vertices = mesh.vertices(), faces = brep.faces()
      try {
        assert(brep instanceof runtime.Brep && brep.isValid)
        assert.equal(faces.count,1)
        const face = faces.get(0), surface = face.toNurbsSurface(), cvs = surface.points()
        try {
          assert.deepEqual([surface.degree(0),surface.degree(1)],[3,3])
          assert.deepEqual([cvs.countU,cvs.countV].sort((a,b) => a-b),[5,7])
          const samples = Array.from({length:vertices.count},(_,i) => vertices.get(i))
          const remaining = new Map(samples.map(p => [p.join(','),p]))
          assert.equal(remaining.size,561)
          const spanSamples = knots => {
            try {
              const values = [...new Set(Array.from({length:knots.count},(_,i) => knots.get(i)))]
              const result = []
              for (let i=1; i<values.length; i++)
                for (let j=0; j<8; j++) result.push(values[i-1]+(values[i]-values[i-1])*j/8)
              return result.concat(values.at(-1))
            } finally { knots.delete() }
          }
          const us = spanSamples(surface.knotsU()), vs = spanSamples(surface.knotsV())
          const longer = us.length>vs.length ? us:vs
          assert(Math.abs(longer[16]/longer.at(-1)-0.5)>0.009)
          for (const [j,v] of vs.entries()) for (const [i,u] of us.entries()) {
            const [x,y,z] = face.pointAt(u,v)
            const match = [...remaining.values()].find(p => Math.hypot(x-p[0],y-p[1],z-p[2])<0.000002)
            assert(match,`No smooth PNurbs sample near NURBS parameter grid (${i},${j})`)
            remaining.delete(match.join(','))
          }
          assert.equal(remaining.size,0)
          verifySkinEdgeSpans(connected,face,us,vs)
          const [[piece]] = run('nodexformc','101cb5b2-014f-5313-85ac-299cc10bddd5',[[joined],[1]])
          const local = runtime.CommonObject.decode(piece.data)
          try {
            assert.deepEqual([local.vertexCount,local.edgeCount,local.faceCount],[20,30,11])
            checkArchivedSkinComb(local)
            const edges = local.edges()
            let unclampedCount = 0
            try {
              for (let i=0; i<edges.count; i++) {
                const edge = i ? edges.next() : edges.first()
                const raw = edge.surfaceCurve(false), clamped = edge.surfaceCurve(true)
                const rawKnots = raw.knots(), clampedKnots = clamped.knots()
                try {
                  if (!rawKnots.isClampedStart || !rawKnots.isClampedEnd) unclampedCount++
                  assert(clampedKnots.isClampedStart && clampedKnots.isClampedEnd)
                  for (let j=0; j<=16; j++) {
                    const p = raw.pointAt(j/16), q = clamped.pointAt(j/16)
                    assert(Math.hypot(...p.map((x,k) => x-q[k])) < 1e-10)
                  }
                } finally {
                  rawKnots.delete(); clampedKnots.delete(); raw.delete(); clamped.delete(); edge.delete()
                }
              }
              assert(unclampedCount > 0)
            } finally { edges.delete() }
            const grips = runtime.nodecPNurbsControlPoints(local)
            verifyUniformLocalSkin(runtime, run, piece, local)
            const inserted=local.withInsertedEdge([grips.edgeIds[0]],false,.5,false)
            try {
              assert(inserted?.isValid,'Simple insertion on a locally subdivided curve-network Skin')
              const topology=controlPoints.read(runtime,inserted,true)
              assert.equal(topology.faces.length,local.faceCount+1)
              for (const p of grips.points) assert(topology.points.some(q=>Math.hypot(...q.map((x,i)=>x-p[i]))<1e-9))
            } finally { inserted?.delete() }
            const mid = grips.points.findIndex(p => Math.hypot(p[0]-2.513226,p[1]-2.5,p[2]-.400177)<2e-5)
            assert(mid>=0)
            const moved = runtime.nodecPNurbsSetControlPoints(local,[grips.vertexIds[mid]],grips.points[mid].map((x,k)=>x+(k===2?1:0)))
            const restored = runtime.CommonObject.decode(moved.encode())
            const originalBrep = runtime.nodecPNurbsToNurbs(local), editedBrep = runtime.nodecPNurbsToNurbs(restored)
            const originals=originalBrep.faces(), edits=editedBrep.faces(), original=originals.get(0), edit=edits.get(0)
            try {
              for (const u of us) for (const v of vs) {
                const p=original.pointAt(u,v),q=face.pointAt(u,v)
                assert(Math.hypot(...p.map((x,k)=>x-q[k]))<1e-10)
              }
              const p=original.pointAt(us[4],vs[4]),q=edit.pointAt(us[4],vs[4])
              assert(q[2]>p[2]+.1)
              assert(Math.hypot(q[0]-p[0],q[1]-p[1])<1e-10)
            } finally {
              original.delete(); edit.delete(); originals.delete(); edits.delete()
              originalBrep.delete(); editedBrep.delete(); restored.delete(); moved.delete()
            }
          } finally { local.delete() }
          // Selected faces in different coarse cells can have crossing cubic T extensions.
          for (const selection of [[1,3],[3,1,3],[2,5]]) {
            const output = connected.withFacesSubdividedExact(selection)
            try {
              assert(output?.isValid)
              assert.deepEqual([output.vertexCount,output.faceCount],[29,18])
              if (selection.includes(3)) {
                const grips = runtime.nodecPNurbsControlPoints(output).points
                const hasAnchor = (u,v) => grips.some(p => Math.round(p[0]/2.5) === u && Math.round(p[1]/2.5) === v)
                assert.equal(hasAnchor(1,4),selection[0] === 1)
                assert.equal(hasAnchor(0,3),selection[0] === 3)
              }
              const smooth = runtime.nodecPNurbsToNurbs(output), faces = smooth.faces(), patch = faces.get(0)
              try {
                for (const u of us) for (const v of vs) {
                  const expected = face.pointAt(u,v), actual = patch.pointAt(u,v)
                  assert(Math.hypot(...actual.map((x,i) => x-expected[i])) < 1e-10)
                }
              } finally { patch.delete(); faces.delete(); smooth.delete() }
            } finally { output?.delete() }
          }
          // Local cuts can leave intermediate vertices along one side of a
          // parametric rectangle. Its four corners survive a document round trip.
          const firstCut = connected.withFacesSubdividedExact([2,3,5])
          const savedCut = runtime.CommonObject.decode(firstCut.encode())
          try {
            for (const id of [8,11,12,13,14,15,16,20]) {
              const repeated = savedCut.withFacesSubdividedExact([id])
              try {
                assert(repeated?.isValid && repeated.faceCount > savedCut.faceCount, 'Repeated Skin face '+id)
                const smooth = runtime.nodecPNurbsToNurbs(repeated), surfaces = smooth.faces(), patch = surfaces.get(0)
                try {
                  for (const u of us) for (const v of vs) {
                    const expected = face.pointAt(u,v), actual = patch.pointAt(u,v)
                    assert(Math.hypot(...actual.map((x,i) => x-expected[i])) < 1e-10)
                  }
                } finally { patch.delete(); surfaces.delete(); smooth.delete() }
              } finally { repeated?.delete() }
            }
          } finally { savedCut.delete(); firstCut.delete() }
          const ids = Array.from({length:8},(_,i)=>8-i)
          const [[refinedPacket]] = run('nodexformc','101cb5b2-014f-5313-85ac-299cc10bddd5',[[joined],ids])
          const refined = runtime.CommonObject.decode(refinedPacket.data)
          const refinedBrep = runtime.nodecPNurbsToNurbs(refined), refinedFaces = refinedBrep.faces(), refinedFace = refinedFaces.get(0)
          try {
            assert(refined instanceof runtime.PNurbs && refined.isValid)
            assert.deepEqual([refined.vertexCount,refined.edgeCount,refined.faceCount],[45,76,32])
            for (const u of us) for (const v of vs) {
              const [x,y,z] = face.pointAt(u,v), p = refinedFace.pointAt(u,v)
              assert(Math.hypot(x-p[0],y-p[1],z-p[2])<1e-10)
            }
            assert.equal(refined.withFacesSubdividedExact([99999]),null)
            const again = refined.withFacesSubdividedExact(Array.from({length:32},(_,i)=>i+1))
            try { assert.deepEqual([again.vertexCount,again.faceCount],[153,128]) } finally { again?.delete() }
          } finally { refinedFace.delete(); refinedFaces.delete(); refinedBrep.delete(); refined.delete() }
          const controls = runtime.nodecPNurbsControlPoints(connected)
          const raised = controls.points.flatMap(([x,y,z]) => [x,y,z+2])
          const edited = runtime.nodecPNurbsSetControlPoints(connected,controls.vertexIds,raised)
          const reopened = runtime.CommonObject.decode(edited.encode())
          const copy = runtime.nodecPNurbsToNurbs(reopened), copies = copy.faces(), lifted = copies.get(0)
          try {
            assert.deepEqual(lifted.domain(0),face.domain(0))
            assert.deepEqual(lifted.domain(1),face.domain(1))
            const u = us[5], v = vs[9], [x,y,z] = face.pointAt(u,v)
            const [a,b,c] = lifted.pointAt(u,v)
            assert(Math.hypot(x-a,y-b,z+2-c)<1e-9)
            verifySkinEdgeSpans(reopened,lifted,us,vs)
          } finally { lifted.delete(); copies.delete(); copy.delete(); reopened.delete(); edited.delete() }
        } finally { cvs.delete(); surface.delete(); face.delete() }
      } finally { faces.delete(); vertices.delete(); mesh.delete(); brep.delete() }
    } finally { connected.delete() }
  } finally { profiles.forEach(curve => curve.delete()) }
  const node = manifests.find(m => m.id==='nodexformc').nodes.find(n => n.id===id)
  for (const curves of [quad.slice(0,3), [...quad,quad[1]], [line(a,c),line(c,b),line(b,d),line(d,a)]]) {
    const result = global.PandaUIPackageExecution.execute(runtime,{ ...node.execution,inputs:[tree(curves),null,null] })
    assert(result.runtimeMessages.errors.length)
  }
}

function testPNurbsPipe (runtime, run) {
  const line = (a,b) => ({ __geo:'panda.line', data:[...a,...b] })
  const a=[0,0,0], b=[0,0,10], c=[10,0,10], d=[10,0,0]
  const first=line(a,b)
  for (const [rails, vertices, faces] of [
    [[first],28,26], [[first,line(b,c)],48,46],
    [[first,line(b,c),line(b,[0,10,10])],68,66],
    [[first,line(d,c)],56,52], [[first,line(b,c),line(c,d),line(d,a)],80,80],
    [[first,line([0,0,5],[10,0,5])],52,50],
    [[first,line([-10,0,5],[10,0,5])],72,70],
    [[first,line([0.0005,0,5],[10,0,5])],52,50],
    [[first,line([-10,0.1,5],[10,0.1,5])],76,72]
  ]) {
    const [outputs]=run('nodexformc','9fdcc5f2-a6e2-4a7c-b8f7-8e8aefc5916a',[rails,[1],[0.001]])
    assert.equal(outputs.length,1)
    const pipe=runtime.CommonObject.decode(outputs[0].data)
    try {
      assert(pipe instanceof runtime.PNurbs && pipe.isValid)
      assert.deepEqual([pipe.vertexCount,pipe.faceCount],[vertices,faces])
      const mesh=runtime.nodecPNurbsDisplayMesh(pipe,true,2)
      try { assert(runtime.nodecMeshPreview(mesh).indices.length > faces*6) } finally { mesh.delete() }
    } finally { pipe.delete() }
  }
  const bent=runtime.Curve.createControlPointCurve([a,b,c],1)
  const quadratic=runtime.Curve.createControlPointCurve([[-10,0,0],[0,10,0],[10,0,0]],2)
  try {
    for (const [path,branch,vertices,faces] of [
      [bent,line(b,[0,10,10]),68,66],
      [quadratic,line([0,5,-10],[0,5,10]),96,94]
    ]) {
      const source=path.encode()
      const [[packet]]=run('nodexformc','9fdcc5f2-a6e2-4a7c-b8f7-8e8aefc5916a',
        [[{__geo:'panda.curve',data:source},branch],[1],[0.001]])
      const net=runtime.CommonObject.decode(packet.data)
      try {
        assert(net.isValid && net instanceof runtime.PNurbs)
        assert.deepEqual([net.vertexCount,net.faceCount],[vertices,faces])
        assert.deepEqual(path.encode(),source)
      } finally { net.delete() }
    }
  } finally { quadratic.delete(); bent.delete() }
  // Exercise polygonal junctions in a tilted plane, with alternating rail
  // directions. Reopening must retain shared corners and oriented polygons.
  for (const [arms,length,vertices,faces] of [[3,10,66,65],[5,3,48,46],[6,10,128,126],[7,10,154,149],[7,1,70,65],[12,10,216,206]]) {
    const origin=[15,-3,21]
    const rails=Array.from({length:arms},(_,i)=>{
      const angle=2*Math.PI*i/arms
      const y=length*Math.sin(angle)/Math.sqrt(2)
      const end=[origin[0]+length*Math.cos(angle),origin[1]+y,origin[2]+y]
      return i%2 ? line(end,origin) : line(origin,end)
    }).reverse()
    const [[packet]]=run('nodexformc','9fdcc5f2-a6e2-4a7c-b8f7-8e8aefc5916a',[rails,[1],[0.001]])
    const pipe=runtime.CommonObject.decode(packet.data)
    const model=new runtime.File3dm(), objects=model.objects(), attributes=new runtime.ObjectAttributes()
    try {
      const id=objects.add(pipe,attributes)
      const reopened=runtime.File3dm.fromByteArray(model.toByteArray()), table=reopened.objects()
      const obj=table.findId(id), copy=obj.geometry()
      try {
        assert(copy instanceof runtime.PNurbs && copy.isValid)
        assert.deepEqual([copy.vertexCount,copy.faceCount],[vertices,faces])
        const cage=controlPoints.read(runtime,copy,true)
        if (arms===5 || arms===6) assert(cage.faces.every(f=>f.corners.length===4))
        else assert.equal(cage.faces.filter(f=>f.corners.length===arms).length,2)
        const edges=new Map()
        for (const {corners} of cage.faces) for (let k=0;k<corners.length;k++) {
          const a=corners[k], b=corners[(k+1)%corners.length], key=Math.min(a,b)+','+Math.max(a,b)
          const directions=edges.get(key) || []
          directions.push(a<b ? 1 : -1)
          edges.set(key,directions)
        }
        for (const pair of edges.values()) assert(pair.length===2 && pair[0]===-pair[1])
      } finally { copy.delete(); obj.delete(); releaseClassHandle(table); reopened.delete() }
    } finally { attributes.delete(); releaseClassHandle(objects); model.delete(); pipe.delete() }
  }
}

function testPNurbsExtrudeLines (runtime, run, manifests, tree) {
  const id = 'd8cfb062-227a-4ee7-b284-467ccb2ab9e0'
  const vector = {__geo:'panda.vector', data:[0,0,-3]}
  const line = (a,b) => ({__geo:'panda.line', data:a.concat(b)})
  const a = [0,0,0], b = [2,0,0], c = [2,1,0]
  const expected = [[a,b],[b,c],[a,b].map(([x,y])=>[x,y,-3]),[b,c].map(([x,y])=>[x,y,-3]),
    ...[a,b,c].map(p=>[p,[p[0],p[1],-3]])]
  const key = pair => pair.map(p=>p.join(',')).sort().join('|')
  const [edges] = run('nodexformc', id, [[line(a,b),line(b,c),line(b,a)],[vector]])
  const keys = edges.map(packet => {
    const edge = runtime.CommonObject.decode(packet.data)
    try { return key(edge.domain.map(t=>edge.pointAt(t))) } finally { edge.delete() }
  })
  assert.deepEqual(keys.sort(), expected.map(key).sort())
  const document = new runtime.File3dm(), table = document.objects(), attrs = new runtime.ObjectAttributes()
  let saved
  try {
    for (const packet of edges) {
      const curve = runtime.CommonObject.decode(packet.data)
      try { table.add(curve, attrs) } finally { curve.delete() }
    }
    saved = runtime.File3dm.fromByteArray(document.toByteArray())
  } finally { attrs.delete(); releaseClassHandle(table); document.delete() }
  const objects = saved.objects()
  try {
    assert.equal(objects.count, edges.length)
    for (let i = 0; i < objects.count; i++) {
      const obj = objects.get(i), curve = obj.geometry()
      try { assert(curve instanceof runtime.Curve && curve.isValid) } finally { curve.delete(); obj.delete() }
    }
  } finally { releaseClassHandle(objects); saved.delete() }
  const curves = [[0,2,0],[0,-2,0]].map(mid=>runtime.Curve.createControlPointCurve([a,mid,b],2))
  try {
    const packets = curves.map(curve=>({__geo:'panda.geometry',data:curve.encode()}))
    const [network] = run('nodexformc', id, [[...packets,packets[0]],[vector]])
    assert.equal(network.length, 6)
    const samples = network.map(packet => {
      const edge = runtime.CommonObject.decode(packet.data)
      try { return edge.pointAt((edge.domain[0]+edge.domain[1])/2).join(',') }
      finally { edge.delete() }
    })
    for (const y of [1,-1]) for (const z of [0,-3]) assert(samples.includes([.5,y,z].join(',')))
  } finally { curves.forEach(curve=>curve.delete()) }
  const node = manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===id)
  const failed = global.PandaUIPackageExecution.execute(runtime,{
    ...node.execution, inputs:[tree([line(a,b)]),tree([{...vector,data:[0,0,0]}])]
  })
  assert(failed.runtimeMessages.errors.length)
}

function testPNurbsExtrude (runtime,run,plane,manifests,tree) {
  const id='ad4b24a8-df2d-4fe1-9cc1-e478e97bcc35'
  const entry=manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===id)
  const source=run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[2],[2],[2]])[0][0]
  const vector={__geo:'panda.vector',data:[0.5,-0.25,2]}
  const original=runtime.CommonObject.decode(source.data)
  try {
    const cage=controlPoints.read(runtime,original,true)
    const edge=cage.edges.findIndex(([a,b])=>cage.points[a][1]===-1 && cage.points[b][1]===-1)
    assert(edge>=0)
    const cornerFace = cage.faces.find(face => face.corners.every(index =>
      cage.points[index][0] <= 0 && cage.points[index][1] <= 0))
    const alongId = 'd796b138-7e18-445e-8906-c51517b7f611'
    for (const [pathPoints, segments, sample] of [
      [[[30,0,0],[30,0,2],[32,0,2]], 2, [32,-1,33]],
      [[[0,0,0],[0,0,2],[2,0,3],[2,3,4]], 3, [-0.10625101,-0.77671077,2.64237719]]
    ]) {
      const path = runtime.Curve.createControlPointCurve(pathPoints, pathPoints.length - 1)
      try {
        const curve = {__geo:'panda.geometry', data:path.encode()}
        const output = run('nodexformc', alongId, [[source],[cornerFace.id],[curve],[segments],[true]])[0]
        assert.equal(output.length, 1)
        const swept = runtime.CommonObject.decode(output[0].data)
        try {
          assert(swept instanceof runtime.PNurbs && swept.isValid)
          assert.equal(swept.faceCount, 4 + 4 * segments)
          assert(controlPoints.read(runtime, swept).points.some(point =>
            Math.hypot(...point.map((value, axis) => value - sample[axis])) < 3e-5))
        } finally { swept.delete() }
      } finally { path.delete() }
    }
    for (const [ids,segments,faces,expected] of [
      [[1],2,true,[17,28,12]],[[1,2],2,true,[21,36,16]],[[cage.edgeIds[edge]],2,false,[13,18,6]]
    ]) {
      const result=run('nodexformc',id,[[source],ids,[vector],[segments],[faces]])[0][0]
      const shape=runtime.CommonObject.decode(result.data)
      try {
        assert(shape.isValid)
        assert.deepEqual([shape.vertexCount,shape.edgeCount,shape.faceCount],expected)
        const zs=controlPoints.read(runtime,shape).points.map(p=>p[2])
        assert.deepEqual([...new Set(zs)].sort(),[0,1,2])
        const file = new runtime.File3dm(), table = file.objects(), attrs = new runtime.ObjectAttributes()
        let reopened
        try {
          table.add(shape, attrs)
          reopened = runtime.File3dm.fromByteArray(file.toByteArray())
        } finally { attrs.delete(); releaseClassHandle(table); file.delete() }
        const objects = reopened.objects(), object = objects.get(0), restored = object.geometry()
        try {
          assert(restored instanceof runtime.PNurbs)
          assert.deepEqual(controlPoints.read(runtime, restored, true), controlPoints.read(runtime, shape, true))
          const smooth = runtime.nodecSubDDisplayMesh(restored, true, 2)
          try {
            const vertices = smooth.vertices()
            try { assert(vertices.count > restored.vertexCount) } finally { vertices.delete() }
          } finally { smooth.delete() }
        } finally { restored.delete(); object.delete(); releaseClassHandle(objects); reopened.delete() }
      } finally {shape.delete()}
    }
    const line = new runtime.LineCurve([0,0,0], vector.data)
    try {
      const curve = {__geo:'panda.geometry', data:line.encode()}
      const selected = [cage.edgeIds[edge]]
      const straight = run('nodexformc', id, [[source],selected,[vector],[4],[false]])[0][0]
      const alongNode = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === alongId)
      const reply = global.PandaUIPackageExecution.execute(runtime, {
        ...alongNode.execution, inputs: [tree([source]),tree(selected),tree([curve]),null,tree([false])]
      })
      assert.deepEqual(reply.runtimeMessages.errors, [])
      const along = Object.values(reply.outputs[0])[0][1][0]
      const expected = runtime.CommonObject.decode(straight.data)
      const actual = runtime.CommonObject.decode(along.data)
      try {
        const a = controlPoints.read(runtime, actual, true), b = controlPoints.read(runtime, expected, true)
        assert.deepEqual(a.faces, b.faces)
        assert.deepEqual(a.edges, b.edges)
        assert.equal(a.points.length, b.points.length)
        a.points.forEach((p,i) => assert(Math.hypot(...p.map((x,j) => x-b.points[i][j])) < 1e-10))
      } finally { actual.delete(); expected.delete() }
    } finally { line.delete() }
    for (const [ids,delta,segments] of [[[99],vector,1],[[1],vector,0],[[1],{...vector,data:[0,0,0]},1]]) {
      const failure=global.PandaUIPackageExecution.execute(runtime,{...entry.execution,
        inputs:[[source],ids,[delta],[segments],[true]].map(tree)})
      assert(failure.runtimeMessages.errors.length)
    }
    assert.equal(original.faceCount,4)
  } finally {original.delete()}
}

function testPNurbsAppend (runtime,run,point,manifests,tree) {
  const frame={__geo:'panda.plane',data:[1.5,1.5,0,1,0,0,0,1,0]}
  const source=run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[frame],[3],[3],[3]])[0][0]
  const id='b9f3ffb1-088b-5e7c-a524-b427e6060a42'
  const entry=manifests.find(m=>m.id==='nodexformc').nodes.find(n=>n.id===id)
  const quad=[[0,0],[-1,0],[-1,1],[0,1]]
  for (const [polygon,counts] of [
    [quad,[18,27,10]],[[...quad].reverse(),[18,27,10]],[[...quad,quad[0]],[18,27,10]],
    [[[.005,0],[-1,0],[-1,1],[.005,1]],[18,27,10]],
    [[[9,9],[10,9],[9,10]],[19,27,10]],[[[0,0],[-1,0],[-1,-1]],[18,27,10]],
    [[[0,0],[1,0],[1,1],[0,1]],[16,24,9]],[[[0,0],[.001,0],[-1,0]],[16,24,9]],
    [[[1,1],[2,1],[1.5,3.5]],[17,26,10]]
  ]) {
    const result=run('nodexformc',id,[[source],polygon.map(([x,y])=>point(x,y,0)),[.01]])[0]
    assert.equal(result.length,1)
    const net=runtime.CommonObject.decode(result[0].data)
    try {
      assert(net.isValid)
      assert.deepEqual([net.vertexCount,net.edgeCount,net.faceCount],counts)
      if (polygon===quad) {
        const cage=controlPoints.read(runtime,net,true)
        const ring=cage.faces.at(-1).corners.map(i=>cage.points[i])
        assert.deepEqual(ring,[[0,0,0],[0,1,0],[-1,1,0],[-1,0,0]])
        const file=new runtime.File3dm(), table=file.objects(), attrs=new runtime.ObjectAttributes()
        try {
          table.add(net,attrs)
          const saved=runtime.File3dm.fromByteArray(file.toByteArray()), objects=saved.objects()
          const obj=objects.get(0), reopened=obj.geometry()
          try {assert.deepEqual(controlPoints.read(runtime,reopened,true).faces,cage.faces)}
          finally {reopened.delete();obj.delete();releaseClassHandle(objects);saved.delete()}
        } finally {attrs.delete();releaseClassHandle(table);file.delete()}
      }
    }
    finally {net.delete()}
  }
  const original = runtime.CommonObject.decode(source.data)
  const placement = runtime.Transform.identity()
  try {
    placement.m00 = 4
    placement.m11 = 0.25
    placement.m03 = 10
    placement.m13 = -2
    // A 0.02 model-space gap exceeds tolerance even though the local gap is only 0.005.
    for (const [gap, expectedVertices] of [[0.005, 18], [0.02, 20]]) {
      const world = [10 + gap, -2, 0, 6, -2, 0, 6, -1.75, 0, 10 + gap, -1.75, 0]
      const appended = original.withAppendedFace(world, 0.01, placement)
      try {
        assert(appended?.isValid)
        assert.equal(appended.vertexCount, expectedVertices)
        assert.equal(appended.faceCount, 10)
        assert(controlPoints.read(runtime, appended, true).points.some(([x,y,z]) => x === -1 && y === 1 && z === 0))
      } finally { appended?.delete() }
    }
    assert.equal(original.faceCount, 9)
  } finally { placement.delete(); original.delete() }
  const corners=quad.map(([x,y])=>point(x,y,0))
  const defaults=run('nodexformc',id,[[source],corners,[]])[0]
  assert.equal(defaults.length,1)
  for (const [inputs,tol] of [[corners.slice(0,2),.01],[corners,0],[corners,-1]]) {
    const r=global.PandaUIPackageExecution.execute(runtime,{...entry.execution,inputs:[[source],inputs,[tol]].map(tree)})
    assert(r.runtimeMessages.errors.length)
  }
}

function testPNurbsClosedMidpoint (runtime, run, plane) {
  const boxNode='b1b26a5c-719b-4337-8780-d7baafa4ad01'
  const exactNode='8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996'
  for (const spans of [1,2]) {
    const [[packet]]=run('nodexformc',boxNode,[[plane],[2],[spans],[spans],[spans]])
    const source=runtime.CommonObject.decode(packet.data)
    try {
      const before=controlPoints.read(runtime,source,true)
      const first=before.faces[0]
      const adjacent=before.faces.find(f=>f!==first && f.corners.filter(i=>first.corners.includes(i)).length===2)
      const disjoint=before.faces.find(f=>f.corners.every(i=>!first.corners.includes(i)))
      assert.equal(source.withInsertedEdge([first.id,disjoint.id],true,.5,true),null)
      const corner=spans===1 ? 10/9 : 14/9
      for (const [ids,faces] of [...before.edgeIds.map(id=>[[id],false]),[[first.id,adjacent.id],true]]) {
        const [[out]]=run('nodexformc',exactNode,[[packet],ids,[.5],[faces]])
        const net=runtime.CommonObject.decode(out.data)
        try {
          const top=controlPoints.read(runtime,net,true)
          const faceCount=24*spans*spans
          assert(net.isValid)
          assert.deepEqual([top.points.length,top.edges.length,top.faces.length],[faceCount+2,faceCount*2,faceCount])
          assert(top.faces.every(f=>f.corners.length===4))
          assert(top.points.some(p=>Math.hypot(...p.map(x=>x-corner))<1e-12))
          if (faces) {
            const file=new runtime.File3dm(),objects=file.objects(),attrs=new runtime.ObjectAttributes()
            try {
              objects.add(net,attrs)
              const saved=runtime.File3dm.fromByteArray(file.toByteArray()),table=saved.objects()
              const item=table.get(0),restored=item.geometry()
              try { assert.deepEqual(controlPoints.read(runtime,restored,true),top) }
              finally { restored.delete();item.delete();releaseClassHandle(table);saved.delete() }
            } finally { attrs.delete();releaseClassHandle(objects);file.delete() }
          }
        } finally { net.delete() }
      }
      assert.deepEqual(controlPoints.read(runtime,source,true),before)
    } finally { source.delete() }
  }
}

function testPNurbsDyadicLayout (runtime, run, plane) {
  function verifyAdaptiveWires (shape) {
    const lines = runtime.nodecEdgePreview(shape, 0.01, 0.1)
    const mesh = runtime.nodecPNurbsDisplayMesh(shape, true, 3)
    const vertices = mesh.vertices(), faces = mesh.faces()
    try {
      const sorted = Array.from({length: vertices.count}, (_, id) => ({point: vertices.get(id), id}))
        .sort((a, b) => a.point[0] - b.point[0])
      const key = (a, b) => a < b ? a + ',' + b : b + ',' + a
      const meshEdges = new Set()
      for (let i = 0; i < faces.count; i++) {
        const face = faces.get(i)
        for (let j = 0; j < 4; j++) meshEdges.add(key(face[j], face[(j + 1) % 4]))
      }
      const vertexAt = offset => {
        const [x,y,z] = lines.origin.map((v, j) => v + lines.positions[offset+j])
        let lo = 0, hi = sorted.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (sorted[mid].point[0] < x - 1e-6) lo = mid + 1
          else hi = mid
        }
        for (let i = lo; i < sorted.length && sorted[i].point[0] <= x + 1e-6; i++) {
          const [u,v,w] = sorted[i].point
          if (Math.hypot(x-u,y-v,z-w) < 1e-6) return sorted[i].id
        }
        assert.fail('Adaptive wire misses limit mesh vertex')
      }
      const wires = new Set(), degree = new Map()
      for (let i = 0; i < lines.positions.length; i += 6) {
        const a = vertexAt(i), b = vertexAt(i+3), edge = key(a,b)
        assert(meshEdges.has(edge) && !wires.has(edge), 'Adaptive wire must follow a unique mesh edge')
        wires.add(edge)
        for (const v of [a,b]) degree.set(v,(degree.get(v) || 0)+1)
      }
      const cage = controlPoints.read(runtime,shape,true)
      const expected = Array(cage.points.length).fill(0)
      for (const edge of cage.edges) for (const v of edge) expected[v]++
      assert.deepEqual([...degree.values()].filter(n => n !== 2).sort(),expected.sort())
      return lines.positions
    } finally { faces.delete(); vertices.delete(); mesh.delete() }
  }
  const [[shortBox]] = run('nodexformc', 'b1b26a5c-719b-4337-8780-d7baafa4ad01', [[plane], [2], [3], [3], [3]])
  const shortSource = runtime.CommonObject.decode(shortBox.data)
  try {
    const input = controlPoints.read(runtime, shortSource, true)
    // Independent cuts around the same three-valent corner compete on a later
    // refinement. The archived geometry must retain their creation order.
    for (const [seed, cases] of [
      [[50], [[56,214,205],[20,214,205]]],
      [[50,41], [[56,236,227],[20,236,227],[70,237,228]]]
    ]) {
      const first = shortSource.withFacesSubdividedExact(seed)
      try {
        const reopened = runtime.CommonObject.decode(first.encode())
        try {
          for (const [id, grips, faces] of cases) {
            const second = reopened.withFacesSubdividedExact([id])
            try {
              assert(second?.isValid)
              assert.deepEqual([second.vertexCount,second.faceCount],[grips,faces])
              if (seed.length === 2 && id === 70) {
                const savedSecond = runtime.CommonObject.decode(second.encode())
                try {
                  const transitionFace = controlPoints.read(runtime,savedSecond,true).faces.find(face => face.id === 5)
                  assert.equal(transitionFace.corners.length,5)
                  const transition = savedSecond.withFacesSubdividedExact([transitionFace.id])
                  try {
                    assert(transition?.isValid)
                    assert.deepEqual([transition.vertexCount,transition.edgeCount,transition.faceCount],[274,535,263])
                  } finally { transition?.delete() }
                  const third = savedSecond.withFacesSubdividedExact([115])
                  try {
                    assert(third?.isValid)
                    const reopenedThird = runtime.CommonObject.decode(third.encode())
                    try {
                      assert.deepEqual([reopenedThird.vertexCount,reopenedThird.edgeCount,reopenedThird.faceCount],[257,499,244])
                      assert.deepEqual(controlPoints.read(runtime,reopenedThird,true).weights,controlPoints.read(runtime,third,true).weights)
                      const fourth = reopenedThird.withFacesSubdividedExact([1])
                      try {
                        assert(fourth?.isValid)
                        const savedFourth = runtime.CommonObject.decode(fourth.encode())
                        try {
                          assert.deepEqual([savedFourth.vertexCount,savedFourth.edgeCount,savedFourth.faceCount],[284,550,268])
                          assert.deepEqual(controlPoints.read(runtime,savedFourth,true).points,controlPoints.read(runtime,fourth,true).points)
                        } finally { savedFourth.delete() }
                      } finally { fourth?.delete() }
                    } finally { reopenedThird.delete() }
                  } finally { third?.delete() }
                } finally { savedSecond.delete() }
              }
            } finally { second?.delete() }
          }
        } finally { reopened.delete() }
      } finally { first.delete() }
    }

    const [[weightedBox]] = run('nodexformc','354b20e6-7d3e-4d78-a520-0648380cf719',
      [[shortBox],[0,input.count-1],[2.5]])
    const direct = runtime.CommonObject.decode(weightedBox.data)
    try {
      const weights=controlPoints.read(runtime,direct,true)
      assert(weights.editableWeights)
      assert.deepEqual(weights.points,input.points)
      assert.equal(weights.weights.filter(w=>w===2.5).length,2)
      const file=new runtime.File3dm(), table=file.objects(), attrs=new runtime.ObjectAttributes()
      try {
        table.add(direct,attrs)
        const saved=runtime.File3dm.fromByteArray(file.toByteArray()), objects=saved.objects()
        const obj=objects.get(0), reopened=obj.geometry()
        try {
          assert.deepEqual(controlPoints.read(runtime,reopened,true),weights)
          const brep=runtime.nodecPNurbsToNurbs(reopened)
          try { assert(brep.isValid) } finally { brep.delete() }
          const updates=[0,input.count-1].map(index=>({index,point:input.points[index],weight:1}))
          const reset=controlPoints.set(runtime,reopened,{updates})
          const plain=runtime.CommonObject.decode(reset.geometry)
          try {
            assert.deepEqual(controlPoints.read(runtime,plain,true),input)
            const display=runtime.nodecPNurbsDisplayMesh(plain,true,2)
            const original=runtime.nodecPNurbsDisplayMesh(shortSource,true,2)
            try { assert.deepEqual(runtime.nodecMeshPreview(display).positions,runtime.nodecMeshPreview(original).positions) }
            finally { display.delete(); original.delete() }
          } finally { plain.delete() }
        } finally { reopened.delete();obj.delete();releaseClassHandle(objects);saved.delete() }
      } finally { attrs.delete();releaseClassHandle(table);file.delete() }
    } finally { direct.delete() }
    const faces = input.faces.filter(f => {
      const corners = f.corners.map(i => input.points[i])
      return corners.every(([x,y,z]) => x < 0 && y < 0 && z > 0) &&
        (corners.every(p => p[0] === -2) || corners.every(p => p[1] === -2))
    })
    assert.equal(faces.length, 2)
    const [[out]] = run('nodexformc', '8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996',
      [[shortBox], faces.map(f => f.id), [.5], [true]])
    const [[refinedWeighted]] = run('nodexformc','8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996',
      [[weightedBox],faces.map(f=>f.id),[.5],[true]])
    const samplesByPosition = packet => {
      const shape=runtime.CommonObject.decode(packet.data)
      try {
        const mesh=runtime.nodecPNurbsDisplayMesh(shape,true,2), vertices=mesh.vertices()
        try {
          return Array.from({length:vertices.count},(_,i)=>vertices.get(i).map(x=>Math.round(x*1e5)).join(',')).sort()
        } finally { vertices.delete();mesh.delete() }
      } finally { shape.delete() }
    }
    assert.deepEqual(samplesByPosition(refinedWeighted),samplesByPosition(weightedBox))
    // Refine the middle quad on one or both X sides of the closed box.
    const sideCenters = [2,-2].map(x => input.faces.find(face =>
      face.corners.every(i => input.points[i][0] === x &&
        Math.abs(input.points[i][1]) < 1 && Math.abs(input.points[i][2]) < 1)).id)
    for (const [selection,grips,faces,edgeCount] of [
      [sideCenters.slice(0,1),165,161,324], [sideCenters,178,172,348]
    ]) {
      const [[packet]] = run('nodexformc','101cb5b2-014f-5313-85ac-299cc10bddd5',[[weightedBox],selection])
      assert.deepEqual(samplesByPosition(packet),samplesByPosition(weightedBox))
      const shape = runtime.CommonObject.decode(packet.data)
      try {
        const top = controlPoints.read(runtime,shape,true)
        assert.deepEqual([top.count,top.faces.length,top.edges.length],[grips,faces,edgeCount])
        const chartFace = top.faces.find(face => face.id === 50)
        assert.deepEqual(chartFace.corners, selection.length === 1 ? [35,95,143,99] : [35,99,151,103])
        // Preserve the edited rational surface when splitting a remaining parent cell.
        const point=top.points[20].map((v,i)=>v+(i===2?.3:0))
        const changed=controlPoints.set(runtime,shape,{updates:[{index:20,point,weight:1.75}]})
        const edited={...packet,data:changed.geometry}
        const repeatedCases = [13,38,63,88].map(id => [id,faces+3,grips+5])
        if (selection.length===1) repeatedCases.push([113,164,170],[4,170,177],[1,175,183],[3,175,183])
        if (selection.length===1) repeatedCases.push([10,186,194],[12,189,198],[15,201,212],[25,190,199],[133,183,191],[161,187,196])
        else repeatedCases.push([4,189,198],[10,197,207],[12,203,214],[15,212,225],[25,201,212],[108,194,204],[172,198,209])
        repeatedCases.push(selection.length===1 ? [149,190,199] : [124,201,212])
        repeatedCases.push(selection.length===1 ? [50,210,221] : [50,221,234])
        for (const [id,expectedFaces,expectedGrips] of repeatedCases) {
          const [[again]]=run('nodexformc','101cb5b2-014f-5313-85ac-299cc10bddd5',[[edited],[id]])
          assert.deepEqual(samplesByPosition(again),samplesByPosition(edited))
          const result=runtime.CommonObject.decode(again.data)
          try {
            const refined=controlPoints.read(runtime,result,true)
            assert.deepEqual([refined.faces.length,refined.count],[expectedFaces,expectedGrips])
            if (id===13 || id===4 || id===12 || id===108 || id===124) {
              const file=new runtime.File3dm(),objects=file.objects(),attrs=new runtime.ObjectAttributes()
              try {
                objects.add(result,attrs)
                const saved=runtime.File3dm.fromByteArray(file.toByteArray()),table=saved.objects()
                const record=table.get(0),restored=record.geometry()
                try {
                  assert.deepEqual(controlPoints.read(runtime,restored,true),refined)
                  assert.deepEqual(samplesByPosition({...again,data:restored.encode()}),samplesByPosition(edited))
                } finally { restored.delete(); record.delete(); releaseClassHandle(table); saved.delete() }
              } finally { attrs.delete(); releaseClassHandle(objects); file.delete() }
            }
          } finally { result.delete() }
        }
        const [,curves,,ids] = run('nodexformc','2183c4c6-b5b3-45d2-9261-2096c9357f92',[[packet]])
        const wires = runtime.nodecEdgePreview(shape,.01,.1)
        assert.deepEqual(ids.map(Number),Array.from(top.edgeIds))
        for (const [i,value] of curves.entries()) {
          assert.equal(value.__geo,'panda.curve')
          assert.equal(Number(ids[i]),wires.edgeRanges[i*2])
          const curve = runtime.CommonObject.decode(value.data)
          try {
            const start = wires.edgeRanges[2*i+1]*6
            const end = (i+1<ids.length ? wires.edgeRanges[2*i+3]*6 : wires.positions.length)-3
            for (const [offset,point] of [[start,curve.pointAtStart],[end,curve.pointAtEnd]]) {
              assert(Math.hypot(...point.map((v,k)=>v-wires.origin[k]-wires.positions[offset+k]))<1e-5)
            }
          } finally { curve.delete() }
        }
      } finally { shape.delete() }
    }
    // The transition region contains logical edges of different dyadic lengths.
    // Check the original, oriented edge IDs against independent limit wire vertices.
    for (const shape of [out,refinedWeighted]) for (const id of [2,21]) {
      const [[mark]] = run('nodexformc','65f9a063-b4bf-461c-9aa4-d2118b52a010',[[shape],[id],[1]])
      const geometry = runtime.CommonObject.decode(mark.data)
      try {
        const wire=runtime.nodecEdgePreview(geometry,.01,.1), comb=wire.curvatureComb
        const index=wire.edgeRanges.findIndex((value,i)=>i%2===0 && value===id)
        const start=wire.edgeRanges[index+1], count=wire.edgeRanges[index+3]-start
        assert.equal(count,id===2 ? 4 : 2)
        assert.deepEqual(comb.unavailable,[])
        assert.equal(comb.positions.length,198)
        for (let j=0;j<=count;j++) {
          const tooth=j ? (16*j/count)*12-6 : 0
          const vertex=j===count ? 6*(start+count)-3 : 6*(start+j)
          for (let d=0;d<3;d++) assert(Math.abs(comb.positions[tooth+d]+comb.origin[d]-wire.positions[vertex+d]-wire.origin[d])<2e-6)
        }
      } finally { geometry.delete() }
    }
    const net = runtime.CommonObject.decode(out.data)
    try {
      const cage = controlPoints.read(runtime, net, true)
      assert.deepEqual([cage.count,cage.faces.length],[192,183])
      assert.equal(cage.faces.filter(f => f.corners.length === 5).length,14)
      const index = cage.weights.indexOf(Math.min(...cage.weights))
      assert(Math.abs(cage.weights[index] - 63/64) < 1e-9)
      const p = cage.points[index].slice()
      p[2] += .25
      const edit = controlPoints.set(runtime, net, {updates:[{index,point:p}]})
      const restored = runtime.CommonObject.decode(edit.geometry)
      try {
        const after = controlPoints.read(runtime, restored, true)
        assert.deepEqual(after.weights,cage.weights)
        assert.deepEqual(after.points[index],p)
        const smooth = runtime.nodecPNurbsDisplayMesh(restored,true,2), polys = smooth.faces()
        try { assert.equal(polys.count,864) } finally { polys.delete(); smooth.delete() }
        const [[weightedPacket]] = run('nodexformc','354b20e6-7d3e-4d78-a520-0648380cf719',[[out],[index,index],[2.5]])
        const weighted = runtime.CommonObject.decode(weightedPacket.data)
        try {
          const info = controlPoints.read(runtime,weighted,true)
          assert.deepEqual(info.points,cage.points)
          const expectedWeights=cage.weights.slice()
          expectedWeights[index]=2.5
          assert.deepEqual(info.weights,expectedWeights)
          const samples = obj => {
            const display=runtime.nodecPNurbsDisplayMesh(obj,true,3),vertices=display.vertices()
            try { return Array.from({length:vertices.count},(_,i)=>vertices.get(i)) }
            finally { vertices.delete(); display.delete() }
          }
          const original=samples(net), displaced=samples(restored), result=samples(weighted)
          verifyAdaptiveWires(weighted)
          const ratio=2.5/cage.weights[index]
          let affected=0
          for (let i=0;i<original.length;++i) {
            // Translating this grip by .25 measures its basis at the sample.
            const influence=4*(displaced[i][2]-original[i][2])
            const delta=influence*(ratio-1)
            if (influence>1e-4) ++affected
            for (let d=0;d<3;++d) {
              const expected=(original[i][d]+delta*cage.points[index][d])/(1+delta)
              assert(Math.abs(expected-result[i][d])<2e-6)
            }
          }
          assert(affected>0)
          const reset=controlPoints.set(runtime,weighted,{updates:[{index,point:cage.points[index],weight:cage.weights[index]}]})
          const reverted=runtime.CommonObject.decode(reset.geometry)
          try { assert.deepEqual(samples(reverted),original) } finally { reverted.delete() }
          const brep=runtime.nodecPNurbsToNurbs(weighted)
          try { assert(brep.isValid) } finally { brep.delete() }
        } finally { weighted.delete() }
      } finally { restored.delete() }
    } finally { net.delete() }
  } finally { shortSource.delete() }
  const [[packet]] = run('nodexformc', 'b1b26a5c-719b-4337-8780-d7baafa4ad01', [[plane], [2], [4], [4], [4]])
  const source = runtime.CommonObject.decode(packet.data)
  const uniform = runtime.CommonObject.decode(packet.data)
  try {
    const cage = controlPoints.read(runtime, source, true)
    const corner = cage.points.findIndex(p => p.every(x => x === -2))
    assert(corner >= 0)
    const masks = cage.faces.map(f => f.corners.includes(corner) ? 15 : 0)
    const edge = cage.edgeIds[cage.edges.findIndex(e => e.includes(corner))]
    const [[inserted]] = run('nodexformc', '8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996', [[packet], [edge], [.5], [false]])
    const adaptive = runtime.CommonObject.decode(inserted.data)
    function displayPoints (object) {
      const mesh = runtime.nodecPNurbsDisplayMesh(object, true, 2), verts = mesh.vertices()
      try {
        return Array.from({length: verts.count}, (_, i) => verts.get(i).map(x => Math.round(x*1e5)).join(',')).sort()
      } finally { verts.delete(); mesh.delete() }
    }
    try {
      assert.equal(adaptive.faceCount, 105)
      const reference = displayPoints(source)
      assert.deepEqual(displayPoints(adaptive), reference)
      const vertexAt = p => cage.points.findIndex(q => q.every((v,k) => v === p[k]))
      const shared = vertexAt([-2,-2,-1])
      for (const [other, vertices, faces] of [
        [[-1,-2,-1],146,136], [[-2,-1,-1],110,105], [[-2,-2,0],123,116]
      ]) {
        const endpoint = vertexAt(other)
        const edgeIndex = cage.edges.findIndex(pair => pair.includes(shared) && pair.includes(endpoint))
        assert(edgeIndex >= 0)
        const [[result]] = run('nodexformc', '8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996',
          [[packet], [cage.edgeIds[edgeIndex]], [.5], [false]])
        const net = runtime.CommonObject.decode(result.data)
        try {
          assert.deepEqual([net.vertexCount,net.faceCount],[vertices,faces])
          assert.deepEqual(displayPoints(net), reference)
        } finally { net.delete() }
      }
      // The three boundary edges cross the same two quads as the face pick.
      const stripFaces = cage.faces.filter(f => f.corners.every(i => {
        const [x,y,z] = cage.points[i]
        return y === 2 && x >= -1 && x <= 1 && z >= 0 && z <= 1
      })).map(f => f.id)
      const verticalBand = cage.edges.map((pair,i) => ({
        points: pair.map(j => cage.points[j]), id: cage.edgeIds[i]
      })).filter(e => e.points.some(p => p[2] === 0) && e.points.some(p => p[2] === 1))
      const stripEdges = verticalBand.filter(e => e.points.every(([x,y]) => y === 2 && Math.abs(x) <= 1)).map(e => e.id)
      assert.equal(stripFaces.length, 2)
      assert.equal(stripEdges.length, 3)
      assert.equal(verticalBand.length, 16)
      let faceLayout
      for (const [ids,faces,closed] of [
        [stripFaces,true,false], [stripEdges,false,false], [stripEdges.slice().reverse(),false,false],
        [verticalBand.map(e => e.id),false,true]
      ]) {
        const [[result]] = run('nodexformc', '8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996',
          [[packet], ids, [.5], [faces]])
        const net = runtime.CommonObject.decode(result.data)
        try {
          assert.deepEqual([net.vertexCount,net.faceCount], closed ? [170,156] : [159,148])
          assert.deepEqual(displayPoints(net), reference)
          const layout = controlPoints.read(runtime, net, true)
          if (faces) faceLayout = layout
          else if (!closed) assert.deepEqual(layout, faceLayout)
        } finally { net.delete() }
      }
      const top = controlPoints.read(runtime, adaptive, true)
      const index = top.points.length - 1, p = top.points[index]
      const edit = controlPoints.set(runtime, adaptive, {updates: [{index, point: [p[0], p[1], p[2]+.3]}]})
      const moved = runtime.CommonObject.decode(edit.geometry)
      const file = new runtime.File3dm(), table = file.objects(), attrs = new runtime.ObjectAttributes()
      try {
        const after = displayPoints(moved)
        assert.equal(after.length, reference.length)
        assert.notDeepEqual(after, reference)
        table.add(moved, attrs)
        const saved = runtime.File3dm.fromByteArray(file.toByteArray()), objects = saved.objects()
        const item = objects.get(0), reopened = item.geometry()
        try {
          assert.deepEqual(controlPoints.read(runtime, reopened, true), controlPoints.read(runtime, moved, true))
          assert.deepEqual(displayPoints(reopened), after)
          assert.deepEqual(verifyAdaptiveWires(reopened), verifyAdaptiveWires(moved))
        } finally { reopened.delete(); item.delete(); releaseClassHandle(objects); saved.delete() }
      } finally { attrs.delete(); releaseClassHandle(table); file.delete(); moved.delete() }
    } finally { adaptive.delete() }
    uniform.subdivide(1)
    const expected = controlPoints.read(runtime, uniform, true).points
    const key = coords => Array.from(coords, v => Math.round(v * 1e8)).join(',')
    const ordered = expected.map(key).sort()
    for (const [layout, count] of [[masks, 110], [masks.map(() => 0), cage.points.length], [masks.map(() => 15), expected.length]]) {
      const fit = runtime.nodecPNurbsFitDyadicLayout(source, layout)
      assert(fit)
      assert.equal(fit.grips.length, count)
      assert.equal(fit.homogeneous.length, count * 4)
      const active = new Set(fit.grips), edges = new Map()
      let faces = 0
      for (let offset = 0; offset < fit.polygons.length; faces++) {
        const size = fit.polygons[offset++]
        const ring = fit.polygons.subarray(offset, offset + size)
        offset += size
        assert(size >= 3 && ring.length === size && new Set(ring).size === size)
        assert(ring.every(id => active.has(id)))
        for (let i = 0; i < size; i++) {
          const a = ring[i], b = ring[(i+1)%size]
          const edge = [Math.min(a,b), Math.max(a,b)].join(',')
          edges.set(edge, [...(edges.get(edge) || []), a < b])
        }
      }
      assert([...edges.values()].every(uses => uses.length === 2 && uses[0] !== uses[1]))
      assert.equal(active.size - edges.size + faces, 2)
      if (layout === masks) {
        assert.equal(faces, 105)
        assert(fit.grips.some((_, i) => Math.abs(fit.homogeneous[4*i+3] - 35/36) < 1e-8))
      }
      const reconstructed = Array.from({length: fit.sites.length / 2}, () => [0, 0, 0, 0])
      for (let i = 0; i < fit.terms.length; i += 3) {
        const grip = fit.terms[i], site = fit.terms[i+1], weight = fit.terms[i+2]
        for (let k = 0; k < 4; k++) reconstructed[site][k] += weight * fit.homogeneous[4*grip+k]
      }
      assert(reconstructed.every(p => Math.abs(p[3]-1) < 1e-8))
      assert.deepEqual(reconstructed.map(p => key(p.slice(0, 3))).sort(), ordered)
    }
    for (const invalid of [[], [1, ...masks.slice(1)], [2.5, ...masks.slice(1)], ['15', ...masks.slice(1)]]) {
      assert.equal(runtime.nodecPNurbsFitDyadicLayout(source, invalid), null)
    }
  } finally { uniform.delete(); source.delete() }
}

function testPNurbsExactInsertions (runtime, run, plane) {
  const packet = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[10],[3],[3]])[0][0]
  const source = runtime.CommonObject.decode(packet.data)
  const id = 'e0cfb650-4f80-52f5-aa6c-b3678a23dde2'
  const cage = controlPoints.read(runtime,source,true)
  const changes = cage.points.map(([x,y],index) => ({ index,point:[x,y,.7*Math.sin(.7*x)*Math.cos(.4*y)] }))
  const edited = controlPoints.set(runtime,source,{ updates:changes })
  const curved = runtime.CommonObject.decode(edited.geometry)
  const selected = cage.edgeIds[cage.edges.findIndex(([a,b]) => a===6 && b===5 || a===5 && b===6)]
  function sample (net) {
    const brep = runtime.nodecPNurbsToNurbs(net), faces = brep.faces(), face = faces.get(0)
    try {
      assert.equal(faces.count,1)
      const [u0,u1] = face.domain(0), [v0,v1] = face.domain(1)
      return Array.from({length:289},(_,i) => face.pointAt(u0+(u1-u0)*(i%17)/16,v0+(v1-v0)*Math.floor(i/17)/16))
    } finally { face.delete(); faces.delete(); brep.delete() }
  }
  try {
    const expected = sample(curved)
    const edgeBetween = (a,b) => cage.edgeIds[cage.edges.findIndex(e => e.includes(a) && e.includes(b))]
    const edgeNode='8fd1b153-d0bf-5a15-9e80-9a6e8cdf1996'
    const simpleEdge='122905f5-b1d9-58dc-958f-7afe1d2e03a9', generalEdge='6de1fddb-8fb1-5108-ad77-42e844f2e594'
    // Two successive edits on the same strip create a sparse Skin. Every
    // original edge, including the half edges at T tips, remains selectable.
    const sparse=curved.withInsertedEdgeExact([selected],false,.5)
    try {
      const before=controlPoints.read(runtime,sparse,true)
      assert.deepEqual([before.points.length,before.edges.length,before.faces.length],[18,27,10])
      for (const [i,edge] of before.edgeIds.entries()) {
        const patch=sparse.withInsertedEdge([edge],false,.5,false)
        try {
          assert(patch?.isValid,'Simple insertion on sparse edge '+edge)
          const after=controlPoints.read(runtime,patch,true)
          assert.deepEqual([after.points.length,after.edges.length,after.faces.length],[20,30,11])
          const grips=controlPoints.read(runtime,patch)
          assert.equal(grips.points.length,40,'A Simple edge adds two independent grips')
          const old=before.points.concat(before.edges[i].map(index=>before.points[index]))
          const remaining=after.points.slice()
          for (const p of old) {
            const at=remaining.findIndex(q=>Math.hypot(...p.map((x,j)=>x-q[j]))<1e-9)
            assert(at>=0,'Lost a grip at sparse edge '+edge)
            remaining.splice(at,1)
          }
          if (i===0) {
            const file=new runtime.File3dm(),objects=file.objects(),attrs=new runtime.ObjectAttributes()
            try {
              objects.add(patch,attrs)
              const saved=runtime.File3dm.fromByteArray(file.toByteArray()),table=saved.objects()
              const item=table.get(0),restored=item.geometry()
              try {
                assert.deepEqual(controlPoints.read(runtime,restored,true),after)
                assert.deepEqual(restored.pointAt(.25,1.75),patch.pointAt(.25,1.75))
                // Rebuilding from an archive must preserve ownership of the
                // extra tangent basis terms when a grip and its weight change.
                const index=grips.points.length-1
                const positions=grips.points[index].slice()
                positions[2]+=2
                const move={indices:[index],positions,weights:[1.75]}
                const a=runtime.CommonObject.decode(controlPoints.set(runtime,patch,move).geometry)
                const b=runtime.CommonObject.decode(controlPoints.set(runtime,restored,move).geometry)
                try {
                  let displacement=0
                  for (let iv=0;iv<9;iv++) for (let iu=0;iu<9;iu++) {
                    const u=(iu+.5)/3,v=(iv+.5)/3,updated=a.pointAt(u,v)
                    assert.deepEqual(updated,b.pointAt(u,v))
                    const initial=patch.pointAt(u,v)
                    displacement=Math.max(displacement,Math.hypot(...updated.map((x,d)=>x-initial[d])))
                  }
                  assert(displacement>.01)
                } finally { a.delete(); b.delete() }
              } finally { restored.delete();item.delete();releaseClassHandle(table);saved.delete() }
            } finally { attrs.delete();releaseClassHandle(objects);file.delete() }
          }
        } finally { patch?.delete() }
      }
    } finally { sparse.delete() }
    for (const [ids,faces,parents] of [
      [[selected,edgeBetween(6,7)],false,[5,6,7]], [[edgeBetween(1,2),selected],false,[2,6]],
      [[1,2],true,[0,1,2]], [[2,5],true,[1,5,9]]
    ]) {
      const input={...packet,data:edited.geometry}
      const original=controlPoints.read(runtime,curved,true)
      for (const [node,t] of [[simpleEdge,.25],[generalEdge,.75]]) {
        const inputs=[[input],ids,[t],[faces]]
        if (node===generalEdge) inputs.push([false])
        const [result]=run('nodexformc',node,inputs)[0]
        const inserted=runtime.CommonObject.decode(result.data)
        try {
          const after=controlPoints.read(runtime,inserted,true), count=parents.length
          assert(inserted.isValid)
          assert.deepEqual([after.points.length,after.edges.length,after.faces.length],[16+count,23+2*count,8+count])
          const near=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]))<1e-10
          for (const [i,p] of original.points.entries()) {
            assert.equal(after.points.filter(q=>near(q,p)).length,parents.includes(i)?2:1)
          }
          const grips=controlPoints.read(runtime,inserted)
          const index=grips.points.findLastIndex(p=>near(p,original.points[parents[0]]))
          const moved=grips.points[index].slice()
          moved[2]+=1
          const edit=controlPoints.set(runtime,inserted,{updates:[{index,point:moved}]})
          const reopened=runtime.CommonObject.decode(edit.geometry)
          try {
            const next=controlPoints.read(runtime,reopened)
            assert.deepEqual(next.points[index],moved)
            next.points.forEach((p,i)=>{ if(i!==index) assert.deepEqual(p,grips.points[i]) })
            assert.deepEqual(controlPoints.read(runtime,reopened,true).faces,after.faces)
            if (faces && node===simpleEdge) {
              const file=new runtime.File3dm(), objects=file.objects(), attrs=new runtime.ObjectAttributes()
              try {
                objects.add(reopened,attrs)
                const saved=runtime.File3dm.fromByteArray(file.toByteArray()), table=saved.objects()
                const item=table.get(0), restored=item.geometry()
                try {
                  assert.deepEqual(controlPoints.read(runtime,restored).points,next.points)
                  const again=runtime.nodecPNurbsInsertSurfaceEdge(restored,[0],false,.5,false)
                  try {
                    assert(again?.isValid)
                    assert.equal(controlPoints.read(runtime,again,true).faces.length,after.faces.length+1)
                  } finally { again?.delete() }
                } finally { restored.delete(); item.delete(); releaseClassHandle(table); saved.delete() }
              } finally { attrs.delete(); releaseClassHandle(objects); file.delete() }
            }
          } finally { reopened.delete() }
        } finally { inserted.delete() }
      }
    }
    const tree=values=>({path0:['{0}',values]})
    for (const [ids,position,exact] of [[[selected],0,true],[[99999],0.5,true],[[1],0.5,false],[[1,2,3],0.5,false],[[1,1],0.5,false]]) {
      const invalid = global.PandaUIPackageExecution.execute(runtime,{
        version:1,runtime:'nodec',operation:'native.solve',nodeId:'555176d7-8baf-564f-a34b-b31268d9a5ef',
        inputs:[tree([packet]),tree(ids),tree([position]),tree([exact]),null]
      })
      assert(invalid.runtimeMessages.errors.length)
      assert(Object.values(invalid.outputs[0]).every(branch => branch[1].every(item => item == null)))
    }
    const defaultResponse=global.PandaUIPackageExecution.execute(runtime,{version:1,runtime:'nodec',operation:'native.solve',nodeId:generalEdge,
      inputs:[tree([{...packet,data:edited.geometry}]),tree([selected]),null,null,null]})
    assert.deepEqual(defaultResponse.runtimeMessages.errors,[])
    const [defaultResult]=Object.values(defaultResponse.outputs[0]).flatMap(branch=>branch[1])
    const defaultNet=runtime.CommonObject.decode(defaultResult.data)
    try { sample(defaultNet).forEach((p,i)=>assert(Math.hypot(...p.map((x,j)=>x-expected[i][j]))<1e-9)) }
    finally { defaultNet.delete() }
    for (const [ids,faces,n] of [
      [[selected],false,1], [[selected,edgeBetween(6,7)],false,2],
      [[edgeBetween(1,2),selected],false,1], [[1,2],true,2], [[2,5,8],true,3]
    ]) {
      const [result]=run('nodexformc',edgeNode,[[{...packet,data:edited.geometry}],ids,[.25],[faces]])[0]
      const inserted=runtime.CommonObject.decode(result.data)
      try {
        assert(inserted.isValid)
        assert.deepEqual([inserted.vertexCount,inserted.edgeCount,inserted.faceCount],[17+n,25+2*n,9+n])
        sample(inserted).forEach((p,i)=>assert(Math.hypot(...p.map((x,j)=>x-expected[i][j]))<1e-9))
      } finally { inserted.delete() }
    }
    const strip=source.withInsertedEdgeExact([selected,edgeBetween(6,7)],false,.25)
    try {
      const after=controlPoints.read(runtime,strip,true)
      const at=x=>after.points.findIndex(p=>Math.hypot(p[0]-x,p[1]+5/18,p[2])<1e-10)
      const left=at(-5/3), common=at(5/3), right=at(5)
      assert(after.edges.some(e=>e.includes(left) && e.includes(common)))
      assert(after.edges.some(e=>e.includes(common) && e.includes(right)))
      const file=new runtime.File3dm(), objects=file.objects(), attrs=new runtime.ObjectAttributes()
      try {
        objects.add(strip,attrs)
        const saved=runtime.File3dm.fromByteArray(file.toByteArray()), table=saved.objects()
        const item=table.get(0), restored=item.geometry()
        try { assert.deepEqual(controlPoints.read(runtime,restored,true),after) }
        finally { restored.delete(); item.delete(); releaseClassHandle(table); saved.delete() }
      } finally { attrs.delete(); releaseClassHandle(objects); file.delete() }
    } finally { strip?.delete() }
    for (const [ids,faces,t] of [[[1],true,.5],[[1,3],true,.5],[[999],false,.5],[[selected],false,0]]) {
      assert.equal(source.withInsertedEdgeExact(ids,faces,t),null)
    }
    const flat = source.withInsertedPointExact([selected],.25)
    try {
      const points = controlPoints.read(runtime,flat,true).points
      // The reference 10-unit plane repositions the two ends as well as adding a new grip.
      for (const [i,x] of [[5,-35/18],[6,2.5],[16,5/18]]) {
        assert(Math.hypot(points[i][0]-x,points[i][1]+5/3,points[i][2])<1e-10)
      }
    } finally { flat?.delete() }
    for (const [ids,t] of [[[selected],.25],[[selected,selected],.5],[[selected,1],.75]]) {
      const [result] = run('nodexformc',id,[[{...packet,data:edited.geometry}],ids,[t]])[0]
      const shape = runtime.CommonObject.decode(result.data)
      const [combined] = run('nodexformc','555176d7-8baf-564f-a34b-b31268d9a5ef',[[{...packet,data:edited.geometry}],ids,[t],[true],[]])[0]
      const general = runtime.CommonObject.decode(combined.data)
      try {
        assert.deepEqual(controlPoints.read(runtime,general,true),controlPoints.read(runtime,shape,true))
        sample(general).forEach((p,i) => assert(Math.hypot(...p.map((x,j) => x-expected[i][j]))<1e-9))
        const count = new Set(ids).size
        assert(shape.isValid)
        assert.deepEqual([shape.vertexCount,shape.edgeCount,shape.faceCount],[16+count,24+count,9])
        sample(shape).forEach((p,i) => assert(Math.hypot(...p.map((x,j) => x-expected[i][j]))<1e-9))
        if (t===.25) {
          const file = new runtime.File3dm(), objects=file.objects(), attrs=new runtime.ObjectAttributes()
          try {
            objects.add(shape,attrs)
            const reopened=runtime.File3dm.fromByteArray(file.toByteArray()), table=reopened.objects()
            const object=table.get(0), saved=object.geometry()
            try { sample(saved).forEach((p,i) => assert(Math.hypot(...p.map((x,j) => x-expected[i][j]))<1e-9)) }
            finally { saved.delete(); object.delete(); releaseClassHandle(table); reopened.delete() }
          } finally { attrs.delete(); releaseClassHandle(objects); file.delete() }
        }
        const again = shape.withInsertedPointExact([selected],.5)
        try {
          assert(again?.isValid)
          sample(again).forEach((p,i) => assert(Math.hypot(...p.map((x,j) => x-expected[i][j]))<1e-9))
        } finally { again?.delete() }
      } finally { general.delete(); shape.delete() }
    }
    for (const [ids,t] of [[[selected],0],[[selected],1],[[selected,25],.5],[[],.5]]) assert.equal(curved.withInsertedPointExact(ids,t),null)
    assert.equal(curved.vertexCount,16)
  } finally { curved.delete(); source.delete() }
}

function testPNurbsKnife (runtime, run, plane) {
  const packet = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[10],[3],[3]])[0][0]
  for (const [a,b,counts] of [
    [[-6,0],[6,0],[20,31,12]],
    [[-6,-4],[6,4],[22,35,14]],
    [[-3,0],[0,0],[17,25,9]],
    [[-0.5,0],[0.5,0],[16,24,9]],
    [[-5,-5],[5,5],[16,24,9]]
  ]) {
    const line = { __geo:'panda.line',data:[...a,0,...b,0] }
    const [result] = run('nodexformc','a574d42f-b2c6-5190-888b-db6ced4e5ee2',[[packet],[line],[],[0.001]])[0]
    const cage = runtime.CommonObject.decode(result.data)
    try {
      assert(cage.isValid)
      assert.deepEqual([cage.vertexCount,cage.edgeCount,cage.faceCount],counts)
    } finally { cage.delete() }
  }
}

function testPNurbsInsertPointSimple (runtime, run, plane) {
  const packet = run('nodexformc','f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[6],[3],[3]])[0][0]
  const source = runtime.CommonObject.decode(packet.data), view = runtime.Transform.identity()
  try {
    const cage = controlPoints.read(runtime,source,true)
    const vertex = (x,y) => cage.vertexIds[cage.points.findIndex(p => Math.hypot(p[0]-x,p[1]-y)<1e-10)]
    const first = vertex(-3,-3), last = vertex(1,-1)
    for (const [end,counts] of [[last,[17,27,11]],[vertex(3,3),[16,27,12]],[vertex(3,-3),[16,24,9]]]) {
      const result = run('nodexformc','88c2d562-eed8-58f4-9d64-c5f4b3ca1fd2',[[packet],[first],[end],[]])[0]
      assert.equal(result.length,1)
      const edited = runtime.CommonObject.decode(result[0].data)
      const [combined] = run('nodexformc','555176d7-8baf-564f-a34b-b31268d9a5ef',[[packet],[first,end],[0],[false],[]])[0]
      const general = runtime.CommonObject.decode(combined.data)
      try {
        assert.deepEqual(controlPoints.read(runtime,general,true),controlPoints.read(runtime,edited,true))
        assert(edited.isValid)
        assert.deepEqual([edited.vertexCount,edited.edgeCount,edited.faceCount],counts)
        if (end === last) {
          const after = controlPoints.read(runtime,edited,true)
          const middle = after.points.findIndex(p => Math.hypot(p[0]+1,p[1]+2,p[2])<1e-10)
          for (const id of [first,last]) assert(after.edges.some(edge => edge.includes(middle) && edge.includes(after.vertexIds.indexOf(id))))
          const file = new runtime.File3dm(), objects = file.objects(), attrs = new runtime.ObjectAttributes()
          try {
            objects.add(edited,attrs)
            const saved = runtime.File3dm.fromByteArray(file.toByteArray()), table = saved.objects()
            const object = table.get(0), reopened = object.geometry()
            try { assert.deepEqual(controlPoints.read(runtime,reopened,true).faces,after.faces) }
            finally { reopened.delete(); object.delete(); releaseClassHandle(table); saved.delete() }
          } finally { attrs.delete(); releaseClassHandle(objects); file.delete() }
        }
      } finally { general.delete(); edited.delete() }
    }
    // A projective change of coordinates on a flat cage preserves the world-space intersection.
    view.m30 = 0.1
    const projected = source.withInsertedPointSimple(last,first,view)
    try {
      assert(projected?.isValid)
      assert(controlPoints.read(runtime,projected,true).points.some(p => Math.hypot(p[0]+1,p[1]+2,p[2]) < 1e-10))
    } finally { projected?.delete() }
    assert.equal(source.withInsertedPointSimple(first,first,view),null)
    assert.equal(source.withInsertedPointSimple(first,9999,view),null)
    assert.deepEqual(controlPoints.read(runtime,source,true),cage)
  } finally { view.delete(); source.delete() }
}

function testPNurbsDeleteEdges (runtime, run, plane) {
  const id = 'd2201c20-a93a-4f4c-91d1-0175ffd22de2'
  const planeNode = 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042'
  const packet = run('nodexformc', planeNode, [[plane],[10],[4],[4]])[0][0]
  const net = runtime.CommonObject.decode(packet.data)
  try {
    const cage = controlPoints.read(runtime, net, true)
    const xs = [...new Set(cage.points.map(point => point[0]))].sort((a,b) => a-b)
    const column = x => cage.edgeIds.filter((_,i) => cage.edges[i].every(v => cage.points[v][0] === x))
    const row = column(xs[2]), boundary = column(xs[0])
    assert.equal(row.length,4)
    for (const [selection,faceCount,edgeCount,quad] of [
      [[row[1],row[1]],15,39,false], [row,12,31,true], [[boundary[0]],15,38,true]
    ]) {
      const result = run('nodexformc',id,[[packet],selection])[0]
      assert.equal(result.length,1)
      const edited = runtime.CommonObject.decode(result[0].data)
      try {
        assert(edited.isValid)
        assert.deepEqual([edited.faceCount,edited.edgeCount],[faceCount,edgeCount])
        const after = controlPoints.read(runtime,edited,true)
        assert(after.faces.every(f => cage.faces.some(original => original.id === f.id)))
        assert(after.edgeIds.every(edge => !selection.includes(edge)))
        assert(after.points.every(p => cage.points.some(q => q.every((v,i) => v === p[i]))))
        if (quad) assert(after.faces.every(f => f.corners.length === 4))
        else assert.equal(after.faces.filter(f => f.corners.length === 6).length,1)
      } finally { edited.delete() }
    }
    assert.deepEqual(run('nodexformc',id,[[packet],cage.edgeIds])[0],[])
    assert.equal(net.deleteEdgeArchives([row[0],999]),null)
    assert.deepEqual(controlPoints.read(runtime,net,true),cage)
  } finally { net.delete() }
}

function testPNurbsDeleteFaces (runtime, run) {
  const cube = require('./helpers/subd-fixture.cjs')(runtime)
  const id = '3276171f-cb58-4f7d-8e0d-e35d66cb3595'
  try {
    const source = { __geo: 'panda.pnurbs', data: cube.encode() }
    const cage = controlPoints.read(runtime, cube, true)
    const faceIds = cage.faces.map(face => face.id)
    for (const selection of [[faceIds[0]], faceIds.slice(0, 2), [faceIds[0], faceIds[0]], faceIds]) {
      const archives = cube.deleteFaceArchives(selection)
      const nodes = run('nodexformc', id, [[source], selection])[0]
      const expected = cage.faces.filter(face => !selection.includes(face.id))
      assert.equal(nodes.length, expected.length ? 1 : 0)
      assert.equal(archives.length, nodes.length)
      for (const data of [...archives, ...nodes.map(packet => packet.data)]) {
        const shape = runtime.CommonObject.decode(data)
        try {
          assert(shape instanceof runtime.PNurbs && shape.isValid)
          const actual = controlPoints.read(runtime, shape, true)
          assert.deepEqual(actual.faces.map(face => face.id), expected.map(face => face.id))
          assert.deepEqual(actual.faces.map(face => face.corners.map(i => actual.points[i])),
            expected.map(face => face.corners.map(i => cage.points[i])))
          assert.equal(shape.deleteFaceArchives([selection[0]]), null)
        } finally { shape.delete() }
      }
    }
    for (const bad of [[], [0], [faceIds[0], 999], [1.5]]) assert.equal(cube.deleteFaceArchives(bad), null)
    assert.deepEqual(controlPoints.read(runtime, cube, true), cage)
  } finally { cube.delete() }
}

function testPNurbsSubdivideSimple (runtime, run, plane, manifests, tree) {
  const packet = run('nodexformc', 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[plane], [10], [3], [3]])[0][0]
  const original = runtime.CommonObject.decode(packet.data)
  const points = controlPoints.read(runtime, original).points.map(([x, y]) => [x, y, 0.7 * Math.sin(x * 0.7) * Math.cos(y * 0.4)])
  const updates = points.map((point, index) => ({ point, index }))
  const curved = { ...packet, data: controlPoints.set(runtime, original, { updates }).geometry }
  original.delete()
  const duplicateNode = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.name === 'PNurbs Duplicate Faces')
  for (const invalid of [[0],[-1],[1,10]]) {
    const result = global.PandaUIPackageExecution.execute(runtime, {...duplicateNode.execution, inputs:[tree([curved]),tree(invalid)]})
    assert(result.runtimeMessages.errors.length)
    assert(Object.values(result.outputs[0]).every(branch => branch[1].every(item => item == null)))
  }
  const duplicate = ids => run('nodexformc', 'd07971b1-1f56-514a-a449-e97fdbc8e7d6', [[curved], ids])[0]
  for (const [ids, expected] of [
    [[1], [[4,4,1]]], [[1,2], [[6,7,2]]], [[1,5], [[7,8,2]]], [[9,1,9], [[4,4,1],[4,4,1]]],
    [[1,2,3,4,5,6,7,8,9], [[16,24,9]]]
  ]) {
    const pieces = duplicate(ids)
    assert.equal(pieces.length, expected.length)
    for (const [index, piece] of pieces.entries()) {
      const copy = runtime.CommonObject.decode(piece.data)
      try {
        assert(copy instanceof runtime.PNurbs && copy.isValid)
        assert.deepEqual([copy.vertexCount, copy.edgeCount, copy.faceCount], expected[index])
        const cage = controlPoints.read(runtime,copy)
        for (const p of cage.points) assert(points.some(q => q.every((x,k) => x === p[k])))
        const updated = controlPoints.set(runtime, copy, {updates:[{index:0,point:[8,9,10]}]})
        assert.deepEqual(updated.controlPoints.points[0],[8,9,10])
        assert.deepEqual(controlPoints.read(runtime,copy).points,cage.points)
      } finally { copy.delete() }
    }
  }
  const refinedPacket = run('nodexformc', '9caeb26c-e738-5b00-8c41-b2a7c7c0c5c6', [[curved], [5, 5]])[0][0]
  const refined = runtime.CommonObject.decode(refinedPacket.data)
  const switchedPacket = run('nodexformc', 'be2247a9-3dfc-54a5-a3d1-88a7587efdbd', [[curved], [5,5], [false]])[0][0]
  const switched = runtime.CommonObject.decode(switchedPacket.data)
  try {
    assert.deepEqual(controlPoints.read(runtime, switched), controlPoints.read(runtime, refined))
  } finally { switched.delete() }
  try {
    assert.deepEqual([refined.vertexCount, refined.edgeCount, refined.faceCount], [21, 32, 12])
    const after = controlPoints.read(runtime, refined).points
    assert.deepEqual(after.slice(0, 16), points)
    const corners = [5, 6, 10, 9].map(i => points[i])
    const average = vertices => [0, 1, 2].map(axis => vertices.reduce((sum, p) => sum + p[axis], 0) / vertices.length)
    const expected = corners.map((p, i) => average([p, corners[(i + 1) % 4]])).concat([average(corners)])
    for (const vertex of expected) {
      assert(after.slice(16).some(p => p.every((v, i) => Math.abs(v - vertex[i]) < 1e-12)))
    }
    // Compare directed face cycles independently of the archive's component numbering.
    const reference = points.concat(expected)
    const indices = after.map(p => reference.findIndex(q => q.every((v, i) => Math.abs(v - p[i]) < 1e-12)))
    // Reference memberships for each seed, indexed by its endpoint pair
    // so native edge allocation order cannot affect the comparison.
    const endpoints = [[0,1],[1,2],[2,3],[4,5],[5,16],[6,7],[8,9],[9,18],[10,11],[12,13],[13,14],[14,15],
      [0,4],[4,8],[8,12],[1,5],[5,19],[9,13],[2,6],[6,17],[10,14],[3,7],[7,11],[11,15],
      [16,6],[17,10],[18,10],[19,9],[16,20],[20,18],[19,20],[17,20]]
    const key = (a,b) => [Math.min(a,b),Math.max(a,b)].join(',')
    const cage = controlPoints.read(runtime, refined)
    const nativeIds = new Map(cage.edges.map(([a,b],i) => [key(indices[a],indices[b]),cage.edgeIds[i]]))
    const loops = [[0,1,2],[3,4,5,24],[6,7,8,26],[9,10,11],[12,13,14],[15,16,17,27],[18,19,20,25],[21,22,23],[28,29],[30,31]]
    const rings = [[0,3,6,9],[1],[2,5,8,11],[4,7,30],[10],[12,15,18,21],[13],[14,17,20,23],[16,19,28],[22],[24,26,31],[25,27,29]]
    for (const groups of [loops,rings]) for (const group of groups) {
      const ids = group.map(i => nativeIds.get(key(...endpoints[i]))).sort((a,b) => a-b)
      for (const seed of ids) assert.deepEqual(refined.expandEdges([seed], groups===rings), ids)
    }
    const cycle = ids => {
      const start = ids.indexOf(Math.min(...ids))
      return ids.slice(start).concat(ids.slice(0, start)).join(',')
    }
    const referenceFaces = [[0,1,5,4],[1,2,6,16,5],[2,3,7,6],[4,5,19,9,8],[5,16,20,19],
      [6,7,11,10,17],[8,9,13,12],[9,18,10,14,13],[10,11,15,14],[16,6,17,20],[19,20,18,9],[20,17,10,18]]
    const faces = refined.faces(), cycles = []
    try {
      for (let id = 1; id <= faces.count; id++) {
        const face = faces.get(id)
        const vertices = face.vertices(), ids = []
        try {
          for (let i = 0; i < vertices.count; i++) {
            const v = vertices.get(i)
            try { ids.push(indices[v.id - 1]) } finally { v.delete() }
          }
          cycles.push(cycle(ids))
        } finally { vertices.delete(); face.delete() }
      }
    } finally { faces.delete() }
    assert.deepEqual(cycles.sort(), referenceFaces.map(cycle).sort())
    assert.equal(refined.withFacesSubdividedSimple([999]), null)
    const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
    let loaded
    try {
      table.add(refined, attr)
      loaded = runtime.File3dm.fromByteArray(file.toByteArray())
    } finally { attr.delete(); releaseClassHandle(table); file.delete() }
    const objects = loaded.objects(), object = objects.get(0), saved = object.geometry()
    try {
      const neighbor = saved.withFacesSubdividedSimple([2])
      assert(neighbor, 'coarse neighbor with a previously split side must remain editable after 3DM round trip')
      try { assert.deepEqual([neighbor.vertexCount, neighbor.edgeCount, neighbor.faceCount], [25, 39, 15]) }
      finally { neighbor.delete() }
      assert.equal(saved.faceCount, 12)
    } finally { saved.delete(); object.delete(); releaseClassHandle(objects); loaded.delete() }
  } finally { refined.delete() }
}

function testPNurbsControlEdges (runtime, run, plane) {
  const solve = (id, inputs) => run('nodexformc', id, inputs)[0][0]
  const planePatch = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[plane],[3],[3],[3],[true]])
  const local = solve('101cb5b2-014f-5313-85ac-299cc10bddd5', [[planePatch],[5]])
  const primitive = (suffix, values) => solve('b1b26a5c-719b-4337-8780-d7baafa4ad'+suffix, [[plane], ...values.map(v => [v])])
  const cone = primitive('03',[2,6,8,6])
  const sphere = primitive('04',[2,8,6])
  const torus = primitive('05',[6,2,6,8])
  const quadball = primitive('06',[2,3])
  const extract = packet => run('nodexformc', '2a3e414c-1ee0-49e1-b204-295b2ed8230a', [[packet]])
  for (const [packet, count, skipped] of [[planePatch,24,0],[local,32,0],[cone,96,8],[sphere,88,16],[torus,96,0],[quadball,108,0]]) {
    const [edges, collapsed] = extract(packet)
    assert.deepEqual(collapsed, [skipped])
    assert.equal(edges.length, count)
    const unique = new Set()
    for (const packet of edges) {
      const line = runtime.CommonObject.decode(packet.data)
      try {
        assert(line instanceof runtime.LineCurve && line.isValid)
        const endpoints = line.domain.map(t => line.pointAt(t).map(v => Math.round(v*1e9)).join(',')).sort()
        assert.notEqual(endpoints[0], endpoints[1])
        unique.add(endpoints.join('|'))
      } finally { line.delete() }
    }
    assert.equal(unique.size, count)
  }
}

function testPNurbsSlide (runtime, run, plane, manifests, tree) {
  const packet = run('nodexformc', 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[plane],[3],[3],[3],[true]])[0][0]
  const source = runtime.CommonObject.decode(packet.data)
  const id = '5499b531-c954-4d1d-9ab2-c8e4e54c8832'
  try {
    const original = controlPoints.read(runtime,source)
    const edits = original.points.map(([x,y],index) => ({index,point:[2*x,y,0.12*x*x+0.18*x*y-0.05*y*y],weight:index === 0 ? 2.5 : 1}))
    const {geometry,controlPoints:before} = controlPoints.set(runtime,source,{updates:edits})
    const deformed = { ...packet, data:geometry }
    for (const [amount,percentage,roundness] of [[0.25,true,0],[-0.5,false,0.5],[1.5,true,1],[0,false,1]]) {
      const [[edited]] = run('nodexformc',id,[[deformed],[0,0],[amount],[percentage],[roundness]])
      const surface = runtime.CommonObject.decode(edited.data)
      try {
        const after = controlPoints.read(runtime,surface)
        assert.deepEqual(after.weights,before.weights)
        before.points.forEach((p,i) => {
          const u = Math.floor(i/before.countV), v = i%before.countV
          const delta = [0,0,0]
          if (u<3 && v<2) {
            const owner = (u===2 ? 2 : 0)*before.countV
            const rail = before.points[owner].map((x,j) => x-before.points[owner+2][j])
            const t = percentage ? amount : amount/Math.hypot(...rail)
            rail.forEach((x,j) => { delta[j] = x*t })
          }
          assert(Math.hypot(...p.map((x,j) => x+delta[j]-after.points[i][j])) < 1e-11)
        })
      } finally { surface.delete() }
    }
    const entry = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === id)
    for (const [edge,r] of [[-1,0],[24,0],[0,1.1]]) {
      const result = global.PandaUIPackageExecution.execute(runtime,{...entry.execution,inputs:[tree([packet]),tree([edge]),null,null,tree([r])]})
      assert(result.runtimeMessages.errors.length)
    }
    const [[local]] = run('nodexformc','101cb5b2-014f-5313-85ac-299cc10bddd5',[[packet],[5]])
    const cage = runtime.CommonObject.decode(local.data)
    try {
      const net = controlPoints.read(runtime,cage,true)
      const grips = controlPoints.read(runtime,cage)
      const junction = grips.points[36], adjacent = grips.points[14]
      const matches = (a,b) => a.every((x,i) => Math.abs(x-b[i]) < 1e-10)
      const edgeBetween = (a,b) => net.edges.findIndex(pair => pair.some(i => matches(net.points[i],a)) &&
        pair.some(i => matches(net.points[i],b)))
      const edge = edgeBetween(junction,adjacent)
      assert(edge >= 0)
      const [[output]] = run('nodexformc',id,[[local],[edge],[0.25],[true],[0]])
      const edited = runtime.CommonObject.decode(output.data)
      try {
        const after = controlPoints.read(runtime,edited)
        assert.deepEqual(after.weights,grips.weights)
        grips.points.forEach((p,i) => {
          let railTarget = p
          if (i === 14) railTarget = grips.points[2]
          if (i === 36) railTarget = grips.points[2].map((x,j) => (x+grips.points[3][j])/2)
          assert(matches(after.points[i],p.map((x,j) => x+0.25*(railTarget[j]-x))))
        })
      } finally { edited.delete() }
      const center = grips.points[39], right = grips.points[38]
      const paths = [edgeBetween(junction,center),edgeBetween(right,center)]
      assert(paths.every(i => i >= 0))
      for (const ids of [paths,[...paths].reverse()]) {
        const [[combined]] = run('nodexformc',id,[[local],ids,[0.25],[true],[0]])
        const s = runtime.CommonObject.decode(combined.data)
        try {
          const edited = controlPoints.read(runtime,s)
          const rail = new Map([[36,14],[38,21],[39,37]])
          grips.points.forEach((p,i) => {
            const target = grips.points[rail.get(i) ?? i]
            assert(matches(edited.points[i],p.map((x,j) => x+0.25*(target[j]-x))))
          })
        } finally { s.delete() }
      }
    } finally { cage.delete() }
  } finally { source.delete() }
}

function testPNurbsFlattenPoints (runtime, run, plane, manifests, tree) {
  const id = 'ef18e7f3-fba8-4b32-9043-5559b7f91a35'
  const solve = (guid, inputs) => run('nodexformc', guid, inputs)[0][0]
  const patch = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[plane],[3],[3],[3],[true]])
  const net = solve('b1b26a5c-719b-4337-8780-d7baafa4ad01', [[plane],[2],[1],[1],[1]])
  const local = solve('101cb5b2-014f-5313-85ac-299cc10bddd5', [[patch],[5]])
  const sphere = solve('b1b26a5c-719b-4337-8780-d7baafa4ad04', [[plane],[2],[8],[6]])
  const weighted = solve('354b20e6-7d3e-4d78-a520-0648380cf719', [[sphere],[1,2],[1.8]])
  const projection = { ...plane, data: [0,0,4,1,0,0,0,1,0] }
  const read = packet => {
    const geometry = runtime.CommonObject.decode(packet.data)
    try { assert(geometry.isValid); return controlPoints.read(runtime, geometry) } finally { geometry.delete() }
  }
  for (const packet of [net,patch,local,weighted]) {
    const before = read(packet)
    const after = read(solve(id, [[packet],[1,2,1],[false],[projection]]))
    assert.deepEqual(after.weights, before.weights)
    assert.equal(after.count, before.count)
    before.points.forEach(([x,y,z], i) => assert(Math.hypot(after.points[i][0]-x, after.points[i][1]-y,
      after.points[i][2]-(i === 1 || i === 2 ? 4 : z)) < 1e-10, 'Projection or unselected grip changed at ' + i))
  }
  const source = read(net)
  const chosen = [0,1,2,4]
  const entry = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === id)
  const fit = ids => global.PandaUIPackageExecution.execute(runtime, { ...entry.execution, inputs:[tree([net]),tree(ids),null,null] })
  const fitted = fit(chosen)
  assert.deepEqual(fitted.runtimeMessages.errors, [])
  const after = read(Object.values(fitted.outputs[0])[0][1][0])
  const [a,b,c,d] = chosen.map(i => after.points[i])
  const sub = (a,b) => a.map((x,i) => x-b[i])
  const [x,y,z] = sub(b,a), [u,v,w] = sub(c,a), [p,q,r] = sub(d,a)
  assert(Math.abs((y*w-z*v)*p+(z*u-x*w)*q+(x*v-y*u)*r) < 1e-9)
  assert(chosen.some(i => Math.hypot(...sub(after.points[i], source.points[i])) > 1e-6))
  for (const ids of [[1,1],[0,1],[123456],[-1]]) {
    const result = fit(ids)
    assert(result.runtimeMessages.errors.length)
    assert(Object.values(result.outputs[0]).every(b => b[1].every(value => value == null)), JSON.stringify(result.outputs[0]))
  }
}

function testPNurbsEvaluatedMesh (runtime, run, plane) {
  const planeId='f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', meshId='d7863bd9-cbfe-42e2-9173-1f41cd198308'
  const planePacket = run('nodexformc',planeId,[[plane],[1],[1],[1],[true]])[0][0]
  const flat = runtime.CommonObject.decode(planePacket.data)
  const points = controlPoints.read(runtime,flat).points
  const index = points.findIndex(p=>Math.abs(p[0]+1/6)<1e-10 && Math.abs(p[1]+1/6)<1e-10)
  assert(index>=0)
  const packet={...planePacket,data:controlPoints.set(runtime,flat,{updates:[{index,point:[...points[index].slice(0,2),1]}]}).geometry}
  flat.delete()
  const surface=runtime.CommonObject.decode(packet.data)
  try {
    for (const [divisions,useTolerance,tolerance] of [[1,false,0],[3,false,0],[64,false,0],[0,true,0.01]]) {
      const result=run('nodexformc',meshId,[[packet],[divisions],[useTolerance],[tolerance]])[0][0]
      const mesh=runtime.CommonObject.decode(result.data)
      try {
        assert(mesh instanceof runtime.Mesh && mesh.isValid)
        const vertices=mesh.vertices(), faces=mesh.faces()
        try {
          if (!useTolerance) {
            assert.equal(faces.count,divisions**2)
            assert.equal(vertices.count,(divisions+1)**2)
          }
          for (let i=0;i<vertices.count;i++) {
            const [x,y,z]=vertices.get(i)
            assert(Math.abs(z-surface.pointAt(x+.5,y+.5)[2])<2e-6)
          }
          if (useTolerance) {
            assert(faces.count>2)
            for (let i=0;i<faces.count;i++) {
              const corners=Array.from(new Set(faces.get(i))).map(j=>vertices.get(j))
              for (const triangle of [[0,1,2], [0,2,3], [0,1,3], [1,2,3]]) {
                for (const weights of [[1/3,1/3,1/3], [0.125,0.625,0.25]]) {
                  const [x,y,z]=[0,1,2].map(d=>triangle.reduce((sum,index,j)=>sum+weights[j]*corners[index][d],0))
                  assert(Math.abs(z-surface.pointAt(x+.5,y+.5)[2])<=tolerance)
                }
              }
            }
          }
        } finally { faces.delete(); vertices.delete() }
      } finally { mesh.delete() }
    }
  } finally { surface.delete() }

  // One curved corner in a pair of planes joined along the full side.
  const sheet = run('nodexformc', planeId, [[plane], [1], [3], [3], [true]])[0][0]
  const left = runtime.CommonObject.decode(sheet.data), right = runtime.CommonObject.decode(sheet.data)
  try {
    right.translate([1,0,0])
    const points = controlPoints.read(runtime,right).points
    const grip = points.findIndex(p => p[0] > 1 && Math.abs(p[1]) < 0.4)
    assert(grip >= 0)
    const bent = runtime.CommonObject.decode(controlPoints.set(runtime,right,{
      updates:[{index:grip,point:[...points[grip].slice(0,2),1]}]
    }).geometry)
    try {
      const joined = runtime.nodecPNurbsWeldTensorEdge(left,bent,1e-6,true)
      assert(joined)
      try {
        const tolerance = 0.005
        const output = run('nodexformc',meshId,[[{...sheet,data:joined.encode()}],[0],[true],[tolerance]])[0][0]
        const mesh = runtime.CommonObject.decode(output.data), vertices = mesh.vertices(), faces = mesh.faces()
        try {
          assert.deepEqual(mesh.isManifold(true),[true,true,true])
          const xBands = [new Set(),new Set()], seamEdges = new Map()
          const domainU = joined.domain(0), domainV = joined.domain(1)
          for (let i=0;i<faces.count;++i) {
            const ring = faces.get(i).map(j=>vertices.get(j))
            for (let k=0;k<4;k++) {
              const a=ring[k], b=ring[(k+1)%4]
              xBands[Number(a[0] > 0.5)].add(a[0])
              if (a[0]===0.5 && b[0]===0.5) {
                const key=[a[1],b[1]].sort((x,y)=>x-y).join(',')
                seamEdges.set(key,(seamEdges.get(key)||0)+1)
              }
            }
            for (const triangle of [[0,1,2],[0,2,3]]) {
              const [x,y,z] = [0,1,2].map(k=>triangle.reduce((sum,j)=>sum+ring[j][k]/3,0))
              const u=domainU[0]+(x+.5)*(domainU[1]-domainU[0])/2
              const v=domainV[0]+(y+.5)*(domainV[1]-domainV[0])
              assert(Math.abs(joined.pointAt(u,v)[2]-z)<=tolerance)
            }
          }
          assert(seamEdges.size && [...seamEdges.values()].every(n=>n===2))
          assert(xBands[0].size < xBands[1].size, 'curvature concentrated in second chart')
        } finally { faces.delete(); vertices.delete(); mesh.delete() }
      } finally { joined.delete() }
    } finally { bent.delete() }
  } finally { right.delete(); left.delete() }

  const sphereId = 'b1b26a5c-719b-4337-8780-d7baafa4ad04'
  const sphere = run('nodexformc', sphereId, [[plane], [2], [4], [4]])[0][0]
  for (const [divisions, tolerance] of [[2, 0], [8, 0], [0, 0.2], [0, 0.005]]) {
    const result = run('nodexformc', meshId, [[sphere], [divisions], [!divisions], [tolerance]])[0][0]
    const mesh = runtime.CommonObject.decode(result.data)
    const faces = mesh.faces(), vertices = mesh.vertices()
    try {
      assert(mesh.isValid && mesh.isClosed)
      assert.deepEqual(mesh.isManifold(true), [true, true, false])
      if (divisions) assert.equal(faces.count, 16 * divisions ** 2)
      else assert(faces.count < (tolerance === 0.2 ? 256 : 16384))
      const edges = new Map(), vertexIds = new Map()
      for (let i = 0; i < faces.count; i++) {
        const indices = faces.get(i)
        const ring = indices.slice(0, indices[2] === indices[3] ? 3 : 4).map(index => {
          const key = vertices.get(index).join(',')
          if (!vertexIds.has(key)) vertexIds.set(key, vertexIds.size)
          return vertexIds.get(key)
        })
        assert.equal(new Set(ring).size, ring.length, 'collapsed sphere face')
        for (let j = 0; j < ring.length; j++) {
          const a = ring[j], b = ring[(j + 1) % ring.length]
          const key = Math.min(a,b) + ',' + Math.max(a,b)
          const pair = edges.get(key) || [0, 0]
          pair[a < b ? 0 : 1]++
          edges.set(key, pair)
        }
      }
      for (const pair of edges.values()) assert.deepEqual(pair, [1, 1], 'sphere edge incidence')
      assert.equal(vertexIds.size - edges.size + faces.count, 2)
    } finally { vertices.delete(); faces.delete(); mesh.delete() }
  }
}

function testPNurbsToNurbs (runtime, run, plane, manifests, tree) {
  const solve = (id, inputs) => run('nodexformc', id, inputs)[0][0]
  const convert = packet => runtime.CommonObject.decode(solve('c7184519-873d-4d18-8b07-53a772f8d142', [[packet]]).data)
  const tensor = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042', [[plane],[3],[3],[3],[true]])
  const local = solve('101cb5b2-014f-5313-85ac-299cc10bddd5', [[tensor],[5]])
  const surfaces = [tensor, local]
  for (const suffix of ['03','04','05']) {
    const inputs = suffix === '04' ? [[plane],[2],[6],[8]] : [[plane],[6],[2],[6],[8]]
    const primitive = solve('b1b26a5c-719b-4337-8780-d7baafa4ad' + suffix, inputs)
    const weighted = solve('354b20e6-7d3e-4d78-a520-0648380cf719', [[primitive],[0,10],[1.8]])
    surfaces.push(weighted, solve('6e48d85c-c938-40fb-a98b-a47065431621', [[weighted]]))
  }
  for (const packet of surfaces) {
    const source = runtime.CommonObject.decode(packet.data), brep = convert(packet)
    const faces = brep.faces(), face = faces.get(0), surface = face.underlyingSurface()
    try {
      assert(brep instanceof runtime.Brep && brep.isValid)
      assert.equal(faces.count, 1)
      assert(source.getUserString('PandaUI.PNurbs.Cage'))
      assert(!surface.getUserString('PandaUI.PNurbs.Cage'))
      for (const t of [0.15, 0.52, 0.87]) {
        const uv = [0,1].map(dir => {
          const [a,b] = source.domain(dir)
          return a + (b-a)*(dir ? 1-t : t)
        })
        assert.deepEqual(face.pointAt(...uv), source.pointAt(...uv))
        assert.deepEqual(face.normalAt(...uv), source.normalAt(...uv))
      }
    } finally { surface.delete(); face.delete(); faces.delete(); brep.delete(); source.delete() }
  }
  // Every vertex on this closed periodic quad net has four incident edges.
  const mesh = new runtime.Mesh(), vertices = mesh.vertices(), quads = mesh.faces()
  const count = 8
  for (let i = 0; i < count; ++i) for (let j = 0; j < count; ++j) {
    const u = 2*Math.PI*i/count, v = 2*Math.PI*j/count, radius = 5+Math.cos(v)
    vertices.add(radius*Math.cos(u), radius*Math.sin(u), Math.sin(v))
  }
  const id = (i,j) => (i%count)*count + j%count
  for (let i = 0; i < count; ++i) for (let j = 0; j < count; ++j)
    quads.addQuadFace(id(i,j), id(i+1,j), id(i+1,j+1), id(i,j+1))
  const net = runtime.nodecSubDFromMesh(mesh)
  try {
    const brep = convert({ __geo:'panda.geometry', data:net.encode() })
    const faces = brep.faces(), edges = brep.edges(), corners = brep.vertices()
    try {
      assert(brep.isValid && brep.isSolid)
      assert.deepEqual([faces.count, edges.count, corners.count], [64,128,64])
      const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
      let restored
      try {
        table.add(brep, attr)
        restored = runtime.File3dm.fromByteArray(file.toByteArray())
      } finally { attr.delete(); releaseClassHandle(table); file.delete() }
      const records = restored.objects(), record = records.get(0), reopened = record.geometry(), reopenedFaces = reopened.faces()
      try {
        assert(reopened.isValid && reopened.isSolid)
        assert.equal(reopenedFaces.count, 64)
      } finally { reopenedFaces.delete(); reopened.delete(); record.delete(); releaseClassHandle(records); restored.delete() }
    } finally { corners.delete(); edges.delete(); faces.delete(); brep.delete() }
  } finally { net.delete(); quads.delete(); vertices.delete(); mesh.delete() }
  const extraordinary = require('./helpers/subd-fixture.cjs')(runtime)
  try {
    for (const [archive,count,levels,solid] of [[extraordinary.encode(),6,3,true],
      [extraordinary.deleteEdgeArchives([1])[0],22,4,true], [extraordinary.deleteFaceArchives([1])[0],5,3,false]]) {
      const source = runtime.CommonObject.decode(archive)
      const brep = convert({__geo:'panda.pnurbs', data:archive})
      const faces = brep.faces()
      try {
        assert(brep.isValid && brep.isSolid === solid && faces.count === count)
        if (levels === 4) assert(source.subdivide(1))
        verifyPNurbsLimitSeams(source, faces, levels === 4)
        assert(source.subdivide(3))
        const limits = [], vertices = source.vertices()
        try {
          for (let i=0;i<vertices.count;i++) {
            const v=i ? vertices.next() : vertices.first()
            try { limits.push(v.surfacePoint) } finally { v.delete() }
          }
        } finally { vertices.delete() }
        for (let f=0;f<faces.count;f++) {
          const face=faces.get(f)
          try {
            assert.deepEqual([face.degree(0),face.degree(1)],[3,3])
            for (let u=0;u<=8;u++) for (let v=0;v<=8;v++) {
              const [x,y,z]=face.pointAt(u/8,v/8)
              let nearest=Infinity
              for (const p of limits) nearest=Math.min(nearest,(p[0]-x)**2+(p[1]-y)**2+(p[2]-z)**2)
              assert(Math.sqrt(nearest)<(u%2===0 && v%2===0 ? 1e-11 : 0.009))
            }
          } finally { face.delete() }
        }
      } finally { faces.delete(); brep.delete(); source.delete() }
    }
  } finally { extraordinary.delete() }
}

function verifyPNurbsLimitSeams (source, faces, dissolved) {
  const charts = source.faces(), seen = new Map()
  const parameters = [.001,.01,.03,.07,.13,.20,.25,.37,.50,.63,.75,.80,.87,.93,.97,.99,.999]
  const sides = [t => [t,0], t => [1,t], t => [1-t,1], t => [0,1-t]]
  let tipSeams = 0
  try {
    for (let i=0;i<faces.count;i++) {
      const chart = i ? charts.next() : charts.first(), patch = faces.get(i)
      try {
        for (const [side, uv] of sides.entries()) {
          const edge = chart.edge(side)
          try {
            const samples = parameters.map(t => ({
              point: patch.pointAt(...uv(t)), normal: patch.normalAt(...uv(t))
            }))
            const other = seen.get(edge.id)
            if (!other) { seen.set(edge.id,samples); continue }
            const endpoints = edge.vertices()
            let tip = false
            try {
              for (let j=0;j<endpoints.count;j++) {
                const vertex = endpoints.get(j)
                try { if (vertex.edgeCount === 2 && vertex.faceCount === 2) tip = true } finally { vertex.delete() }
              }
            } finally { endpoints.delete() }
            if (tip && !edge.isCrease) ++tipSeams
            for (let j=0;j<samples.length;j++) {
              const {point,normal} = other[samples.length-1-j]
              assert(Math.hypot(...point.map((x,k) => x-samples[j].point[k])) < 1e-10)
              if (edge.isCrease) continue
              const dot = normal.reduce((a,x,k) => a+x*samples[j].normal[k],0)
              const angle = Math.acos(Math.min(1, Math.max(-1,dot))) * 180 / Math.PI
              assert(angle < (tip ? 0.00001 : 7), 'PNurbs seam '+edge.id+' normal angle '+angle)
            }
          } finally { edge.delete() }
        }
      } finally { patch.delete(); chart.delete() }
    }
  } finally { charts.delete() }
  if (dissolved) assert.equal(tipSeams,4)
}

function testPNurbsFlip (runtime, run, plane) {
  // Adjacent L sectors share the full rational boundary, including the
  // correction contributed by a retained axial end tangent.
  for (const ray of [0,1,2]) {
    const grips = Array.from({length: ray ? 9 : 8}, (_, i) => [i, i*i, 2-i, 1+i/10]).flat()
    const cvs = runtime.nodecPNurbsThreeSectorCVs(ray, grips)
    assert.equal(cvs.length, 3*64*4)
    for (let s=0;s<2;s++) for (let i=0;i<8;i++) for (let d=0;d<4;d++) {
      assert(Math.abs(cvs[4*(64*s+8*i)+d]-cvs[4*(64*(s+1)+i)+d])<1e-10)
    }
    grips[3] = 0
    assert.equal(runtime.nodecPNurbsThreeSectorCVs(ray, grips), null)
  }
  const solve = (id, inputs) => run('nodexformc', id, inputs)[0][0]
  const flip = packet => solve('6e48d85c-c938-40fb-a98b-a47065431621', [[packet]])
  const close = (a,b) => assert(a.every((x,i) => Math.abs(x-b[i]) < 1e-11))
  for (const suffix of ['03','04','05']) {
    const torus = suffix === '05'
    const inputs = suffix === '04' ? [[plane],[2],[6],[8]] : [[plane],[torus ? 6 : 2],[torus ? 2 : 6],[6],[8]]
    const primitive = solve('b1b26a5c-719b-4337-8780-d7baafa4ad'+suffix, inputs)
    const packet = solve('354b20e6-7d3e-4d78-a520-0648380cf719', [[primitive],[0,10],[1.8]])
    const result = flip(packet)
    const original = runtime.CommonObject.decode(packet.data), flipped = runtime.CommonObject.decode(result.data)
    const twice = runtime.CommonObject.decode(flip(result).data)
    try {
      const cage = controlPoints.read(runtime, original), after = controlPoints.read(runtime, flipped)
      assert.deepEqual(after.points, cage.points)
      assert.deepEqual(after.weights, cage.weights)
      for (const shape of [original, flipped]) {
        const edit = controlPoints.read(runtime,shape,true,true,true,true)
        assert.equal(edit.faces.length,48)
        assert.deepEqual(edit.faces.map(f=>f.id),Array.from({length:48},(_,i)=>i+1))
        const copies=runtime.nodecPNurbsDuplicateTensorFaces(shape,[1,21,21])
        assert.equal(copies.length,2)
        for (const [index,faceIndex] of [0,20].entries()) {
          const copy=runtime.CommonObject.decode(copies[index])
          try {
            const ids=edit.faces[faceIndex].corners
            const start=ids.indexOf(Math.min(...ids))
            const corners=ids.slice(start).concat(ids.slice(0,start))
            const coeff=[0.375,0.125,0.125,0.375]
            const weights=corners.map((id,i)=>edit.weights[id]*coeff[i])
            const total=weights.reduce((a,b)=>a+b,0)
            const expected=[0,1,2].map(k=>corners.reduce((s,id,i)=>s+edit.points[id][k]*weights[i],0)/total)
            close(copy.pointAt(0.25,0.5),expected)
          } finally { copy.delete() }
        }
        const whole=runtime.nodecPNurbsDuplicateTensorFaces(shape,edit.faces.map(f=>f.id))
        // Select a 2x2 block across the circumference seam and one isolated face.
        const cols=edit.countV
        const capStart=torus ? cols:0
        const capParts=runtime.nodecPNurbsDuplicateTensorFaces(shape,[capStart+1,capStart+2,capStart+cols+1])
        assert.equal(capParts.length,1)
        const cap=runtime.CommonObject.decode(capParts[0])
        try {
          const capData=controlPoints.read(runtime,cap,true)
          assert.equal(capData.faces.length,3)
          assert.equal(capData.edges.length,10)
          assert.equal(capData.count,torus?8:9)
          if (suffix==='04') {
            assert(cap.isValid)
            assert(capData.faces.every(f=>f.corners.length===4))
            assert.deepEqual(Array.from(runtime.nodecEdgePreview(cap,.01,.1).edgeRanges).filter((_,i)=>i%2===0),capData.edgeIds)
          }
          const index=suffix==='03'?capData.vertexIds.indexOf(0):0
          assert(index>=0)
          const point=capData.points[index].map(n=>n+0.25)
          const edited=controlPoints.set(runtime,cap,{updates:[{index,point,weight:2.25}]})
          const reopened=runtime.CommonObject.decode(edited.geometry)
          try {
            const restored=controlPoints.read(runtime,reopened,true)
            close(restored.points[index],point)
            assert.equal(restored.weights[index],2.25)
            capData.points.forEach((old,i)=>{ if (i!==index) close(restored.points[i],old) })
            if (suffix==='04') {
              const joined=runtime.CommonObject.decode(controlPoints.set(runtime,reopened,{updates:[
                {index,point:capData.points[index],weight:1.75}]}).geometry)
              try {
                assert(joined.isValid)
                const again=controlPoints.read(runtime,joined,true)
                close(again.points[index],capData.points[index])
                assert.equal(again.weights[index],1.75)
                assert.deepEqual(again.faces,capData.faces)
              } finally { joined.delete() }
            }
            const brep=runtime.nodecPNurbsToNurbs(reopened)
            const charts=brep.faces()
            try { assert.equal(charts.count,3) } finally { charts.delete(); brep.delete() }
          } finally { reopened.delete() }
        } finally { cap.delete() }
        const bandSelections=[edit.faces.slice(cols,2*cols)]
        if (!torus) bandSelections.push(edit.faces.slice(0,cols),edit.faces.slice(-cols))
        if (torus) bandSelections.push(edit.faces.filter((face,i)=>i%cols===cols-1))
        for (const selection of bandSelections) {
          const archives=runtime.nodecPNurbsDuplicateTensorFaces(shape,selection.map(face=>face.id))
          assert.equal(archives.length,1)
          const band=runtime.CommonObject.decode(archives[0])
          try {
            assert(band.isPeriodic(1))
            const grips=controlPoints.read(runtime,band,true,true,true,true)
            assert.equal(grips.faces.length,selection.length)
            const first=!torus && selection[0].id===1
            const last=!torus && selection.at(-1).id===edit.faces.length
            assert.equal(grips.count,selection.length*(first || last ? 3 : 2))
            for (let i=0;i<grips.count;i++) {
              const tangent=Math.floor(i/grips.countV)===1
              const offset=tangent && first ? -grips.countV : tangent && last ? grips.countV : 0
              assert.equal(grips.gripOwner[i],i+offset)
            }
            const [a,b]=band.domain(1)
            for (const t of [0,0.25,0.5,1]) {
              close(band.pointAt(t,a),band.pointAt(t,b))
              close(band.normalAt(t,a),band.normalAt(t,b))
            }
          } finally { band.delete() }
        }
        const selections=[cols,1,2*cols,cols+1,4*cols+3]
        const islands=runtime.nodecPNurbsDuplicateTensorFaces(shape,selections)
        assert.equal(islands.length,2)
        const block=runtime.CommonObject.decode(islands[0])
        try {
          assert.deepEqual([block.spanCount(0),block.spanCount(1)],[2,2])
          assert.equal(controlPoints.read(runtime,block,true).faces.length,4)
          const left=block.pointAt(1-1e-8,1), right=block.pointAt(1+1e-8,1)
          assert(Math.hypot(...left.map((x,i)=>x-right[i]))<1e-6)
        } finally { block.delete() }
        assert.equal(whole.length,1)
        const clone=runtime.CommonObject.decode(whole[0])
        try { assert.deepEqual(controlPoints.read(runtime,clone).weights,edit.weights) } finally { clone.delete() }
        assert.equal(runtime.nodecPNurbsDuplicateTensorFaces(shape,[1,49]),null)
        const incidence = new Map()
        for (const face of edit.faces) {
          assert.equal(new Set(face.corners).size,4)
          for (const id of face.edgeIds) {
            const pair = edit.edges[edit.edgeIds.indexOf(id)]
            assert(pair.every(i=>face.corners.includes(i)))
            incidence.set(id,(incidence.get(id)||0)+1)
          }
        }
        assert.equal(incidence.size,edit.edges.length)
        if (torus) assert([...incidence.values()].every(n=>n===2))
        const box = runtime.nodecPNurbsPatchControlMesh(shape)
        assert(box?.isValid)
        try {
          const faces=box.faces()
          try { assert.equal(faces.count,48) } finally { faces.delete() }
        } finally { box.delete() }
        const straight=runtime.nodecPNurbsPatchViewportEdges(shape,2,false)
        const smooth=runtime.nodecPNurbsPatchViewportEdges(shape,2,true)
        assert.deepEqual(smooth.edgeRanges.filter((_,i)=>i%2===0),straight.edgeRanges.filter((_,i)=>i%2===0))
        assert.equal(smooth.positions.length,4*straight.positions.length)
        for (let i=1;i<smooth.edgeRanges.length;i+=2) assert.equal(smooth.edgeRanges[i],4*straight.edgeRanges[i])
      }
      for (const u of [0.1, 0.6, 2.8]) for (const v of [0.2,1.7,3.4]) {
        const uv = torus ? [v,u] : [u,original.domain(1)[1]-v]
        close(flipped.pointAt(...uv), original.pointAt(u,v))
        close(flipped.normalAt(...uv), original.normalAt(u,v).map(x => -x))
        close(twice.normalAt(u,v), original.normalAt(u,v))
      }
      const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
      let document
      try {
        table.add(flipped, attr)
        document = runtime.File3dm.fromByteArray(file.toByteArray())
      } finally { attr.delete(); releaseClassHandle(table); file.delete() }
      const objects = document.objects(), obj = objects.get(0), saved = obj.geometry()
      try {
        close(saved.normalAt(1.5,2), flipped.normalAt(1.5,2))
        assert.deepEqual(controlPoints.read(runtime, saved).points, cage.points)
        assert.deepEqual(controlPoints.read(runtime, saved).weights, cage.weights)
      } finally { saved.delete(); obj.delete(); releaseClassHandle(objects); document.delete() }
      const edited = controlPoints.set(runtime, flipped, { updates: [{ index:0, point:[2,4,8], weight:2 }] })
      const restored = runtime.CommonObject.decode(flip({ ...result, data:edited.geometry }).data)
      try {
        const data = controlPoints.read(runtime, restored)
        assert.deepEqual(data.points, cage.points.map((p,i) => i ? p : [2,4,8]))
        assert.equal(data.weights[0], 2)
      } finally { restored.delete() }
    } finally { twice.delete(); flipped.delete(); original.delete() }
  }
  const original = require('./helpers/subd-fixture.cjs')(runtime), edges = original.edges(), first = edges.first()
  const creased = original.withEdgeCreases([first.id],true)
  assert.deepEqual(creased.editEdgeCreases([first.id, first.id], true), { changed: 0 })
  assert.equal(creased.editEdgeCreases([first.id, 0xffffffff], false), null)
  const removed = creased.editEdgeCreases([first.id, first.id], false)
  assert.equal(removed.changed, 1)
  const reopened = runtime.CommonObject.decode(removed.geometry)
  try { assert.deepEqual(reopened.editEdgeCreases([first.id], false), { changed: 0 }) } finally { reopened.delete() }
  const flipped = runtime.CommonObject.decode(flip({ __geo:'panda.geometry',data:creased.encode() }).data)
  const flippedEdges = flipped.edges(), edge = flippedEdges.get(first.id)
  const winding = shape => {
    const faces = shape.faces(), face = faces.first(), corners = face.vertices()
    try {
      return Array.from({length:corners.count}, (_,i) => {
        const vertex = corners.get(i)
        try { return vertex.id } finally { vertex.delete() }
      })
    } finally { corners.delete(); face.delete(); faces.delete() }
  }
  try {
    assert(edge.isCrease)
    const forward = winding(creased), reverse = winding(flipped)
    const i = forward.indexOf(reverse[0])
    assert.deepEqual(reverse, forward.map((_,k) => forward[(i-k+forward.length)%forward.length]))
    assert.deepEqual(controlPoints.read(runtime, flipped).points, controlPoints.read(runtime, creased).points)
  } finally { edge.delete(); flippedEdges.delete(); flipped.delete(); creased.delete(); first.delete(); edges.delete(); original.delete() }
}

function testPNurbsQuadball (runtime, manifests, tree, flat) {
  const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === 'b1b26a5c-719b-4337-8780-d7baafa4ad06')
  const solve = inputs => global.PandaUIPackageExecution.execute(runtime, { ...node.execution, inputs: inputs.map(v => v == null ? null : tree([v])) })
  const frame = { __geo: 'panda.plane', data: [3,5,7, 0,1,0, 0,0,1] }
  for (const inputs of [[null,0,1], [null,-1,4], [null,1,0], [null,1,65]]) assert(solve(inputs).runtimeMessages.errors.length)
  for (const n of [1,3,64]) {
    const result = solve(n === 1 ? [null,null,null] : [frame,2,n])
    assert.deepEqual(result.runtimeMessages.errors, [])
    const ball = runtime.CommonObject.decode(flat(result)[0][0].data)
    try {
      assert(ball.isSolid)
      assert.equal(ball.vertexCount, 6*n*n+2)
      assert.equal(ball.faceCount, 6*n*n)
      assert.equal(ball.edgeCount, 12*n*n)
      if (n === 64) continue
      const before = controlPoints.read(runtime, ball)
      const weighted = runtime.nodecPNurbsEditAdaptiveGrips(ball, [0], before.points[0], [2.5])
      try {
        const smooth = runtime.nodecPNurbsDisplayMesh(weighted, true, 3)
        try {
          const wire = runtime.nodecEdgePreview(weighted, 0.01, 0.1)
          assert.equal(wire.positions.length, ball.edgeCount * 8 * 6, 'Weighted limit wire segments')
          const surface = runtime.nodecMeshPreview(smooth)
          const vertices = []
          const xyz = (packet, i) => [0, 1, 2].map(k => packet.positions[i+k] + (packet.origin?.[k] || 0))
          for (let i = 0; i < surface.positions.length; i += 3) vertices.push(xyz(surface, i))
          for (let i = 0; i < wire.positions.length; i += 3) {
            const [x, y, z] = xyz(wire, i)
            assert(vertices.some(p => Math.hypot(x-p[0], y-p[1], z-p[2]) < 1e-6), 'Weighted wire misses limit surface')
          }
        } finally { smooth.delete() }
      } finally { weighted.delete() }
      const expectedFirst = n === 1 ? Array(3).fill(-1.152329490046) : [3-2*0.61926327095095168, 5-2*0.63020357588368514, 7-2*0.62473342341731908]
      assert(before.points[0].every((v,i) => Math.abs(v-expectedFirst[i]) < 2e-12))
      const edited = controlPoints.set(runtime, ball, {updates: [{index: 0, point: [1,2,3]}]})
      const restored = runtime.CommonObject.decode(edited.geometry)
      try {
        assert(restored.isSolid)
        assert.deepEqual(controlPoints.read(runtime, restored).points, before.points.map((p,i) => i ? p : [1,2,3]))
        assert.deepEqual(controlPoints.read(runtime, ball).points, before.points)
      } finally { restored.delete() }
    } finally { ball.delete() }
  }
}

function testPNurbsTorus (runtime, manifests, tree, flat) {
  const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === 'b1b26a5c-719b-4337-8780-d7baafa4ad05')
  const solve = inputs => global.PandaUIPackageExecution.execute(runtime, { ...node.execution, inputs: inputs.map(v => v == null ? null : tree([v])) })
  const defaults = solve([null,null,null,null,null])
  assert.deepEqual(defaults.runtimeMessages.errors, [])
  const unit = runtime.CommonObject.decode(flat(defaults)[0][0].data)
  try {
    assert.equal(controlPoints.read(runtime, unit).count, 16)
    assert(Math.abs(unit.pointAt(0,0)[0]-3) < 1e-12)
  } finally { unit.delete() }
  for (const inputs of [[null,2,2,4,4], [null,4,0,4,4], [null,6,2,3,4], [null,6,2,4,65]]) {
    assert(solve(inputs).runtimeMessages.errors.length)
  }
  const frame = { __geo: 'panda.plane', data: [3,5,7, 0,1,0, 0,0,1] }
  const result = solve([frame,6,2,8,6])
  assert.deepEqual(result.runtimeMessages.errors, [])
  const original = runtime.CommonObject.decode(flat(result)[0][0].data)
  try {
    const cage = controlPoints.read(runtime, original)
    assert.deepEqual([cage.countU,cage.countV,cage.closedGripRows,cage.editableWeights], [6,8,true,true])
    const stretched = runtime.CommonObject.decode(original.encode())
    try {
      stretched.setDomain(0,[12,28])
      const repair = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.name === 'PNurbs Make Uniform')
      const repaired = global.PandaUIPackageExecution.execute(runtime,{ ...repair.execution,
        inputs:[tree([{__geo:'panda.geometry',data:stretched.encode()}])] })
      assert.deepEqual(repaired.runtimeMessages.errors,[])
      const uniform = runtime.CommonObject.decode(flat(repaired)[0][0].data)
      try {
        assert.deepEqual(uniform.domain(0),[12,20])
        assert.deepEqual(stretched.domain(0),[12,28])
        assert(uniform.isPeriodic(0) && uniform.isPeriodic(1))
        const after = controlPoints.read(runtime,uniform)
        assert.deepEqual(after.points,cage.points)
        assert.deepEqual(after.weights,cage.weights)
      } finally { uniform.delete() }
    } finally { stretched.delete() }
    assert(Math.hypot(...original.pointAt(0,0).map((v,i) => v-[3,13,7][i])) < 1e-12)
    const moved = [1.5,2.5,3.5]
    const archive = controlPoints.set(runtime, original, {updates: [{index:0, point:moved, weight:2.5}]}).geometry
    const edited = runtime.CommonObject.decode(archive)
    const topology = controlPoints.read(runtime, edited, false, true)
    assert.deepEqual(topology.edges[7], [7,0])
    assert.deepEqual(topology.edges[53], [40,0])
    const slide = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.name === 'PNurbs Slide')
    const slideResult = global.PandaUIPackageExecution.execute(runtime,{ ...slide.execution,
      inputs:[tree([{__geo:'panda.geometry',data:archive}]),tree([0,1,2,3,4,5,6,7]),tree([-0.5]),tree([true]),tree([0])] })
    assert.deepEqual(slideResult.runtimeMessages.errors,[])
    const loop = runtime.CommonObject.decode(flat(slideResult)[0][0].data)
    try {
      const after = controlPoints.read(runtime,loop)
      assert.deepEqual(after.weights,topology.weights)
      topology.points.forEach((p,i) => p.forEach((x,j) => {
        const expected = i<8 ? 0.5*(x+topology.points[8+i][j]) : x
        assert(Math.abs(after.points[i][j]-expected)<1e-10)
      }))
      for (const t of [0,0.17,0.5,0.83,1]) {
        for (const [a,b] of [[loop.pointAt(0,t*6),loop.pointAt(8,t*6)],[loop.pointAt(t*8,0),loop.pointAt(t*8,6)]])
          assert(a.every((x,i) => Math.abs(x-b[i])<1e-11))
      }
    } finally { loop.delete() }
    const file = new runtime.File3dm(), table = file.objects(), attr = new runtime.ObjectAttributes()
    let restored
    try {
      table.add(edited, attr)
      restored = runtime.File3dm.fromByteArray(file.toByteArray())
    } finally { edited.delete(); attr.delete(); releaseClassHandle(table); file.delete() }
    const objects = restored.objects(), obj = objects.get(0), surface = obj.geometry()
    try {
      const reopened = controlPoints.read(runtime, surface)
      assert.deepEqual(reopened.weights, cage.weights.map((w,i) => i === 0 ? 2.5 : w))
      assert.deepEqual(reopened.points, cage.points.map((p,i) => i === 0 ? moved : p))
      for (const t of [0,0.14,0.5,0.86,1]) {
        const close = (a,b) => assert(a.every((v,i) => Math.abs(v-b[i]) < 1e-12))
        close(surface.pointAt(0,t*6), surface.pointAt(8,t*6))
        close(surface.pointAt(t*8,0), surface.pointAt(t*8,6))
      }
      assert.deepEqual(controlPoints.read(runtime, original).points, cage.points)
    } finally { surface.delete(); obj.delete(); releaseClassHandle(objects); restored.delete() }
  } finally { original.delete() }
}

function testPNurbsEdgeOutput (runtime, run, plane) {
  const solve = (id,args) => run('nodexformc',id,args)
  const ball = solve('b1b26a5c-719b-4337-8780-d7baafa4ad06',[[plane],[2],[1]])[0][0]
  const planePatch = solve('f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042',[[plane],[2],[2],[2],[true]])[0][0]
  for (const [packet,isBall] of [[ball,true],[planePatch,false]]) {
    const [lines,curves,tags,ids] = solve('2183c4c6-b5b3-45d2-9261-2096c9357f92',[[packet]])
    assert.deepEqual([lines.length,curves.length,tags.length,new Set(ids).size],[12,12,12,12])
    const source = runtime.CommonObject.decode(packet.data)
    try {
      const wire = isBall && runtime.nodecEdgePreview(source,0.01,0.1)
      for (const [i,packet] of curves.entries()) {
        assert.equal(packet.__geo,'panda.curve')
        const curve = runtime.CommonObject.decode(packet.data)
        try {
          assert(curve instanceof runtime.NurbsCurve && curve.isValid)
          if (isBall) {
            assert(curve.degree >= 3)
            for (let j=0;j<=8;j++) {
              const index = i*48 + (j===8 ? 45 : 6*j)
              const expected = [0,1,2].map(k => wire.positions[index+k]+(wire.origin?.[k] || 0))
              const t = curve.domain[0]+(curve.domain[1]-curve.domain[0])*j/8
              assert(Math.hypot(...curve.pointAt(t).map((v,k)=>v-expected[k]))<1e-5)
            }
          } else {
            assert.deepEqual(curve.pointAtStart,lines[i].data.slice(0,3))
            assert.deepEqual(curve.pointAtEnd,lines[i].data.slice(3))
          }
        } finally { curve.delete() }
      }
    } finally { source.delete() }
  }
}

function testPNurbsEdgeSelection (runtime, run) {
  const mesh = new runtime.Mesh(), vertices = mesh.vertices(), faces = mesh.faces()
  const loop = 'f45ad217-61eb-4358-9cac-292f09b32d85', ring = 'e773b2ef-ee8b-4fc1-8b18-0e4e952d54f7'
  try {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) vertices.add(x, y, 0)
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      const i = 4 * y + x
      faces.addQuadFace(i, i + 1, i + 5, i + 4)
    }
    const grid = runtime.nodecSubDFromMesh(mesh)
    try {
      const packet = { __geo: 'panda.geometry', data: grid.encode() }
      const [points, vertexIds, vertexTags] = run('nodexformc', 'fc8ad805-2cbf-4447-b41b-50c0be591fcd', [[{ ...packet, __geo: 'panda.pnurbs' }]])
      const cage = runtime.nodecPNurbsControlPoints(grid)
      assert.deepEqual(points.map(point => point.data), cage.points)
      assert.deepEqual(vertexIds, cage.vertexIds.map(String))
      assert.deepEqual(vertexTags, cage.points.map(([x, y]) =>
        (x === 0 || x === 3 || y === 0 || y === 3) ? 'crease' : 'smooth'))
      const [lines, , , ids] = run('nodexformc', '2183c4c6-b5b3-45d2-9261-2096c9357f92', [[packet]])
      const midpoints = new Map(lines.map((line, i) => {
        const [x1, y1, , x2, y2] = line.data
        return [[(x1 + x2) / 2, (y1 + y2) / 2].join(','), Number(ids[i])]
      }))
      const edge = (x, y) => midpoints.get([x, y].join(','))
      const select = (cmd, seeds) => run('nodexformc', cmd, [[packet], seeds])[0]
      const sorted = array => array.sort((a, b) => a - b)
      const center = edge(1.5, 1)
      const row = sorted([edge(0.5, 1), center, edge(2.5, 1)])
      const across = sorted([edge(1.5, 0), center, edge(1.5, 2), edge(1.5, 3)])
      assert.deepEqual(select(loop, [center, center]), row)
      assert.deepEqual(select(ring, [center]), across)
      assert.deepEqual(select(loop, [edge(0.5, 0)]), sorted([edge(0.5, 0), edge(1.5, 0), edge(2.5, 0)]))
      const creased = run('nodexformc', 'fb6bc9e0-96f4-458f-940f-016c33b9be08', [[packet], row])[0][0]
      const [, , tags, editedIds] = run('nodexformc', '2183c4c6-b5b3-45d2-9261-2096c9357f92', [[creased]])
      assert.deepEqual(sorted(editedIds.filter((id, i) => tags[i] === 'crease, interior').map(Number)), row)
    } finally { grid.delete() }
  } finally { faces.delete(); vertices.delete(); mesh.delete() }
}

async function testResidentGeometry (runtime, manifests) {
  const { NodePackageLoader } = await import('../public/nodec/NodePackageLoader.mjs')
  const loader = new NodePackageLoader()
  for (const manifest of manifests) loader.packages.set(manifest.id, { manifest })
  const requests = []
  loader.request = async (_, manifest, url, index, signal, inputs, settings, context, geometry) => {
    requests.push(geometry?.map(resource => !!resource.archive))
    const payload = structuredClone({ ...manifest.nodes[index].execution, inputs, geometry })
    return structuredClone(await global.PandaUIPackageExecution.executeAsync(runtime, payload))
  }
  const tree = items => ({ path0: ['{0}', items] })
  const solve = (pkg, id, ...inputs) => loader.solve(pkg, id, { inputs: inputs.map(tree) })
  const cube = require('./helpers/subd-fixture.cjs')(runtime)
  const edges = cube.edges(), edge = edges.first()
  try {
    const source = { __geo: 'panda.geometry', data: cube.encode() }
    const crease = 'fb6bc9e0-96f4-458f-940f-016c33b9be08'
    const remove = 'b9a2dcf8-9edb-42d2-b0f9-fd4ffb87ae85'
    const assertEdge = (packet, expected) => {
      const reopened = runtime.CommonObject.decode(JSON.parse(JSON.stringify(packet.data)))
      assert(reopened instanceof runtime.PNurbs)
      const all = reopened.edges(), found = all.get(edge.id)
      try { assert.equal(found.isCrease, expected) } finally { found.delete(); all.delete(); reopened.delete() }
    }
    const first = await solve('nodexformc', crease, [source], [edge.id])
    assert.deepEqual(first.runtimeMessages.errors, [])
    const creased = first.outputs[0].path0[1][0]
    assertEdge(creased, true)
    const node = manifests.find(m => m.id === 'nodexformc').nodes.find(n => n.id === remove)
    const second = global.PandaUIPackageExecution.execute(runtime, { ...node.execution, inputs: [[creased], [edge.id]].map(tree) })
    assert.deepEqual(second.runtimeMessages.errors, [])
    assertEdge(second.outputs[0].path0[1][0], false)
    assertEdge(source, false)
    const invalid = await solve('nodexformc', crease, [source], [edge.id, 999999])
    assert(invalid.runtimeMessages.errors.length > 0)
    assert.deepEqual(invalid.outputs[0].path0[1], [null])
    assert.deepEqual(requests.splice(0), [[true], [false]])
    const loop = 'f45ad217-61eb-4358-9cac-292f09b32d85', ring = 'e773b2ef-ee8b-4fc1-8b18-0e4e952d54f7'
    const atCorner = await solve('nodexformc', loop, [source], [edge.id])
    assert.deepEqual(atCorner.outputs[0].path0[1], [edge.id])
    const aroundCube = await solve('nodexformc', ring, [source], [edge.id])
    const ringIds = aroundCube.outputs[0].path0[1]
    assert.equal(new Set(ringIds).size, 4)
    assert.deepEqual((await solve('nodexformc', ring, [source], ringIds)).outputs[0].path0[1], ringIds)
    const stale = await solve('nodexformc', ring, [source], [edge.id, 999999])
    assert.match(stale.runtimeMessages.errors.join(' '), /invalid PNurbs edge ID/)
    assert(Object.values(stale.outputs[0]).every(tuple => tuple[1].every(value => value == null)))
    requests.length = 0
  } finally { edge.delete(); edges.delete(); cube.delete() }
  const mesh = new runtime.Mesh()
  const vertices = mesh.vertices(), faces = mesh.faces()
  try {
    vertices.add(0, 0, 0); vertices.add(3, 0, 0); vertices.add(0, 4, 0)
    faces.addTriFace(0, 1, 2)
    const packet = { __geo: 'panda.mesh', data: mesh.encode(), vertexColors: [[10,20,30,255]] }
    const area = async () => (await solve('nodemeshc', 'bd02ca11-f570-45d4-932c-3c7469902267', [packet])).outputs[0].path0[1][0]
    assert.equal(await area(), 6)
    assert.equal(await area(), 6)
    assert.deepEqual(requests.splice(0), [[true], [false]])
    packet.pickTransform = [2,0,0,0,0,2,0,0,0,0,2,0,0,0,0,1]
    assert.equal(await area(), 24)
    packet.vertexColors[0][0] = 256
    await assert.rejects(area(), /RGBA channel/)
    packet.vertexColors[0][0] = 10
    runtime.nodecTrimGeometry(true)
    assert.equal(await area(), 24)
    assert.deepEqual(requests.slice(-2), [[false], [true]])

    const list = '59daf374-bc21-4a5e-8282-5504fb7ae9ae'
    const values = Array(9900).fill(packet)
    const before = requests.length
    const selected = await solve('nodemathc', list, values, [-1], [true])
    assert.equal(selected.outputs[0].path0[1][0], packet)
    assert.equal(requests.length, before)
    const complex = await solve('nodemathc', list, [null,packet], [1,0,2], [false])
    assert.deepEqual(complex.outputs[0].path0[1], [packet,null,null])
    assert(complex.runtimeMessages.warnings.includes('Supplied index too high.'))
    console.log('PASS resident geometry, transformed mesh, attribute invalidation, eviction recovery and List Item references')
  } finally { faces.delete(); vertices.delete(); mesh.delete(); loader.dispose() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
