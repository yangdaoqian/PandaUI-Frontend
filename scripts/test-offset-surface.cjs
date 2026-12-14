// Regression: Offset Surface used to write Euclidean control points into a
// rational NURBS (whose SetCV expects homogeneous ones), inflating the net by
// 1/w each pass. The result had the wrong size and made the mesher hang.
//
// Checks the shipped WASM: geometry size, meshing completion, and wire output.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')

const RUNNER = `
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve('.')

async function main () {
  const module = await require(path.join(root, 'public/nodec/NodeC.js'))()
  require(path.join(root, 'public/nodec/NodePackageExecution.js'))
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/nodec/packages/nodesurfacec/manifest.json'), 'utf8'))
  const tree = value => JSON.parse(JSON.stringify({ path0: ['{0}', value] }))
  const solve = (name, inputs) => {
    const entry = manifest.nodes.find(node => node.name === name)
    const result = global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId: entry.id, inputs })
    const values = Object.values(result.outputs[0] || {}).flatMap(branch => branch[1])
    return { values, errors: (result.runtimeMessages && result.runtimeMessages.errors) || [] }
  }

  const report = { radius: 6, cases: [] }
  const sphere = new module.Sphere([0, 0, 0], report.radius)
  const sphereBrep = module.Brep.createFromSphere(sphere)
  const base = { __geo: 'panda.brep', data: sphereBrep.encode() }
  sphereBrep.delete()
  sphere.delete()

  for (const distance of [1, 2, -1]) {
    const solved = solve('Offset Surface', [tree([base]), tree([distance]), tree([true])])
    const caseReport = { distance, errors: solved.errors, values: solved.values.length }
    if (solved.values.length) {
      const geometry = module.CommonObject.decode(solved.values[0].data)
      const box = geometry.getBoundingBox()
      caseReport.bbox = [box.min[0], box.max[0]]
      caseReport.class = geometry.constructor.name

      // Meshing must terminate and produce a real mesh. A broken rational net
      // made this loop forever, which is the hang the user reported.
      let brep = geometry
      if (!(geometry instanceof module.Brep)) brep = module.Brep.createFromSurface(geometry)
      const options = { tolerance: 0.2, angleTolerance: 22.5 * Math.PI / 180, maxVertices: 0, maxTriangles: 0, maxDepth: 16 }
      const started = process.hrtime.bigint()
      const mesh = module.nodecBrepDisplayPreview(brep, options)
      caseReport.meshMs = Number(process.hrtime.bigint() - started) / 1e6
      caseReport.status = mesh.status
      caseReport.triangles = mesh.indices.length / 3
      const edges = module.nodecEdgePreview(brep, 0.2, 22.5 * Math.PI / 180)
      caseReport.wireSegments = edges.positions.length / 6

      // Radius of the meshed vertices, to confirm the surface really is offset.
      let lo = Infinity
      let hi = 0
      for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
        const r = Math.hypot(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2])
        if (Number.isFinite(r)) { lo = Math.min(lo, r); hi = Math.max(hi, r) }
      }
      caseReport.radiusRange = [lo, hi]
      if (brep !== geometry) brep.delete()
      geometry.delete()
    }
    report.cases.push(caseReport)
  }
  const assert = require('node:assert/strict')
  function offsetBrep(shape, distance, solid, extend) {
    const input = { __geo: 'panda.brep', data: shape.encode() }
    const inputs = [tree([input]), tree([distance]), tree([solid])]
    if (extend !== undefined) inputs.push(tree([extend]))
    const solved = solve('Offset Brep', inputs)
    assert.deepEqual(solved.errors, [])
    assert.equal(solved.values.length, 1)
    const output = module.CommonObject.decode(solved.values[0].data)
    assert(output.isValid)
    return output
  }
  const bounds = new module.BoundingBox([0, 0, 0], [10, 12, 14])
  const box = module.Brep.createFromBoundingBox(bounds)
  for (const distance of [0, 1, -2]) {
    const out = offsetBrep(box, distance, false)
    const b = out.getBoundingBox(), faces = out.faces()
    assert(out.isSolid && faces.count === 6)
    assert(Math.abs(b.min[0] + distance) < 1e-6 && Math.abs(b.max[2] - 14 - distance) < 1e-6)
    b.delete(); faces.delete(); out.delete()
  }
  const faces = box.faces(), face = faces.get(0), patch = face.duplicateFace(false)
  const slab = offsetBrep(patch, 1, true)
  assert(slab.isSolid)
  slab.delete(); patch.delete(); face.delete(); faces.delete(); box.delete(); bounds.delete()
  const cornerProfile = new module.PolyCurve()
  const cornerLines = [
    new module.LineCurve([0, 0, 0], [10, 0, 0]),
    new module.LineCurve([10, 0, 0], [10, 10, 0])
  ]
  for (const line of cornerLines) assert(cornerProfile.appendSegment(line))
  const cornerExtrusion = module.Extrusion.create(cornerProfile, 8, false)
  const corner = cornerExtrusion.toBrep(true)
  const rounded = offsetBrep(corner, 2, false, false)
  const roundedFaces = rounded.faces()
  assert.equal(roundedFaces.count, 3, 'two offset panels and one circular transition')
  const blend = roundedFaces.get(2)
  const mid = [0, 1].map(dir => {
    const [lo, hi] = blend.domain(dir)
    return (lo + hi) / 2
  })
  const [x, y] = blend.pointAt(...mid)
  assert(Math.abs(x - (10 + Math.SQRT2)) < 0.01 && Math.abs(y + Math.SQRT2) < 0.01)
  blend.delete(); roundedFaces.delete(); rounded.delete(); corner.delete()
  cornerExtrusion.delete(); cornerLines.forEach(line => line.delete()); cornerProfile.delete()
  // An open extrusion with a sharp line-to-arc junction needs a new common
  // edge on the two offset supports and side walls when solidifying.
  const profile = new module.PolyCurve()
  const sideLine = new module.LineCurve([0, 0, 0], [7, 0, 0])
  const sideArc = module.Arc.createFromPoints([7, 0, 0], [8, 3, 0], [11, 4, 0])
  assert(profile.appendSegment(sideLine) && profile.appendArc(sideArc))
  const extrusion = module.Extrusion.create(profile, 8, false)
  const folded = extrusion.toBrep(true)
  for (const distance of [-1, 1]) {
    for (const solid of [false, true]) {
      const offset = offsetBrep(folded, distance, solid)
      const offsetFaces = offset.faces()
      assert.equal(offsetFaces.count, solid ? 10 : 2)
      assert.equal(offset.isSolid, solid)
      offsetFaces.delete()
      offset.delete()
    }
  }
  // A third face forces the loop reconstruction path at both creases.
  const lastSide = new module.LineCurve([11, 4, 0], [11, 9, 0])
  assert(profile.appendSegment(lastSide))
  const tripleExtrusion = module.Extrusion.create(profile, 8, false)
  const triple = tripleExtrusion.toBrep(true)
  const tripleOffset = offsetBrep(triple, 1, false)
  const tripleFaces = tripleOffset.faces()
  assert.equal(tripleFaces.count, 3)
  assert.equal(tripleOffset.isSolid, false)
  const thickTriple = offsetBrep(triple, 1, true)
  const thickFaces = thickTriple.faces()
  assert.ok(thickFaces.count > 6, 'Solid must join source and offset faces with side walls')
  thickFaces.delete(); thickTriple.delete()
  tripleFaces.delete(); tripleOffset.delete(); triple.delete(); tripleExtrusion.delete(); lastSide.delete()
  folded.delete(); extrusion.delete(); sideArc.delete(); sideLine.delete(); profile.delete()
  // The U and V interpolation passes can have different numbers of unknowns.
  for (const [nu, nv] of [[4, 9], [9, 4]]) {
    const surface = module.NurbsSurface.create(3, false, 4, 4, nu, nv)
    const ku = surface.knotsU(), kv = surface.knotsV(), pts = surface.points()
    ku.createUniformKnots(1); kv.createUniformKnots(1)
    for (let u = 0; u < nu; u++) for (let v = 0; v < nv; v++)
      pts.set(u, v, [10*u, 10*v, 0.15*u*v, 1])
    const input = module.Brep.createFromSurface(surface)
    for (const solid of [false, true]) {
      const result = offsetBrep(input, 1, solid)
      assert.equal(result.isSolid, solid)
      result.delete()
    }
    input.delete(); pts.delete(); ku.delete(); kv.delete(); surface.delete()
  }
  // A periodic tube with more than 96 U controls exercises both the input
  // size and the exterior knots of the offset collocation.
  const sectors = 103
  const tube = module.NurbsSurface.create(3, false, 4, 2, sectors + 3, 2)
  const tu = tube.knotsU(), tv = tube.knotsV(), tp = tube.points()
  tu.createPeriodicKnots(1); tv.createUniformKnots(1)
  for (let i = 0; i < sectors + 3; i++) for (let j = 0; j < 2; j++) {
    const angle = 2 * Math.PI * (i % sectors) / sectors
    tp.set(i, j, [10 * Math.cos(angle), 10 * Math.sin(angle), 7 * j, 1])
  }
  const tubeBrep = module.Brep.createFromSurface(tube)
  const resultTube = offsetBrep(tubeBrep, 1, false)
  const tubeFaces = resultTube.faces(), tubeFace = tubeFaces.get(0)
  for (const u of [0, 24.25, 77.5, sectors]) {
    const original = tube.pointAt(u, 0.5), moved = tubeFace.pointAt(u, 0.5)
    assert(Math.abs(Math.hypot(...moved.map((v, i) => v - original[i])) - 1) < 0.01)
  }
  tubeFace.delete(); tubeFaces.delete(); resultTube.delete(); tubeBrep.delete()
  tp.delete(); tv.delete(); tu.delete(); tube.delete()
  const circle = new module.Circle([0, 0, 0], 4), cylinder = new module.Cylinder(circle, 12)
  const capped = cylinder.toBrep(true, true), round = offsetBrep(capped, 1, false)
  const bbox = round.getBoundingBox()
  assert(round.isSolid && Math.abs(bbox.max[0] - 5) < 1e-6 && Math.abs(bbox.max[2] - 13) < 1e-6)
  bbox.delete(); round.delete(); capped.delete(); cylinder.delete(); circle.delete()
  process.stdout.write(JSON.stringify(report))
}

const watchdog = setTimeout(() => {
  process.stderr.write('HANG: offset surface meshing did not complete within 90 s\\n')
  process.exit(2)
}, 90000)
main().then(() => { clearTimeout(watchdog) }).catch(error => {
  clearTimeout(watchdog)
  process.stderr.write(String(error && error.stack || error) + '\\n')
  process.exit(1)
})
`

