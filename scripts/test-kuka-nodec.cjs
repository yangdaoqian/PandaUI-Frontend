const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
// Owned synthetic geometry for portable tests; never substitute it in production.
function meshResourceFixture (name) {
  let count = name.startsWith('KR') ? 7 : name.startsWith('LBR') ? 8 : 1
  if (name === 'LINKL1500Param') count = 7
  if (name === 'TTDKP400') count = 4
  if (name === 'TTGlobalRobots') count = 2
  return JSON.stringify(Array.from({ length: count }, (_, i) => ({
    name: 'Fixture part ' + i,
    position: { XAxis: { X: 1, Y: 0, Z: 0 }, YAxis: { X: 0, Y: 1, Z: 0 }, Origin: { X: 0, Y: 0, Z: 0 } },
    lowresmeshes: [{
      verticesX: [0, 10, 0, 0], verticesY: [0, 0, 10, 0], verticesZ: [0, 0, 0, 10],
      normalsX: [1, 1, 1, 1], normalsY: [0, 0, 0, 0], normalsZ: [0, 0, 0, 0],
      facesA: [0, 0, 0, 1], facesB: [2, 1, 3, 2], facesC: [1, 3, 2, 3], facesD: [1, 3, 2, 3],
      colorA: 255, colorR: 255, colorG: 57, colorB: 0
    }]
  })))
}
async function run () {
  const root = path.resolve(__dirname, '..')
  const module = await require(path.join(root, 'public/nodec/NodeC.js'))()
  require(path.join(root, 'public/nodec/NodePackageExecution.js'))
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/nodec/packages/kukanodec/manifest.json')))
  const node = guid => manifest.nodes.find(n => n.id === guid)
  const tree = (items, path = '{0}') => ({ path0: [path, items] })
  const values = tree => Object.values(tree).flatMap(tuple => tuple[1])
  const fetched = []
  const real = process.argv.includes('--real-resources')
  const readResource = name => real ? fs.readFileSync(path.join(root, 'public/editor/plugins/data/kuka-resources', name + '.json'), 'utf8') : meshResourceFixture(name)
  const solve = (guid, inputs = []) => {
    const definition = node(guid)
    assert(definition, guid)
    const payload = { version: 1, operation: 'kuka.solve', nodeId: guid, inputs: definition.inputs.map((_, i) => inputs[i] === undefined ? null : inputs[i]) }
    let result
    for (;;) {
      try { result = global.PandaUIPackageExecution.execute(module, payload); break } catch (error) {
        if (error.code !== 'KUKA_RESOURCE_REQUIRED') throw error
        for (const name of error.resources) { module.nodecSetKukaMeshResource(name, readResource(name)); fetched.push(name) }
      }
    }
    console.log(definition.nickname, result.outputs.map(o => values(o).length), result.runtimeMessages.errors)
    return result
  }
  const axisId = '2e389289-4ccb-4f4a-9ee3-71dc7f62ee25'
  const robotId = 'e5cdd0b7-c305-4333-ada3-0f7a90f5c94d'
  const extractId = '2d82c43a-32d2-4846-9b23-34db85853ea5'
  const coreId = '944339be-e143-491a-acab-b1ad6c53d8d6'
  const analysisId = '038498ff-17b9-4207-9bbb-9095ecc8bf66'
  const robot = solve(robotId)
  assert.equal(values(robot.outputs[0]).length, 1)
  assert(values(robot.outputs[0])[0].__kuka)
  const axis = solve(axisId, [tree([0, 20], '{2;3}')])
  assert.equal(values(axis.outputs[0]).length, 2)
  assert.equal(axis.outputs[0].path0[0], '{2;3}')
  const extracted = solve(extractId, [axis.outputs[0]])
  assert.deepEqual(extracted.runtimeMessages.errors, [])
  const axes = Object.values(extracted.outputs[1]).map(t => t[1])
  assert.equal(axes.length, 2)
  assert.deepEqual(axes[0].slice(0, 6), [0, -90, 90, 0, 0, 0])
  assert.equal(axes[1][0], 20)
  const tool = solve('59376802-7b01-41ba-80ba-65322f26123e')
  assert(values(tool.outputs[0])[0].__kuka)
  const single = solve(axisId)
  const core = solve(coreId, [tree([0.5]), single.outputs[0], tool.outputs[0], robot.outputs[0]])
  assert.deepEqual(core.runtimeMessages.errors, [])
  assert(values(core.outputs[3])[0].__kuka)
  const analysis = solve(analysisId, [core.outputs[3]])
  assert.deepEqual(analysis.runtimeMessages.errors, [])
  assert(values(analysis.outputs[0]).length >= 6, 'Analysis keeps every joint value')
  assert.equal(typeof values(analysis.outputs[9])[0], 'string')
  assert(values(analysis.outputs[9])[0].length > 0, 'Generated KRL is available in the output')
  assert(values(core.outputs[0]).length >= 8, 'Core emits real robot and tool meshes')
  assert(!core.runtimeMessages.warnings.some(m => /Kinematic model only|mesh resource/.test(m)))
  assert(values(core.outputs[0]).every(m => m.preview?.positions.length && m.preview?.indices.length), 'Every display mesh has vertices and faces')
  assert.equal(values(analysis.outputs[1]).length, 0, 'Unenabled path collision checks must not become zero-filled clearance results')
  assert(core.runtimeMessages.remarks.some(m => /Path-wide collision checking is disabled/.test(m)))
  const mesh = new module.Mesh()
  let archive
  try {
    const vertices = mesh.vertices(), faces = mesh.faces()
    try {
      vertices.add(0, 0, 0); vertices.add(10, 0, 0); vertices.add(0, 10, 0)
      faces.addTriFace(0, 1, 2)
      archive = mesh.encode()
    } finally { vertices.delete(); faces.delete() }
  } finally { mesh.delete() }
  const custom = solve('6a291b3f-3543-42dd-a1f5-abf9cc9684f3', [tree([{ __geo: 'panda.mesh', data: archive }]), tree([6]), tree([{ __geo: 'panda.plane', data: [0, 0, 100, 1, 0, 0, 0, 1, 0] }])])
  assert(values(custom.outputs[0])[0]?.__kuka, 'Custom Tool: Plane accepts encoded native mesh')
  const displayed = solve(coreId, [tree([0.5]), single.outputs[0], custom.outputs[0], robot.outputs[0]])
  assert.deepEqual(displayed.runtimeMessages.errors, [])
  assert(values(displayed.outputs[0]).some(v => v.preview?.indices.length === 3), 'Core emits the supplied tool mesh, not an empty placeholder')
  const lightweight = solve('4737f9ba-52bf-124e-053f-3a0469886568', [tree([0.5]), single.outputs[0], tool.outputs[0], robot.outputs[0]])
  assert.deepEqual(lightweight.runtimeMessages.errors, [])
  assert.equal(values(lightweight.outputs[0]).length, 0, 'Core L keeps component polylines out of the geometry output')
  assert(Object.values(lightweight.outputs[0]).every(branch => Array.isArray(branch[1]) && branch[1].length === 0), 'Core L geometry output remains empty while previews stay available')
  assert.equal(values(lightweight.outputs[2]).length, 8, 'Core L colors are per robot/tool collection, not per mesh')
  assert(lightweight.componentPreviews.length > 0, 'Core L emits component wire preview')
  assert(lightweight.componentPreviews.every(p => p.edges.positions.length % 6 === 0 && p.color), 'Component wire colors and line segments survive transport')
  const lightweightTransforms = values(lightweight.outputs[1])
  assert.equal(lightweightTransforms.length, 10)
  for (const transform of lightweightTransforms.slice(0, 7)) assert.deepEqual(transform.data.slice(12), [0, 0, 0, 1], 'OpenNURBS transforms use a translation column')
  // get_ag_trans explicitly returns Unset for robots without AG calibration.
  // Keep those three slots; neither valid identity matrices nor dropped slots
  // would preserve the native output contract for this KR3 fixture.
  for (const transform of lightweightTransforms.slice(7)) assert.deepEqual(transform.data, Array(16).fill(-1.23432101234321e+308), 'Uncalibrated AG transforms remain Unset')
  const r2700 = solve('8c1f2286-411f-4a50-b876-8bd265794235')
  const r2700Display = solve(coreId, [tree([0.5]), single.outputs[0], tool.outputs[0], r2700.outputs[0]])
  assert.deepEqual(r2700Display.runtimeMessages.errors, [])
  assert.equal(values(r2700Display.outputs[0]).length, real ? 14 : 8, 'R2700 retains all per-part meshes plus the spindle')
  assert.equal(values(r2700Display.outputs[1]).length, values(r2700Display.outputs[0]).length, 'Each R2700 display mesh retains its material color')
  assert(!r2700Display.runtimeMessages.warnings.some(w => /mesh resource|Kinematic model only/.test(w)))
  const calibrated = solve('4737f9ba-52bf-124e-053f-3a0469886568', [tree([0.5]), single.outputs[0], tool.outputs[0], r2700.outputs[0]])
  assert.deepEqual(calibrated.runtimeMessages.errors, [])
  assert(values(calibrated.outputs[0]).every(value => ['panda.curve', 'panda.polyline'].includes(value.__geo)), 'R2700 Core L follows the curve-only C# geometry output')
  assert.equal(values(calibrated.outputs[2]).length, 8, 'Multi-mesh R2700 still has one override color per part')
  assert.equal(values(calibrated.outputs[1]).length, 10)
  for (const transform of values(calibrated.outputs[1])) {
    assert(transform.data.every(v => Number.isFinite(v) && Math.abs(v) < 1e100), 'R2700 has finite calibrated transforms')
    assert(transform.data.slice(12).every((v, i) => Math.abs(v - (i === 3 ? 1 : 0)) < 1e-12), 'Calibrated AG transforms use affine matrices within inversion roundoff')
  }
  // JSON round-trip represents the persistence/Worker restart boundary.
  const roundTrip = solve(extractId, [JSON.parse(JSON.stringify(axis.outputs[0]))])
  assert.deepEqual(roundTrip.outputs, extracted.outputs)
  // Corrupt references must fail explicitly instead of reusing an unrelated pointer.
  const bad = structuredClone(axis.outputs[0]); bad.path0[1][0].__kuka.index = 999999
  assert.throws(() => solve(extractId, [bad]), /not produced/)
  const lin = manifest.nodes.find(n => n.name === 'LINear Movement - RoboArm')
  if (lin) {
    const planes = [100, 200].map(x => ({ __geo: 'panda.plane', data: [x, 0, 300, 1, 0, 0, 0, 1, 0] }))
    const commands = solve(lin.id, [tree(planes), tree([0.2])])
    const data = solve(extractId, [commands.outputs[0]])
    assert.equal(values(data.outputs[0]).length, 2)
    assert.deepEqual(values(data.outputs[2]), [0.2, 0.2])
    assert.deepEqual(values(data.outputs[0]).map(p => p.data[0]), [100, 200])
  }
  let robots = 0
  for (const definition of manifest.nodes.filter(n => n.status === 'implemented' && n.category === 'Robots' && n.inputs.length === 0)) {
    const result = solve(definition.id)
    assert.deepEqual(result.runtimeMessages.errors, [], definition.name)
    assert(values(result.outputs[0])[0]?.__kuka, definition.name)
    robots++
  }
  module.nodecClearKukaMeshResources()
  const robotPayload = { version: 1, operation: 'kuka.solve', nodeId: robotId, inputs: [] }
  const missing = JSON.parse(module.nodecSolveKuka(JSON.stringify([{ nodeId: robotId, inputs: [] }])))
  assert.equal(missing.status, 'resource-required')
  assert.deepEqual(missing.resources, ['KR3R540'])
  const calls = []
  const options = { fetchResource: async url => {
    const name = /\/([^/]+)\.json$/.exec(url)[1]; calls.push(name)
    return new Response(readResource(name))
  } }
  const loaded = await global.PandaUIPackageExecution.executeAsync(module, robotPayload, options)
  assert(values(loaded.outputs[0])[0]?.__kuka)
  await global.PandaUIPackageExecution.executeAsync(module, robotPayload, options)
  assert.deepEqual(calls, ['KR3R540'], 'Warm solves reuse native resource cache')
  module.nodecClearKukaMeshResources()
  await assert.rejects(global.PandaUIPackageExecution.executeAsync(module, robotPayload, { fetchResource: async () => new Response('', { status: 404 }) }), /KR3R540.*HTTP 404/, 'Missing data must fail, never produce an empty robot')
  await assert.rejects(global.PandaUIPackageExecution.executeAsync(module, robotPayload, { fetchResource: async () => new Response('{}') }), /Invalid KUKA mesh resource/)
  const corrupt = JSON.parse(meshResourceFixture('KR3R540'))
  corrupt[0].lowresmeshes[0].facesA[0] = 99999
  await assert.rejects(global.PandaUIPackageExecution.executeAsync(module, robotPayload, { fetchResource: async () => new Response(JSON.stringify(corrupt)) }), /Invalid KUKA mesh resource/)
  const wrongCount = JSON.parse(meshResourceFixture('KR3R540')).slice(0, 6)
  await assert.rejects(global.PandaUIPackageExecution.executeAsync(module, robotPayload, { fetchResource: async () => new Response(JSON.stringify(wrongCount)) }), /Invalid KUKA mesh resource/)
  await global.PandaUIPackageExecution.executeAsync(module, robotPayload, options)
  const partial = JSON.parse(meshResourceFixture('KR3R540'))
  partial[3].lowresmeshes = []
  module.nodecSetKukaMeshResource('KR3R540', JSON.stringify(partial))
  const partialCore = solve(coreId, [tree([0.5]), single.outputs[0], tool.outputs[0], robot.outputs[0]])
  assert(partialCore.runtimeMessages.warnings.some(w => /KR3R540.*empty part/.test(w)))
  const partialAnalysis = solve(analysisId, [partialCore.outputs[3]])
  assert.equal(values(partialAnalysis.outputs[1]).length, 0, 'Incomplete real mesh collections cannot report collision clearance')
  if (real) {
    const files = fs.readdirSync(path.join(root, 'public/editor/plugins/data/kuka-resources')).filter(f => f.endsWith('.json'))
    for (const file of files) module.nodecSetKukaMeshResource(file.slice(0, -5), readResource(file.slice(0, -5)))
    console.log('PASS: ' + files.length + ' real mesh resource files pass native validation.')
  }
  module.nodecClearKukaMeshResources()
  fs.mkdirSync(path.join(root, '.tmp'), { recursive: true })
  fs.writeFileSync(path.join(root, '.tmp/kuka-wasm-validation.json'), JSON.stringify({ robots, axisCommands: 2, coreOutputCounts: core.outputs.map(o => values(o).length), krlLength: values(analysis.outputs[9])[0].length }, null, 2))
  console.log('PASS KUKA: native defaults, item/list/tree matching, typed command/tool/robot transport, Core -> Analysis -> KRL, JSON replay, invalid references, and ' + robots + ' robot definitions.')
}
module.exports = { meshResourceFixture }
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1 })
