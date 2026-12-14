// Transport contract only; geometry behavior is tested by the original C# /
// real Worker suites. JSON must not replace IEEE values inside typed data with null.
const assert = require('node:assert/strict')
require('../public/nodec/NodePackageExecution.js')
const tag = value => ({ __geo: 'panda.number', data: value })
const interval = { __geo: 'panda.interval', data: [-Infinity, Infinity] }
const meshpoint = { __geo: 'panda.meshpoint', data: [2, NaN, 0, 1, 0] }
const payload = {
  version: 1, operation: 'native.solve', nodeId: 'a78e3fbc-d199-4bd9-8df0-fc4c2743eb31',
  inputs: [{ path0: ['{0}', [NaN, Infinity, -Infinity, interval, meshpoint]] }]
}
let requests = 0
const moduleMock = { nodecSolveNative (text) {
  ++requests
  const values = JSON.parse(text)[0].inputs[0].path0[1]
  assert.deepEqual(values.slice(0, 3), [tag('NaN'), tag('Infinity'), tag('-Infinity')])
  assert.deepEqual(values[3].data, [tag('-Infinity'), tag('Infinity')])
  assert.deepEqual(values[4].data, [2, tag('NaN'), 0, 1, 0])
  return JSON.stringify({ status: 'completed', outputs: [{ path0: ['{0}', values] }], runtimeMessages: { errors: [], warnings: [], remarks: [] } })
} }
const result = global.PandaUIPackageExecution.execute(moduleMock, payload)
const values = result.outputs[0].path0[1]
assert(Number.isNaN(values[0]))
assert.equal(values[1], Infinity)
assert.equal(values[2], -Infinity)
assert.deepEqual(values[3], interval)
assert(Number.isNaN(values[4].data[1]))
assert(Number.isNaN(meshpoint.data[1]), 'Input packet must remain unchanged')
assert.equal(requests, 1)
assert.throws(() => global.PandaUIPackageExecution.execute({ nodecSolveNative () {
  return JSON.stringify({ status: 'completed', outputs: [{ path0: ['{0}', [{ __geo: 'panda.interval', data: [tag('invalid'), 0] }]] }] })
} }, payload), /Invalid native number result/)
// A display summary is not a full native meshing-parameter block. On a wire,
// preserve the established recipe reference instead of rebuilding from data.
const sourcePayload = { version: 1, operation: 'native.solve', nodeId: '00000000-0000-0000-0000-000000000001', inputs: [] }
const sourceResult = global.PandaUIPackageExecution.execute({ nodecSolveNative () {
  return JSON.stringify({ status: 'completed', outputs: [{ path0: ['{0}', [{ __geo: 'panda.meshingparameters', __kuka: { port: 0, path: '{0}', index: 0 }, data: { RefineAngle: 0.35 } }]] }] })
} }, sourcePayload)
const parameter = sourceResult.outputs[0].path0[1][0]
assert.equal(parameter.__kuka.recipe.nodeId, sourcePayload.nodeId)
global.PandaUIPackageExecution.execute({ nodecSolveNative (text) {
  const recipes = JSON.parse(text)
  assert.equal(recipes.length, 2)
  assert.equal(recipes[1].nodeId, sourcePayload.nodeId)
  assert.deepEqual(recipes[0].inputs[0].path0[1][0], { __kuka: { ref: 1, port: 0, path: '{0}', index: 0 } })
  return JSON.stringify({ status: 'completed', outputs: [] })
} }, { version: 1, operation: 'native.solve', nodeId: '00000000-0000-0000-0000-000000000002', inputs: [{ path0: ['{0}', [parameter]] }] })
console.log('PASS scalar/nested IEEE transport, input preservation, invalid-tag rejection and typed parameter recipe connections')
