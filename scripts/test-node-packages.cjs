const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
async function run () {
  const root = path.resolve(__dirname, '..')
  const runtime = path.resolve(process.env.PANDA_NODEC_RUNTIME_ROOT || path.join(root,'public/nodec'))
  const { validateManifest, packageURL, instantiatePackage } = await import(pathToFileURL(path.join(root, 'public/nodec/NodePackageProtocol.mjs')))
  const { NodePackageLoader } = await import(pathToFileURL(path.join(root, 'public/nodec/NodePackageLoader.mjs')))
  const dir = path.join(runtime, 'packages')
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')))
  const manifests = index.packages.map(file => JSON.parse(fs.readFileSync(path.join(dir, file))))
  assert.equal(manifests.length, 9)
  assert.equal(manifests.find(m => m.id === 'nodesurfacesubc').nodes.length, 76)
  assert.equal(manifests.find(m => m.id === 'nodemeshc').nodes.length, 18)
  assert(!manifests.some(m => m.id === 'nodemeshdc'), 'Algorithm library is not a node package')
  const kuka = manifests.find(m => m.id === 'kukanodec')
  assert.equal(kuka.nodes.length, 103)
  const core = kuka.nodes.find(n => n.id === '944339be-e143-491a-acab-b1ad6c53d8d6')
  assert.equal(core.inputs.length, 8)
  assert.equal(core.outputs.length, 4)
  assert(core.description.includes('collision checking.'), 'Adjacent C++ strings are joined in full')
  assert.equal(core.inputs[0].defaultExpression, 'Node_PRCNumber(0.5)')
  assert.equal(core.inputs[1].type, 'prc_commanddata')
  assert.equal(core.inputs[1].access, 'list')
  const analog = kuka.nodes.find(n => n.id === 'bb6975eb-401a-48ea-b813-33cc86583e21')
  assert.deepEqual(analog.inputs.map(p => p.type), ['integer', 'number', 'boolean'])
  assert.deepEqual(analog.inputs.map(p => p.defaultExpression), ['1', '0.0', 'false'])
  const group = kuka.nodes.find(n => n.id === '2b98a88a-bd9c-4edc-99df-d4de09283686')
  assert(group.inputs.every(p => p.optional === true), 'Native optional-port declarations are retained')
  let total = 0
  for (const file of index.packages) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, file)))
    const bytes = fs.readFileSync(path.join(dir, path.dirname(file), manifest.module))
    const api = await instantiatePackage(bytes, manifest)
    for (let i = 0; i < manifest.nodes.length; i++) assert.equal(api.panda_solve(i), manifest.nodes[i].status === 'implemented' ? 2 : 1, 'Only implemented nodes request compiled execution')
    assert.equal(api.panda_solve(manifest.nodes.length), -1)
    assert.equal(api.panda_solve(-1), -1)
    total += manifest.nodes.length
    const modified = structuredClone(manifest)
    modified.nodes[0].name += ' changed'
    await assert.rejects(instantiatePackage(bytes, modified), /does not match/)
    assert.throws(() => validateManifest({ ...manifest, abiVersion: 99 }), /ABI/)
    assert.throws(() => validateManifest({ ...manifest, nodes: [manifest.nodes[0], manifest.nodes[0]] }), /duplicate/)
    assert.throws(() => validateManifest({ ...manifest, module: '../wrong.wasm' }), /sibling/)
    await assert.rejects(instantiatePackage(new Uint8Array([1, 2, 3]), manifest))
  }
  // Current catalog: includes thirteen restored original task-capable Surface
  // identities and the additional native Offset Brep node; six historical Mesh identities remain
  // loadable but cannot run unverified replacements. Counts are availability only.
  const pnurbs = manifests.find(m => m.id === 'nodexformc').nodes.filter(n => n.category === 'PNurbs')
  assert.equal(pnurbs.filter(n => n.status === 'implemented').length, 63)
  const meshCommand = pnurbs.find(n => n.id === 'd7863bd9-cbfe-42e2-9173-1f41cd198308')
  assert.deepEqual(meshCommand.inputs.map(p => p.defaultExpression), [undefined,'Node_Integer(4)','Node_Boolean(false)','Node_Number(0.001)'])
  const insert = pnurbs.find(n => n.id === '555176d7-8baf-564f-a34b-b31268d9a5ef')
  assert.deepEqual(insert.inputs.map(p => p.access), ['item','list','item','item','item'])
  assert.equal(insert.inputs[2].defaultExpression, 'Node_Number(0.5)')
  assert.equal(insert.inputs[3].defaultExpression, 'Node_Boolean(true)')
  const subdivide = pnurbs.find(n => n.id === 'be2247a9-3dfc-54a5-a3d1-88a7587efdbd')
  assert.deepEqual(subdivide.inputs.map(p => [p.name, p.access]), [['PNurbs','item'], ['Face IDs','list'], ['Exact','item']])
  assert.equal(subdivide.inputs[2].defaultExpression, 'Node_Boolean(true)')
  const duplicateSymmetry=pnurbs.find(n=>n.id==='82952dbc-45d8-41d8-82af-b7093d4b6f03')
  assert.deepEqual(duplicateSymmetry.inputs.map(p=>p.name),['Source','Target','Root face'])
  assert.deepEqual(pnurbs.filter(n => n.status !== 'implemented').map(n => n.id), ['cd9efa8f-0084-4d52-ab13-ad88ff22dc46'])
  assert.equal(total, 891)
  assert.equal(manifests.find(m => m.id === 'nodemeshc').nodes.filter(n => n.status === 'implemented').length, 12)
  const compiledSolvers = manifests.flatMap(m => m.nodes).filter(n => n.status === 'implemented').length
  assert.equal(compiledSolvers, 802)
  const surfaceCatalog = manifests.find(m => m.id === 'nodesurfacec')
  const restoredSurfaceContracts = [
    ['20ef81e8-df15-4a0c-acf1-993a7607cafb', ['brep', 'curve'], ['item', 'item'], ['curve', 'point'], ['list', 'list']],
    ['904e4b56-484a-4814-b35f-aa4baf362117', ['brep', 'brep'], ['item', 'item'], ['curve', 'point'], ['list', 'list']],
    ['ed0742f9-6647-4d95-9dfd-9ad17080ae9c', ['brep', 'line'], ['item', 'item'], ['curve', 'point'], ['list', 'list']],
    ['4fe828e8-fa95-4cc5-9a8c-c33856ecc783', ['brep', 'plane'], ['item', 'item'], ['curve', 'point'], ['list', 'list']],
    ['d51e9b65-aa4e-4fd6-976c-cef35d421d05', ['curve'], ['list'], ['surface'], ['list']],
    ['3b1ae469-0e9b-461d-8c30-fa5a7de8b7a9', ['mesh', 'plane'], ['item', 'item'], ['curve'], ['list']],
    ['e03561f8-0e66-41d3-afde-62049f152443', ['brep', 'point', 'boolean'], ['item', 'item', 'item'], ['boolean'], ['item']],
    ['859daa86-3ab7-49cb-9eda-f2811c984070', ['brep', 'point', 'boolean'], ['list', 'item', 'item'], ['boolean', 'integer'], ['item', 'item']],
    ['4beead95-8aa2-4613-8bb9-24758a0f5c4c', ['point', 'brep'], ['item', 'item'], ['point', 'vector', 'number'], ['item', 'item', 'item']],
    ['2e205f24-9279-47b2-b414-d06dcd0b21a7', ['geometry'], ['item'], ['number', 'point'], ['item', 'item']],
    ['224f7648-5956-4b26-80d9-8d771f3dfd5d', ['geometry'], ['item'], ['number', 'point'], ['item', 'item']],
    ...['c98c1666-5f29-4bb8-aafd-bb5a708e8a95', '4b5f79e1-c2b3-4b9c-b97d-470145a3ca74'].map(id => [id, ['geometry'], ['item'], ['number', 'point', 'vector', 'vector', 'vector', 'vector', 'vector'], Array(7).fill('item')])
  ]
  for (const [id, inputTypes, inputAccess, outputTypes, outputAccess] of restoredSurfaceContracts) {
    const entry = surfaceCatalog.nodes.find(node => node.id === id)
    assert(entry, 'Original task-capable GUID is retained: ' + id)
    assert.equal(entry.status, 'implemented')
    assert.deepEqual(entry.inputs.map(port => port.type), inputTypes, entry.name)
    assert.deepEqual(entry.inputs.map(port => port.access), inputAccess, entry.name)
    assert.deepEqual(entry.outputs.map(port => port.type), outputTypes, entry.name)
    assert.deepEqual(entry.outputs.map(port => port.access), outputAccess, entry.name)
    if (inputTypes[2] === 'boolean') assert.equal(entry.inputs[2].defaultExpression, 'false', entry.name + ': original strict default')
  }
  assert(manifests.flatMap(m => m.nodes).every(n => n.status !== 'pending'), 'No node advertises a pending execution state')
  const divide = manifests.find(m => m.id === 'nodepointc').nodes.find(n => n.id === '6e9c0577-ae4a-4b21-8880-0ec3daf3eb4d')
  assert.equal(divide.status, 'implemented')
  assert.equal(divide.execution.operation, 'native.solve')
  const module = await require(path.join(runtime, 'NodeC.js'))()
  require(path.join(root, 'public/nodec/NodePackageExecution.js'))
  const pointNodes = manifests.find(m => m.id === 'nodepointc').nodes.filter(n => n.status === 'implemented')
  assert.equal(pointNodes.length, 80)
  for (const entry of pointNodes) {
    const result = global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId: entry.id, inputs: entry.inputs.map(() => null) })
    assert.equal(result.status, 'completed', entry.name + ': factory and SolveInstance must exist')
    assert.equal(result.outputs.length, entry.outputs.length, entry.name + ': compiled/catalog port agreement')
  }
  const tree = (values, path = '{0}') => ({ path0: [path, values] })
  const flatten = output => Object.values(output).flatMap(branch => branch[1])
  const nativeInputContract = (nodeId, inputs) => global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId, inputs })
  for(const type of ['mesh','brep','curve','surface',null]) {
    const value=type?{__geo:'panda.'+type,data:null}:null
    const tree=values=>({path0:['{3;2}',values]})
    const selected=nativeInputContract('59daf374-bc21-4a5e-8282-5504fb7ae9ae',[tree([value]),tree([0]),tree([false])])
    assert.deepEqual(selected.outputs,[tree([value])],'List Item output retains typed empty geometry separately from raw null')
    assert.deepEqual(selected.runtimeMessages,{errors:[],remarks:[],warnings:[]},'Selecting a null item is silent')
  }
  const sub = manifests.find(m => m.id === 'nodesurfacesubc')
  const runSub = (name, inputs) => {
    const entry = sub.nodes.find(n => n.name === name)
    const result = nativeInputContract(entry.id, entry.inputs.map((_, i) => inputs[i] ?? null))
    assert.deepEqual(result.runtimeMessages.errors, [], name)
    return result.outputs
  }
  const torus = runSub('Torus Surface', [tree([5]), tree([6])])[0]
  assert.equal(flatten(torus).length, 1)
  assert.deepEqual(runSub('Quad Grid', [torus, tree([2]), tree([3])]).map(x => flatten(x).length), Array(6).fill(6))
  assert.deepEqual(runSub('Grid Structure', [torus, tree([2]), tree([3])]).map(x => flatten(x).length), [17, 12])
  assert(flatten(runSub('Torus Surface', [tree([1]), tree([6])])[0]).every(item => item == null))
  const csv = ['A,B', 'p,q', 'x,y']
  const [headers, columns] = runSub('Read CSV', [tree(csv)])
  assert.deepEqual(flatten(headers), ['A', 'B'])
  assert.deepEqual(Object.values(columns), [['{0}', ['p','x']], ['{1}', ['q','y']]])
  assert.deepEqual(flatten(runSub('Create CSV', [headers, columns])[0]), csv)
  for (const [name, count] of [['Tetrahedron',4],['Cube',6],['Octahedron',8],['Dodecahedron',12],['Icosahedron',20]]) {
    const output = runSub('Platonic ' + name, [])[0]
    const solid = module.CommonObject.decode(flatten(output)[0].data)
    try {
      assert(solid.isValid && solid.isSolid, name)
      assert.equal(solid.faces().count, count, name)
    } finally { solid.delete() }
  }
  const cube = runSub('Platonic Cube', [])[0]
  const unfolded = flatten(runSub('Unroll Brep', [cube, tree([false])])[0])
  assert.equal(unfolded.length, 6)
  for (const item of unfolded) {
    const face = module.CommonObject.decode(item.data)
    try {
      assert(face.isValid)
      const bounds = face.getBoundingBox()
      assert(Math.max(Math.abs(bounds.min[2]), Math.abs(bounds.max[2])) < 1e-8)
    } finally { face.delete() }
  }
  const xml = '<root id="1"><item>A&amp;B</item><item>C</item></root>'
  const json = flatten(runSub('Convert XML to JSON', [tree([xml])])[0])[0]
  assert.deepEqual(JSON.parse(json), {root:{'@id':'1',item:['A&B','C']}})
  assert.equal(flatten(runSub('Convert JSON to XML', [tree([json])])[0])[0], xml)
  assert.deepEqual(runSub('Read XML by Tag', [tree([xml]), tree(['item'])]).map(flatten), [['A&B','C'],['A&amp;B','C']])
  const table = runSub('Create DataTable', [tree(['Parts']), headers, columns])[0]
  const dataset = runSub('Create DataSet', [tree(['Model']), table])[0]
  const asJson = flatten(runSub('Create JSON', [tree([false]), tree(['unused']), dataset])[0])[0]
  assert.deepEqual(JSON.parse(asJson), { Parts:[{A:'p',B:'q'}, {A:'x',B:'y'}] })
  const surfacePackage=manifests.find(m=>m.id==='nodesurfacec')
  const unsupportedAreaCircle={__geo:'panda.circle',data:[0,0,0,1,0,0,0,1,0,1]}
  for(const name of ['Region Difference','Region Intersection','Region Union']) {
    const entry=surfacePackage.nodes.find(n=>n.name===name)
    assert(entry,'Existing region consumer: '+name)
    const inputs=name==='Region Union'?[tree([unsupportedAreaCircle]),null]:[tree([unsupportedAreaCircle]),tree([unsupportedAreaCircle]),null]
    const pending=nativeInputContract(entry.id,inputs)
    assert.deepEqual(pending.runtimeMessages.errors,['Solution exception:Shared native original curve area mass-properties kernel is pending.'],name+': unported area dependency is explicit')
    assert.deepEqual(pending.runtimeMessages.warnings,[])
  }
  for (const [nodeId, kind, rest, error] of [
    ['48a9fa10-8d3c-4767-aca6-81232271f6e0', 'mesh', [tree([0])], 'Invalid cast: Mesh » Mesh'],
    ['4fe828e8-fa95-4cc5-9a8c-c33856ecc783', 'brep', [null], 'Invalid cast: Brep » Brep']
  ]) {
    const absent = nativeInputContract(nodeId, [tree([null]), ...rest])
    const empty = nativeInputContract(nodeId, [tree([{ __geo: 'panda.' + kind, data: null }]), ...rest])
    assert.equal(absent.status, 'completed')
    assert.deepEqual(absent.runtimeMessages.errors, [], 'Raw null input is silent')
    assert.equal(empty.status, 'completed')
    assert.deepEqual(empty.runtimeMessages.errors, [error], 'Typed empty geometry retains its original cast error')
  }
  const solve = inputs => global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId: divide.id, inputs })
  const line = { __geo: 'panda.line', data: [0, 0, 0, 12, 0, 0] }
  const straight = solve([tree([line]), tree([3])])
  assert.deepEqual(straight.runtimeMessages.errors, [])
  assert.deepEqual(straight.outputs.map(o => flatten(o).length), [4, 4, 4, 3])
  flatten(straight.outputs[0]).forEach((p, i) => assert(Math.abs(p.data[0] - i * 4) < 1e-6))
  flatten(straight.outputs[1]).forEach(t => assert.deepEqual(t.data, [1, 0, 0]))
  assert(flatten(straight.outputs[3]).every(d => Math.abs(d) < 1e-10))
  const circle = { __geo: 'panda.circle', data: [0, 0, 0, 1, 0, 0, 0, 1, 0, 10] }
  const circular = solve([tree([circle]), tree([8])])
  assert.deepEqual(circular.runtimeMessages.errors, [])
  assert.deepEqual(circular.outputs.map(o => flatten(o).length), [9, 9, 9, 8])
  flatten(circular.outputs[3]).forEach(d => assert(Math.abs(d - 10 * (1 - Math.cos(Math.PI / 8))) < 1e-5, 'Circle sagitta matches the analytic value'))
  const nurbs = module.NurbsCurve.create(false, 2, [[0, 0, 0], [1, 9, 0], [10, 0, 0]])
  try {
    const divided = solve([tree([{ __geo: 'panda.curve', data: nurbs.encode() }]), tree([5])])
    assert.deepEqual(divided.runtimeMessages.errors, [])
    const params = flatten(divided.outputs[2])
    assert.equal(params.length, 6)
    // Independent dense chord integration checks inverse arc length on a
    // non-uniform-speed curve rather than merely checking output counts.
    const lengths = params.slice(1).map((t1, i) => {
      let previous = nurbs.pointAt(params[i]), sum = 0
      for (let j = 1; j <= 1000; j++) {
        const next = nurbs.pointAt(params[i] + (t1 - params[i]) * j / 1000)
        sum += Math.hypot(...next.map((v, k) => v - previous[k])); previous = next
      }
      return sum
    })
    assert(Math.max(...lengths) - Math.min(...lengths) < 1e-5, 'NURBS division is length-uniform')
  } finally { nurbs.delete() }
  const branches = solve([{ path0: ['{2}', [line]], path1: ['{5}', [circle]] }, tree([4])])
  assert.deepEqual(branches.runtimeMessages.errors, [])
  assert.equal(flatten(branches.outputs[0]).length, 10)
  assert(Object.values(branches.outputs[0]).some(b => b[0].startsWith('{2')))
  assert(Object.values(branches.outputs[0]).some(b => b[0].startsWith('{5')))
  const invalid = solve([tree([line]), tree([1])])
  assert(invalid.runtimeMessages.errors.some(e => /larger than one/.test(e)))
  assert.equal(flatten(invalid.outputs[0]).length, 0)
  const missing = solve([null, tree([3])])
  assert.equal(flatten(missing.outputs[0]).length, 0)
  const point = (x, y, z) => ({ __geo: 'panda.point', data: [x, y, z] })
  const vector = (x, y, z) => ({ __geo: 'panda.vector', data: [x, y, z] })
  const plane = { __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] }
  const runPoint = (name, inputs) => {
    const entry = pointNodes.find(n => n.name === name)
    assert(entry, name)
    const result = global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId: entry.id,
      inputs: entry.inputs.map((_, i) => inputs[i] == null ? null : tree(inputs[i])) })
    assert.deepEqual(result.runtimeMessages.errors, [], name)
    return result.outputs.map(flatten)
  }
  assert.deepEqual(runPoint('Construct Point', [[1], [2], [3]])[0], [point(1, 2, 3)])
  assert.deepEqual(runPoint('Deconstruct', [[point(1, 2, 3)]]), [[1], [2], [3]])
  assert.deepEqual(runPoint('Distance', [[point(0, 0, 0)], [point(3, 4, 0)]]), [[5]])
  assert.deepEqual(runPoint('Vector XYZ', [[3], [4], [0]])[0], [vector(3, 4, 0)])
  assert.deepEqual(runPoint('Vector Length', [[vector(3, 4, 0)]]), [[5]])
  assert.deepEqual(runPoint('Dot Product', [[vector(1, 2, 3)], [vector(4, 5, 6)], [false]]), [[32]])
  assert.deepEqual(runPoint('Cross Product', [[vector(1, 0, 0)], [vector(0, 1, 0)], [false]])[0], [vector(0, 0, 1)])
  assert.deepEqual(runPoint('XY Plane', [[point(0, 0, 0)]])[0], [plane])
  const fit = runPoint('Plane Fit', [[point(0, 0, 2), point(10, 0, 2), point(0, 10, 2), point(10, 10, 2)]])
  assert(Math.abs(fit[0][0].data[2] - 2) < 1e-8 && fit[1][0] < 1e-7, 'Native plane fit')
  const yz = { __geo: 'panda.plane', data: [0, 0, 0, 0, 1, 0, 0, 0, 1] }
  assert.equal(runPoint('Plane | Plane', [[plane], [yz]])[0][0].__geo, 'panda.line')
  const closest = runPoint('Closest Point', [[point(1, 0, 0)], [point(0, 0, 0), point(10, 0, 0)]])
  assert.deepEqual(closest[0], [point(0, 0, 0)])
  assert.deepEqual(closest[2], [1])
  for (const [name, inputs] of [['Square', [[plane], [2], [2], [3]]], ['Rectangular', [[plane], [2], [4], [2], [3]]]]) {
    const grid = runPoint(name, inputs)
    assert.deepEqual(grid.map(v => v.length), [6, 12], name + ': separate cells and corner points')
    assert(grid[0].every(cell => cell.__geo === 'panda.rectangle'))
    assert(grid[1].every(p => p.__geo === 'panda.point'))
  }
  for (const name of ['Curve Frames', 'Horizontal Frames', 'Perp Frames']) {
    const frames = runPoint(name, [[line], [4]])
    assert(frames[0].length >= 4 && frames[0].every(p => p.__geo === 'panda.plane'), name)
  }
  const surface = new module.PlaneSurface(module.Plane.worldXY(), [0, 10], [0, 20])
  try {
    const input = { __geo: 'panda.surface', data: surface.encode() }
    const divided = runPoint('Divide Surface', [[input], [2], [4]])
    assert.deepEqual(divided.map(v => v.length), [15, 15, 15])
    assert(divided[0].every(p => Math.abs(p.data[2]) < 1e-8))
    assert.equal(runPoint('Surface Frames', [[input], [2], [4]])[0].length, 15)
    const population = runPoint('Populate Geometry', [[input], [8], [42], []])[0]
    assert.equal(population.length, 8)
    assert.deepEqual(runPoint('Populate Geometry', [[input], [8], [42], []])[0], population, 'Seeded population is repeatable')
  } finally { surface.delete() }
  const region = { __geo: 'panda.box', data: [...plane.data, 0, 10, 0, 20, 0, 30] }
  assert.equal(runPoint('Populate 3D', [[region], [8], [42], []])[0].length, 8)
  const rectangle = { __geo: 'panda.rectangle', data: [...plane.data, 0, 10, 0, 20] }
  assert.equal(runPoint('Populate 2D', [[rectangle], [8], [42], []])[0].length, 8)
  const solar = runPoint('Solar Incidence', [[{ __geo: 'panda.location', data: [0, 45] }], [{ __geo: 'panda.time', data: [Date.parse('2026-03-20T12:00:00Z')] }], [plane]])
  assert(solar[2][0] === true && Math.abs(Math.hypot(...solar[0][0].data) - 1) < 1e-8)
  // Encoded curves exercise the portable closest-parameter entry, not the line shortcut.
  const encodedLine = new module.LineCurve([0, 0, 0], [10, 0, 0])
  try {
    const pulled = runPoint('Pull Point', [[point(4, 3, 0)], [{ __geo: 'panda.curve', data: encodedLine.encode() }]])
    assert(Math.hypot(...pulled[0][0].data.map((x, i) => x - [4, 0, 0][i])) < 1e-6)
  } finally { encodedLine.delete() }
  console.log('PASS NodePointC: point/vector/plane/intersection/grid/curve-frame/surface/population/solar/closest-parameter numerical cases.')
  assert.throws(() => packageURL('https://other.example/test.wasm', 'http://localhost/'), /same-origin/)
  assert.throws(() => packageURL('data:text/javascript,bad', 'http://localhost/'), /same-origin/)
  let terminated = 0
  const loader = new NodePackageLoader({ workerFactory: () => ({ postMessage () {}, terminate () { terminated++ } }), timeout: 20 })
  const cancel = new AbortController()
  const pending = loader.request('load', {}, '/unused', null, cancel.signal)
  cancel.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(loader.pending.size, 0)
  await assert.rejects(loader.request('load', {}, '/unused'), /timed out/)
  assert.equal(terminated, 1)
  assert.equal(loader.pending.size, 0)
  loader.dispose()
  await assert.rejects(loader.request('load', {}, '/unused'), /disposed/)
  console.log(`PASS: ${index.packages.length} real WASM packages, ${total} nodes (${compiledSolvers} compiled solvers); thirteen restored Surface GUID/port contracts; all 80 NodePointC native factories/port contracts; Divide By Deviation line/circle/NURBS/tree/error checks; binary/manifest consistency, ABI, URLs and cancellation.`)
}
run().catch(error => { console.error(error); process.exitCode = 1 })