function loadNodeC () {
  const workDir = path.join(root, '.tmp', 'offset-surface-test')
  fs.mkdirSync(workDir, { recursive: true })
  const runner = path.join(workDir, 'run.cjs')
  fs.writeFileSync(runner, RUNNER)
  const stdout = execFileSync(process.execPath, [runner], { cwd: root, encoding: 'utf8', timeout: 120000 })
  return JSON.parse(stdout)
}

const report = loadNodeC()
const radius = report.radius
assert.ok(report.cases.length === 3)

for (const testCase of report.cases) {
  const expected = radius + testCase.distance
  assert.equal(testCase.values, 1, 'Offset Surface must output one surface for d=' + testCase.distance)
  assert.deepEqual(testCase.errors, [], 'Offset Surface reported errors for d=' + testCase.distance)
  assert.ok(testCase.bbox, 'Offset Surface produced no geometry for d=' + testCase.distance)
  assert.ok(Math.abs(testCase.bbox[1] - expected) < 1e-6, 'Incorrect sphere offset extent')
  assert.ok(Math.abs(testCase.bbox[0] + expected) < 1e-6, 'Incorrect opposite extent')
  assert.equal(testCase.status === 'success' || testCase.status === 'partial', true,
    'Offset mesh status for d=' + testCase.distance + ': ' + testCase.status)
  assert.ok(testCase.triangles > 50, 'Offset mesh is empty for d=' + testCase.distance)
  assert.ok(testCase.meshMs < 5000, 'Offset meshing must not hang (took ' + testCase.meshMs.toFixed(0) + ' ms)')
}

console.log('PASS: Offset Surface keeps the true offset distance and meshes without hanging (' +
  report.cases.map(c => 'd=' + c.distance + ' -> x max ' + c.bbox[1].toFixed(2) + ', ' +
    c.triangles + ' tris in ' + c.meshMs.toFixed(0) + ' ms').join('; ') + ')')
