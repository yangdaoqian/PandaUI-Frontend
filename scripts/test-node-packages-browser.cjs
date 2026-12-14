const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { chromium } = require('playwright')
const { meshResourceFixture } = require('./test-kuka-nodec.cjs')
async function run () {
  const root = path.resolve(__dirname, '../public')
  const packageIndex = JSON.parse(fs.readFileSync(path.join(root, 'nodec/packages/index.json')))
  const expectedCount = packageIndex.packages.reduce((count, file) => count + JSON.parse(fs.readFileSync(path.join(root, 'nodec/packages', file))).nodes.length, 0)
  const counts = new Map()
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    counts.set(pathname, (counts.get(pathname) || 0) + 1)
    const resource = /^\/editor\/plugins\/data\/kuka-resources\/([a-zA-Z0-9_]+)\.json$/.exec(pathname)
    if (resource && !process.argv.includes('--real-resources')) {
      res.setHeader('content-type', 'application/json')
      res.end(meshResourceFixture(resource[1]))
      return
    }
    if (pathname === '/test-index.json') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ schemaVersion: 1, packages: ['/missing/manifest.json', '/nodec/packages/nodecurvec/manifest.json'] }))
      return
    }
    const file = path.resolve(root, '.' + pathname)
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return }
    res.setHeader('content-type', file.endsWith('.wasm') ? 'application/wasm' : /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.json') ? 'application/json' : file.endsWith('.html') ? 'text/html' : 'text/css')
    fs.createReadStream(file).pipe(res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    // Exercise state arriving before async package discovery finishes.
    await page.addInitScript(() => { window.PandaUIBackendMode = 'local' })
    await page.goto('http://127.0.0.1:' + server.address().port + '/editor/index.html')
    await page.evaluate(async () => { await window.PandaUIEditorReady; await window.PandaUIWasmPackagesReady })
    const result = await page.evaluate(async expectedCount => {
      const api = window.PandaUIWasmPackages
      const types = api.packages.flatMap(p => p.types)
      if (types.length !== expectedCount) throw new Error('Incorrect loaded node count: ' + types.length)
      const type = types.find(t => PandaUI.nodeTypes[t].title === 'Closed')
      const node = PandaUI.createNode(type)
      graph.add(node)
      await graph.getGraphDocument().flushDirty()
      const state = node._executionState
      const warning = node._runtimeMessages?.warnings[0]
      const ports = { inputs: node.inputs.map(p => [p.name, p.type, p.access]), outputs: node.outputs.map(p => p.name) }
      const extras = ['kukanodec', 'nodemeshc'].map(packageId => {
        const plugin = api.packages.find(p => p.id === 'wasm:' + packageId)
        if (!plugin) throw new Error('Missing package ' + packageId)
        const type = plugin.types.find(t => t.endsWith(packageId === 'kukanodec' ? '944339be-e143-491a-acab-b1ad6c53d8d6' : 'bd02ca11-f570-45d4-932c-3c7469902267'))
        const instance = PandaUI.createNode(type)
        graph.add(instance)
        return { packageId, type, instance }
      })
      await graph.getGraphDocument().flushDirty()
      const extraStates = extras.map(({ packageId, type, instance }) => ({ packageId, type, path: graphcanvas.nodeMenuPath(type), inputs: instance.inputs.length, outputs: instance.outputs.length, state: instance._executionState, warning: instance._runtimeMessages?.warnings[0] }))
      const serialized = graph.serialize()
      graph.configure(serialized)
      await graph.getGraphDocument().flushDirty()
      const restored = graph._nodes.find(n => n.type === type)
      const restoreOk = restored && !restored._isMissingNode && restored.inputs.length === 1
      const extrasRestored = extras.every(({ type, instance }) => {
        const restored = graph._nodes.find(n => n.type === type)
        return restored && !restored._isMissingNode && restored.inputs.length === instance.inputs.length && restored.outputs.length === instance.outputs.length
      })
      const pluginId = PandaUI.nodeTypes[type].pandauiDefinition.pluginId
      applyPandaUINodePluginStates({ [pluginId]: { enabled: false } })
      const disabled = PandaUI.createNode(type) === null
      applyPandaUINodePluginStates({})
      await api.reload()
      const duplicateCount = api.packages.flatMap(p => p.types).length
      const { NodePackageLoader } = await import('/nodec/NodePackageLoader.mjs')
      const isolated = new NodePackageLoader()
      const mixed = await isolated.loadAll('/test-index.json')
      isolated.dispose()
      const record = api.loader.packages.get('nodecurvec')
      const cancel = new AbortController()
      const cancelled = api.loader.solve('nodecurvec', '323f3245-af49-4489-8677-7a2c73664077', { signal: cancel.signal, inputs: [null] }).then(() => 'unexpected', error => error.name)
      cancel.abort()
      const cancellation = await cancelled
      api.loader.reset()
      const recovered = await api.loader.solve('nodecurvec', '323f3245-af49-4489-8677-7a2c73664077', { inputs: [null] })
      return { count: types.length, packages: api.packages.length, state, warning, ports, restoreOk, extrasRestored, extraStates, disabled, duplicateCount, mixed, cancellation, recovered, search: !!PandaUI.searchbox_extras[type] }
    }, expectedCount)
    assert.equal(result.packages, packageIndex.packages.length)
    assert(result.extrasRestored, 'KukaNodeC and NodeMeshC survive graph restoration')
    for (const state of result.extraStates) {
      assert.equal(state.state, 'warning')
      assert.match(state.warning, state.packageId === 'nodemeshc' ? /Input parameter M failed to collect data/ : /Input parameter CMDS failed to collect data/)
    }
    assert.deepEqual(result.extraStates[0].path, ['Robotics', 'RoboArm', 'Core'])
    assert.equal(result.extraStates[0].inputs, 8)
    assert.equal(result.extraStates[0].outputs, 4)
    assert.deepEqual(result.extraStates[1].path.slice(0, 2), ['Geometry', 'Meshes'])
    assert.equal(result.state, 'warning')
    assert.match(result.warning, /Input parameter C failed to collect data/)
    assert.deepEqual(result.ports, { inputs: [['Curve', 'curve', 'item']], outputs: ['Closed', 'Periodic'] })
    assert(result.restoreOk && result.disabled && result.search)
    assert.equal(result.duplicateCount, expectedCount)
    assert.equal(result.mixed.filter(r => r.status === 'failed').length, 1)
    assert.equal(result.mixed.filter(r => r.status === 'loaded').length, 1)
    assert.equal(result.cancellation, 'AbortError')
    assert.equal(result.recovered.status, 'completed')
    const kuka = await page.evaluate(async () => {
      const api = PandaUIWasmPackages
      const types = api.packages.find(p => p.id === 'wasm:kukanodec').types
      const make = id => { const n = PandaUI.createNode(types.find(t => t.endsWith(id))); graph.add(n); return n }
      const axis = make('2e389289-4ccb-4f4a-9ee3-71dc7f62ee25')
      const extract = make('2d82c43a-32d2-4846-9b23-34db85853ea5')
      const robot = make('e5cdd0b7-c305-4333-ada3-0f7a90f5c94d')
      const tool = make('59376802-7b01-41ba-80ba-65322f26123e')
      const core = make('944339be-e143-491a-acab-b1ad6c53d8d6')
      const analysis = make('038498ff-17b9-4207-9bbb-9095ecc8bf66')
      const watch = PandaUI.createNode('basic/watch'); graph.add(watch)
      const connections = [axis.connect(0, extract, 0), axis.connect(0, core, 1), tool.connect(0, core, 2), robot.connect(0, core, 3), core.connect(3, analysis, 0), axis.connect(0, watch, 0)].every(Boolean)
      await graph.getGraphDocument().flushDirty()
      const values = (n, p) => PandaUIKernel.DataTree.from(n.getOutputData(p)).values()
      const joints = values(extract, 1), code = values(analysis, 9)
      const meshCount = values(core, 0).filter(m => m.preview?.positions?.length && m.preview?.indices?.length).length
      const messages = [axis, extract, core, analysis].map(n => n._runtimeMessages)
      const watchRows = watch._treeRows.map(r => r.text)
      const saved = JSON.parse(JSON.stringify(graph.serialize()))
      api.loader.reset()
      graph.configure(saved)
      await graph.getGraphDocument().flushDirty()
      const restored = graph._nodes.find(n => n.id === analysis.id)
      return { connections, joints, code, meshCount, messages, watchRows, restored: values(restored, 9), label: graphcanvas.nodeMenuLabel(axis.type) }
    })
    assert(kuka.connections, 'Typed KUKA ports connect in the actual editor')
    assert.deepEqual(kuka.joints.slice(0, 6), [0, -90, 90, 0, 0, 0])
    assert(kuka.code[0]?.length > 0, 'Connected Core -> Analysis produces KRL')
    assert.deepEqual(kuka.restored, kuka.code, 'KUKA graph survives JSON restore and Worker restart')
    assert(kuka.messages.every(m => !m.errors.length), JSON.stringify(kuka.messages))
    assert(kuka.meshCount >= 8, 'Core previews actual loaded robot/tool geometry')
    assert(kuka.messages.every(m => !m.warnings.some(w => /Kinematic model only/.test(w))))
    assert(kuka.watchRows.length === 2 && !kuka.watchRows.some(s => /recipe|inputs/.test(s)), 'Watch summarizes opaque commands')
    assert(!/Pending/.test(kuka.label))
    console.log('PASS KUKA browser: actual connected native AXIS/robot/tool -> Core -> Analysis/KRL, typed ports, Watch, JSON restoration and Worker restart.')
    const coreL = await page.evaluate(async () => {
      const types = PandaUIWasmPackages.packages.find(p => p.id === 'wasm:kukanodec').types
      const make = id => { const n = PandaUI.createNode(types.find(t => t.endsWith(id))); graph.add(n); return n }
      const node = make('4737f9ba-52bf-124e-053f-3a0469886568')
      const axis = make('2e389289-4ccb-4f4a-9ee3-71dc7f62ee25')
      const robot = make('8c1f2286-411f-4a50-b876-8bd265794235')
      axis.connect(0, node, 1); robot.connect(0, node, 3)
      const sync = window.PandaUISyncNativeComponentPreviews
      const events = []
      window.PandaUISyncNativeComponentPreviews = (n, previews) => {
        if (n === node) events.push(previews)
        return sync(n, previews)
      }
      try {
        await graph.flushDirty()
        const curves = PandaUIKernel.DataTree.from(node.getOutputData(0)).values()
        const colors = PandaUIKernel.DataTree.from(node.getOutputData(2)).values()
        const previews = events.find(p => p.length)
        graph.remove(node)
        return { curves: curves.filter(value => value?.__geo).length, colors: colors.length, type: node.outputs[0].type,
          previewGroups: previews?.length, segments: previews?.every(p => p.edges.positions.length >= 6 && p.color),
          removed: events.at(-1).length === 0 }
      } finally { window.PandaUISyncNativeComponentPreviews = sync }
    })
    assert(coreL.curves === 0 && coreL.colors === 8 && coreL.previewGroups > 0 && coreL.segments && coreL.removed, JSON.stringify(coreL))
    assert.equal(coreL.type, 'curve')
    console.log('PASS Core L: native path curves, per-part colors, separate component preview and removal cleanup.')
    const sliderSteps = await page.evaluate(async () => {
      const api = PandaUIWasmPackages
      const types = api.packages.find(p => p.id === 'wasm:kukanodec').types
      const results = []
      for (const type of ['widget/slider', 'widget/internal_slider', 'widget/hslider', 'widget/number', 'widget/knob']) {
        const slider = PandaUI.createNode(type)
        Object.assign(slider.properties, { min: 0, max: 1, precision: 2, step: 0.01, value: 0 })
        slider.onConfigure(); graph.add(slider)
        const axis = PandaUI.createNode(types.find(t => t.endsWith('2e389289-4ccb-4f4a-9ee3-71dc7f62ee25')))
        const extract = PandaUI.createNode(types.find(t => t.endsWith('2d82c43a-32d2-4846-9b23-34db85853ea5')))
        graph.add(axis); graph.add(extract); slider.connect(0, axis, 0); axis.connect(0, extract, 0)
        await graph.flushDirty()
        const seen = [], cancelled = []
        const execute = extract.onExecute
        let entered
        const started = new Promise(resolve => { entered = resolve })
        extract.onExecute = async function () {
          const context = this.getActiveExecutionContext()
          entered()
          await new Promise(resolve => setTimeout(resolve, 15))
          await execute.call(this)
          cancelled.push(context.signal.aborted)
          seen.push(PandaUIKernel.DataTree.from(this.getOutputData(1)).values()[0])
        }
        PandaUISyncWidgetControls(graphcanvas)
        const range = graphcanvas._widgetControls.get(slider).root.querySelector(type === 'widget/number' || type === 'widget/knob' ? 'input[aria-label="Value"]' : 'input[type=range]')
        const input = value => { range.value = value; range.dispatchEvent(new Event('input', { bubbles: true })) }
        input(0.1)
        await started
        // Multiple input events within one animation frame, including reverse
        // motion and a duplicate normalized value. A change event commits history.
        ;[0.2, 0.3, 0.3, 0.2, 0].forEach(input)
        range.dispatchEvent(new Event('change', { bubbles: true }))
        const ui = slider.properties.value
        await graph.flushDirty()
        results.push({ type, seen, cancelled, ui, remaining: graph._sliderSteps.length })
      }
      return results
    })
    for (const result of sliderSteps) {
      assert.deepEqual(result.seen, [0.1, 0], result.type + ': finish the active KUKA solve and coalesce rapid input to its final value')
      assert(result.cancelled.every(value => value === false), result.type + ': new input must not abort earlier input')
      assert.equal(result.ui, 0)
      assert.equal(result.remaining, 0)
    }
    console.log('PASS interactions: sliders, number and knob coalesce rapid/reverse input through compiled AXIS -> Extract, retain the final value/history commit and never cancel active work.')
    const menus = await page.evaluate(async () => {
      // Mixed-case adapter/plugin paths must merge with existing native paths.
      for (const type of ['Display/MenuFixture', 'Input/MenuFixture', 'Maths/MenuFixture', 'Transform/MenuFixture', 'transform/MenuFixture2']) {
        function Fixture () {}
        Fixture.title = 'Menu Fixture'
        PandaUI.registerNode(type, Fixture)
      }
      const labels = () => [...graphcanvas.menu.querySelectorAll('.pandaui-node-menu__list > button')].map(b => b.textContent)
      graphcanvas.showAddNodeMenu(100, 100, [100, 100])
      const roots = labels().filter(s => s.endsWith(' ›')).map(s => s.slice(0, -2))
      graphcanvas.showAddNodeMenu(100, 100, [100, 100], ['Display'])
      const display = labels()
      const clipping = [...graphcanvas.menu.querySelectorAll('button')].find(b => b.textContent === PandaUI.nodeTypes['display/clipping_plane'].title)
      if (!clipping) throw new Error('Clipping Plane disappeared from Display.')
      clipping.click()
      const legacyType = graph._nodes[graph._nodes.length - 1].type
      const type = PandaUIWasmPackages.packages.flatMap(p => p.types).find(t => PandaUI.nodeTypes[t].title === 'Closed')
      const path = graphcanvas.nodeMenuPath(type)
      graphcanvas.showAddNodeMenu(100, 100, [250, 100], path)
      const pendingLabel = graphcanvas.nodeMenuLabel(type)
      const pending = [...graphcanvas.menu.querySelectorAll('button')].find(b => b.textContent === pendingLabel)
      if (!pending) throw new Error('WASM node disappeared from its functional category.')
      pending.click()
      const addedType = graph._nodes[graph._nodes.length - 1].type
      graphcanvas.showNodeChooser(100, 100, [100, 100])
      const search = graphcanvas.menu.querySelector('input')
      search.value = 'geometry / curve / analysis'
      search.dispatchEvent(new Event('input'))
      const searchResults = labels()
      graphcanvas.closeMenu()
      return { roots, display, legacyType, addedType, expectedType: type, pendingLabel, path, searchResults }
    })
    assert.equal(new Set(menus.roots.map(s => s.toLowerCase())).size, menus.roots.length)
    // The unrelated robot asset plugin remains excluded; KukaNodeC supplies Robotics.
    assert(menus.roots.includes('Robotics'))
    assert.deepEqual(menus.roots.filter(name => name !== 'Robotics'), ['Panels', 'Parameters', 'Data', 'Math', 'Geometry', 'Transform', 'Display', 'Render', 'Scripting', 'AI'])
    assert(menus.display.includes('Menu Fixture'))
    assert.equal(menus.legacyType, 'display/clipping_plane')
    assert.equal(menus.addedType, menus.expectedType)
    assert.doesNotMatch(menus.pendingLabel, / · (Unavailable|Pending)$/)
    assert.deepEqual(menus.path, ['Geometry', 'Curve', 'Analysis'])
    assert(menus.searchResults.length > 0 && menus.searchResults.every(s => s.includes('Geometry / Curve / Analysis')))
    assert.equal([...counts.keys()].filter(url => url.startsWith('/api/')).length, 0, 'No backend requests')
    assert(counts.get('/nodec/NodeC.wasm') > 0, 'Creating an executable Core node lazily loads the shared runtime')
    const sharedKernelLoads = counts.get('/nodec/NodeC.wasm')
    const allNative = await page.evaluate(async () => {
      const api = PandaUIWasmPackages
      let count = 0
      for (const [id, record] of api.loader.packages) {
        if (id === 'kukanodec') continue
        for (const entry of record.manifest.nodes.filter(n => n.status === 'implemented' && n.execution.operation === 'native.solve')) {
          const result = await api.loader.solve(id, entry.id, { inputs: entry.inputs.map(() => null) })
          if (result.status !== 'completed' || result.outputs.length !== entry.outputs.length) throw Error(id + '/' + entry.name + ': native contract mismatch')
          count++
        }
      }
      const value = { path0: ['{0}', [{ __geo: 'panda.line', data: [0, 0, 0, 3, 4, 0] }]] }
      const closed = await api.loader.solve('nodecurvec', '323f3245-af49-4489-8677-7a2c73664077', { inputs: [value] })
      const kuka = api.loader.packages.get('kukanodec').manifest.nodes.find(n => n.id === '2e389289-4ccb-4f4a-9ee3-71dc7f62ee25' && n.status === 'implemented')
      if (!kuka) throw Error('Missing KUKA AXIS solver')
      const robotCommand = await api.loader.solve('kukanodec', kuka.id, { inputs: kuka.inputs.map(() => null) })
      if (robotCommand.status !== 'completed') throw Error('KUKA shared runtime solve failed')
      return { count, values: closed.outputs.map(t => Object.values(t).flatMap(b => b[1])) }
    })
    assert(allNative.count > 400, 'All newly compiled package factories execute in a real Worker')
    assert.deepEqual(allNative.values, [[false], [false]])
    assert.equal(counts.get('/nodec/NodeC.wasm'), sharedKernelLoads, 'All eight packages reuse the existing NodeWASM kernel; none loads its own NodeC/NodeBase copy')
    console.log('PASS all seven native packages: ' + allNative.count + ' real Worker factory/port checks and curve numeric output.')
    const pointPackage = await page.evaluate(async () => {
      const api = PandaUIWasmPackages
      const entries = api.loader.packages.get('nodepointc').manifest.nodes.filter(n => n.status === 'implemented')
      for (const entry of entries) {
        const result = await api.loader.solve('nodepointc', entry.id, { inputs: entry.inputs.map(() => null) })
        if (result.status !== 'completed' || result.outputs.length !== entry.outputs.length) throw Error(entry.name + ': compiled contract mismatch')
      }
      const types = api.packages.find(p => p.id === 'wasm:nodepointc').types
      const make = name => {
        const entry = entries.find(n => n.name === name)
        const n = PandaUI.createNode(types.find(t => t.endsWith(entry.id))); graph.add(n); return n
      }
      function Coordinates () { this.addOutput('X', 'number'); this.addOutput('Y', 'number'); this.addOutput('Z', 'number') }
      Coordinates.prototype.onExecute = function () { this.setOutputData(0, 3); this.setOutputData(1, 4); this.setOutputData(2, 0) }
      PandaUI.registerNode('test/PointCoordinates', Coordinates)
      const coordinates = PandaUI.createNode('test/PointCoordinates'); graph.add(coordinates)
      const construct = make('Construct Point'), deconstruct = make('Deconstruct')
      for (let i = 0; i < 3; i++) coordinates.connect(i, construct, i)
      construct.connect(0, deconstruct, 0)
      await graph.flushDirty()
      const xyz = deconstruct.outputs.map((_, i) => PandaUIKernel.DataTree.from(deconstruct.getOutputData(i)).values())
      const saved = graph.serialize(); graph.configure(saved); await graph.flushDirty()
      const restored = graph._nodes.find(n => n.id === deconstruct.id)
      return { count: entries.length, xyz, restored: restored.outputs.map((_, i) => PandaUIKernel.DataTree.from(restored.getOutputData(i)).values()) }
    })
    assert.equal(pointPackage.count, 80)
    assert.deepEqual(pointPackage.xyz, [[3], [4], [0]])
    assert.deepEqual(pointPackage.restored, pointPackage.xyz)
    console.log('PASS NodePointC browser: all 80 native factories execute through Worker; connected point graph and saved-graph restoration.')
    const division = await page.evaluate(async () => {
      const api = PandaUIWasmPackages
      const guid = '6e9c0577-ae4a-4b21-8880-0ec3daf3eb4d'
      const type = api.packages.flatMap(p => p.types).find(t => t.endsWith(guid))
      const node = PandaUI.createNode(type)
      const line = { __geo: 'panda.line', data: [0, 0, 0, 12, 0, 0] }
      const tree = values => ({ path0: ['{0}', values] })
      const output = []
      let count = 3
      node.getInputData = i => i === 0 ? tree([line]) : tree([count])
      node.setOutputData = (i, data) => { output[i] = data }
      const steps = []
      for (count of [3, 6, 2]) {
        await node.onExecute()
        steps.push(output.map(data => PandaUIKernel.DataTree.from(data).values()))
      }
      count = 1
      await node.onExecute()
      return { steps, errors: node._runtimeMessages.errors, invalid: PandaUIKernel.DataTree.from(output[0]).values(),
        pendingLabels: api.packages.flatMap(p => p.types).filter(t => /Pending/.test(graphcanvas.nodeMenuLabel(t))) }
    })
    assert.deepEqual(division.pendingLabels, [])
    for (const [i, count] of [3, 6, 2].entries()) {
      assert.deepEqual(division.steps[i].map(values => values.length), [count + 1, count + 1, count + 1, count])
      division.steps[i][0].forEach((p, j) => assert(Math.abs(p.data[0] - j * 12 / count) < 1e-6))
    }
    assert(division.errors.some(error => /larger than one/.test(error)))
    assert.deepEqual(division.invalid, [])
    console.log('PASS Divide By Deviation: real C++ in browser Worker, editor outputs on successive count changes, invalid-input cleanup; no Pending menu labels.')
    const offsets = await page.evaluate(async () => {
      const guid = '1a38d325-98de-455c-93f1-bca431bc1243'
      const api = PandaUIWasmPackages
      const type = api.packages.flatMap(pkg => pkg.types).find(type => type.endsWith(guid))
      const node = PandaUI.createNode(type)
      const legacy = node.serialize()
      legacy.inputs.pop()
      legacy.inputs[1].defaultData = legacy.inputs[2].defaultData = true
      node.configure(legacy)
      const migrated = node.inputs.map(port => [port.name, port.persistentData != null])
      const tree = value => value == null ? null : { path0: ['{0}', [value]] }
      const poly = points => ({ __geo: 'panda.polyline', data: points })
      const points = [[0, 0, 0], [10, 0, 0], [10, 10, 0]]
      const xy = { __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] }
      const solve = async (curve, distance, plane, corner) => {
        const result = await api.loader.solve('nodecurvec', guid, { inputs: [curve, distance, plane, corner].map(tree) })
        return { curves: result.outputs[0]?.path0?.[1] || [], errors: result.runtimeMessages.errors }
      }
      const styles = []
      for (let corner = 0; corner < 5; corner++) styles.push(await solve(poly(points), 1, xy, corner))
      const circle = { __geo: 'panda.circle', data: [...xy.data, 2] }
      return {
        migrated, styles, points,
        defaults: await solve(poly(points)), inset: await solve(poly(points), -1, xy),
        zero: await solve(poly(points), 0, xy),
        nonplanar: await solve(poly([...points, [0, 10, 3]])),
        closed: await solve(poly([...points, [0, 10, 0], points[0]]), -1, xy),
        circle: await solve(circle, 1, xy), collapsed: await solve(circle, -3, xy)
      }
    })
    assert.deepEqual(offsets.migrated.slice(1), [['Distance', false], ['Plane', false], ['Corners', false]])
    for (const style of offsets.styles) assert.deepEqual(style.errors, [])
    assert.deepEqual(offsets.styles.map(s => s.curves.length), [2, 1, 1, 1, 1])
    assert.deepEqual(offsets.styles[1].curves[0].data, [[0, -1, 0], [11, -1, 0], [11, 10, 0]])
    assert.deepEqual(offsets.styles[4].curves[0].data.slice(1, -1), [[10, -1, 0], [11, 0, 0]])
    assert.notDeepEqual(offsets.styles[2].curves, offsets.styles[3].curves)
    assert.equal(offsets.defaults.curves.length, 1)
    assert.deepEqual(offsets.inset.curves[0].data[1], [9, 1, 0])
    assert.deepEqual(offsets.zero.curves[0].data, offsets.points)
    assert.match(offsets.nonplanar.errors.join(' '), /plane must be provided/)
    const insetSquare = [[1, 1, 0], [9, 1, 0], [9, 9, 0], [1, 9, 0], [1, 1, 0]]
    const closedPoints = offsets.closed.curves[0].data
    assert.equal(closedPoints.length, insetSquare.length)
    closedPoints.forEach((p, i) => p.forEach((v, j) => assert(Math.abs(v - insetSquare[i][j]) < 1e-10)))
    assert.equal(offsets.circle.curves.length, 1)
    assert.match(offsets.collapsed.errors.join(' '), /offset failed/i)
    console.log('PASS Offset Curve: legacy ports, five corner styles, signed distance, circles, closed inset and plane inference in Worker.')
    const lengths = await page.evaluate(async () => {
      const api = PandaUIWasmPackages
      const guid = 'c75b62fa-0a33-4da7-a5bd-03fd0068fd93'
      const solve = input => api.loader.solve('nodecurvec', guid, { inputs: [input] })
      const line = { __geo: 'panda.line', data: [0, 0, 0, 3, 4, 0] }
      const circle = { __geo: 'panda.circle', data: [10, 20, 30, 1, 0, 0, 0, 1, 0, 2] }
      const tree = { path0: ['{2;3}', [line, circle]], path1: ['{7}', [{ __geo: 'panda.polyline', data: [[0, 0, 0], [3, 0, 0], [3, 4, 0]] }]], path2: ['{8}', []] }
      const result = await solve(tree)
      const invalid = await solve({ path0: ['{0}', [42, line]] })
      const empty = await solve({ path0: ['{0}', []] })
      // Exercise the real editor adapter and output wrapper, not just the worker.
      const type = api.packages.flatMap(p => p.types).find(t => t.endsWith(guid))
      const node = PandaUI.createNode(type)
      node.getInputData = () => tree
      const published = []
      node.setOutputData = (i, data) => { published[i] = data }
      await node.onExecute()
      const output = PandaUIKernel.DataTree.unwrap(published[0])
      function CurveFixture () { this.addOutput('Curve', 'curve') }
      CurveFixture.prototype.onExecute = function () { this.setOutputData(0, tree) }
      PandaUI.registerNode('test/LengthCurveFixture', CurveFixture)
      const source = PandaUI.createNode('test/LengthCurveFixture'), scheduled = PandaUI.createNode(type)
      graph.add(source); graph.add(scheduled); source.connect(0, scheduled, 0)
      await graph.getGraphDocument().flushDirty()
      const scheduledValues = PandaUIKernel.DataTree.from(scheduled.getOutputData(0)).values()
      const singleSource = PandaUI.createNode('test/LengthCurveFixture'), singleLength = PandaUI.createNode(type), watch = PandaUI.createNode('basic/watch')
      singleSource.onExecute = function () { this.setOutputData(0, { path0: ['{0}', [line]] }) }
      graph.add(singleSource); graph.add(singleLength); graph.add(watch)
      singleSource.connect(0, singleLength, 0); singleLength.connect(0, watch, 0)
      await graph.getGraphDocument().flushDirty()
      const watchRows = watch._treeRows
      const Watch = PandaUI.nodeTypes['basic/watch']
      const watchChecks = {
        legacy: Watch.createRows({ path: ['{0}'], datas: [5] }),
        wrapped: Watch.createRows({ _isDualData: true, display: { treeData: { path0: ['{0}', [5]] } } }),
        branches: Watch.createRows({ path0: ['{2;3}', [null, 5]], path1: ['{7}', [8]], path2: ['{8}', []] }),
        json: Watch.createRows({ title: 'example', values: [1, null] })
      }
      node.getInputData = () => undefined
      await node.onExecute()
      const cleared = PandaUIKernel.DataTree.from(published[0]).values()
      node.getActiveExecutionContext = () => ({ isCurrent: () => false })
      node.getInputData = () => tree
      const stale = await node.onExecute().then(() => 'unexpected', error => error.name)
      const staleOutput = published[0]
      const cancel = new AbortController()
      const job = api.loader.solve('nodecurvec', guid, { signal: cancel.signal, inputs: [tree] }).then(() => 'unexpected', error => error.name)
      cancel.abort()
      const cancelled = await job
      const recovered = await solve(tree)
      return { result, invalid, empty, output, scheduledValues, watchRows, watchChecks, cleared, stale, staleOutput, cancelled, recovered, label: graphcanvas.nodeMenuLabel(type) }
    })
    const branch = lengths.result.outputs[0]
    assert.equal(branch.path0[0], '{2;3}')
    assert.equal(lengths.scheduledValues.length, 3)
    assert(Math.abs(lengths.scheduledValues[0] - 5) < 1e-10)
    assert.deepEqual(lengths.watchRows.map(row => row.text), ['{0} · 1 item', '[0]: 5.000'])
    assert.deepEqual(lengths.watchChecks.legacy, lengths.watchRows)
    assert.deepEqual(lengths.watchChecks.wrapped, lengths.watchRows)
    assert.deepEqual(lengths.watchChecks.branches.map(row => row.text), ['{2}', '{2;3} · 2 items', '[0]: null', '[1]: 5.000', '{7} · 1 item', '[0]: 8.000', '{8} · 0 items'])
    assert.deepEqual(lengths.watchChecks.json.map(row => row.text), ['value: {2}', 'title: "example"', 'values: [2]', '[0]: 1.000', '[1]: null'])
    console.log('PASS Watch: connected Curve -> compiled Length -> Watch has exactly one numeric leaf; wire/legacy/wrapped trees agree, real null and empty branches remain visible, ordinary JSON unchanged.')
    assert(Math.abs(branch.path0[1][0] - 5) < 1e-10)
    assert(Math.abs(branch.path0[1][1] - 4 * Math.PI) < 1e-7)
    assert(Math.abs(branch.path1[1][0] - 7) < 1e-10)
    assert.deepEqual(branch.path2, ['{8}', []])
    assert.equal(lengths.invalid.outputs[0].path0[1][0], null)
    assert.equal(lengths.invalid.runtimeMessages.errors.length, 1)
    // An explicitly empty branch is distinct from a missing required path.
    assert.deepEqual(lengths.empty.runtimeMessages.warnings, [])
    assert.deepEqual(lengths.cleared, [])
    assert.equal(lengths.stale, 'AbortError')
    assert.equal(lengths.staleOutput, undefined)
    assert.equal(lengths.cancelled, 'AbortError')
    assert.deepEqual(lengths.recovered.outputs, lengths.result.outputs)
    assert(!lengths.label.includes('Pending'))
    assert(counts.get('/nodec/NodeC.wasm') > 0, 'Compiled solver loads NodeC only on execution')
    await page.addScriptTag({ url: '/nodec/NodeC.js' })
    const kukaMesh = await page.evaluate(async () => {
      const module = await createNodeC({ locateFile: name => '/nodec/' + name })
      const mesh = new module.Mesh()
      let archive
      try {
        const vertices = mesh.vertices(), faces = mesh.faces()
        try { vertices.add(0, 0, 0); vertices.add(10, 0, 0); vertices.add(0, 10, 0); faces.addTriFace(0, 1, 2); archive = mesh.encode() } finally { vertices.delete(); faces.delete() }
      } finally { mesh.delete() }
      const api = PandaUIWasmPackages
      const record = api.loader.packages.get('kukanodec')
      const tree = values => ({ path0: ['{0}', values] })
      const solve = (id, inputs = []) => api.loader.solve('kukanodec', id, { inputs: record.manifest.nodes.find(n => n.id === id).inputs.map((_, i) => inputs[i] ?? null) })
      const axis = await solve('2e389289-4ccb-4f4a-9ee3-71dc7f62ee25')
      const robot = await solve('e5cdd0b7-c305-4333-ada3-0f7a90f5c94d')
      const tool = await solve('6a291b3f-3543-42dd-a1f5-abf9cc9684f3', [tree([{ __geo: 'panda.mesh', data: archive }]), tree([6]), tree([{ __geo: 'panda.plane', data: [0, 0, 100, 1, 0, 0, 0, 1, 0] }])])
      const id = '944339be-e143-491a-acab-b1ad6c53d8d6'
      const core = await solve(id, [tree([0.5]), axis.outputs[0], tool.outputs[0], robot.outputs[0]])
      const node = PandaUI.createNode(api.packages.find(p => p.id === 'wasm:kukanodec').types.find(t => t.endsWith(id)))
      const display = PandaUIBuildNativeNodeOutput(node, 0, core.outputs[0]).display
      return { errors: core.runtimeMessages.errors, count: display?.buffer?.items.length, indices: display?.buffer?.items.map(item => item.preview.indexCount) }
    })
    assert.deepEqual(kukaMesh.errors, [])
    assert(kukaMesh.count > 7 && kukaMesh.indices.includes(3), 'Custom native tool mesh reaches the editor display buffer alongside robot parts')
    const archives = await page.evaluate(async () => {
      const module = await createNodeC({ locateFile: name => '/nodec/' + name })
      const parabola = new module.NurbsCurve(3, false, 3, 3)
      const points = parabola.points(), knots = parabola.knots()
      let polyline, multi
      try {
        points.set(0, [0, 0, 0, 1]); points.set(1, [0.5, 0, 0, 1]); points.set(2, [1, 1, 0, 1])
        ;[0, 0, 1, 1].forEach((value, i) => knots.set(i, value))
        polyline = new module.PolylineCurve([[0, 0, 0], [3, 0, 0], [3, 4, 0]])
        multi = polyline.toNurbsCurve()
        const curve = { __geo: 'panda.curve', data: parabola.encode() }
        const scaled = { ...curve, pickTransform: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 50, 60, 70, 1] }
        return await PandaUIWasmPackages.loader.solve('nodecurvec', 'c75b62fa-0a33-4da7-a5bd-03fd0068fd93', { inputs: [{ path0: ['{4}', [curve, scaled, { __geo: 'panda.curve', data: multi.encode() }]] }] })
      } finally { multi?.delete(); polyline?.delete(); knots.delete(); points.delete(); parabola.delete() }
    })
    const expected = Math.sqrt(5) / 2 + Math.asinh(2) / 4
    assert(Math.abs(archives.outputs[0].path0[1][0] - expected) < 1e-8)
    assert(Math.abs(archives.outputs[0].path0[1][1] - 2 * expected) < 1e-8)
    assert(Math.abs(archives.outputs[0].path0[1][2] - 7) < 1e-8)
    assert.deepEqual(archives.runtimeMessages.errors, [])
    await page.setViewportSize({ width: 1700, height: 1400 })
    const layout = await page.evaluate(async () => {
      graph.clear()
      graphcanvas.scale = 0.85; graphcanvas.offset = [0, 0]
      graphcanvas.setAppearance({ fontSize: 18, fontFamily: 'monospace' })
      graphcanvas.setEditorMode(true)
      const types = ['slider', 'text', 'number', 'combo', 'knob', 'internal_slider', 'hslider', 'button', 'toggle', 'progress', 'panel']
      const nodes = types.map((type, index) => {
        const node = graph.add(PandaUI.createNode('widget/' + type))
        node.pos = [30 + (index % 4) * 380, 65 + Math.floor(index / 4) * 410]
        node.computeSize()
        return node
      })
      PandaUISyncWidgetControls(graphcanvas)
      await document.fonts.load('20px "Sketch Material Icons"')
      await graph.flushDirty()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      PandaUISyncWidgetControls(graphcanvas)
      const checks = nodes.map(node => {
        const control = graphcanvas._widgetControls.get(node), root = control.root
        const inputs = [...root.querySelectorAll('input:not([type=range]):not([type=checkbox]):not([type=color]), select')]
        return { type: node.type, top: control.getContentTop(), slots: Math.max(node.inputs.length, node.outputs.length), error: node._widgetRenderError, overflow: root.scrollHeight - root.clientHeight,
          clipped: inputs.filter(input => {
            const css = getComputedStyle(input)
            return input.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom) + 1 < parseFloat(css.lineHeight)
          }).map(input => input.getAttribute('aria-label')) }
      })
      const sketch = PandaUI.createNode('Input/Sketch Widget'), watch = PandaUI.createNode('basic/watch')
      const offscreen = document.createElement('canvas'); offscreen.width = 900; offscreen.height = 600
      const ctx = offscreen.getContext('2d'), calls = [], fillText = ctx.fillText.bind(ctx)
      ctx.fillStyle = '#e7ecef'; ctx.fillRect(0, 0, offscreen.width, offscreen.height)
      ctx.fillText = function (text, x, y, max) { calls.push({ text, font: this.font, x, y }); return max == null ? fillText(text, x, y) : fillText(text, x, y, max) }
      sketch.pos = [20, 45]; sketch.properties.strokes = [{ tool: 'line', points: [[-0.3, -0.2], [0.3, 0.2]] }]
      watch.pos = [390, 45]; watch.updateRows({ path0: ['{0}', [152.092]] })
      graphcanvas.drawNode(ctx, sketch); graphcanvas.drawNode(ctx, watch)
      const icons = calls.filter(call => /gesture|show_chart|crop_square|radio_button|undo|redo|delete_outline|settings/.test(call.text))
      const toolbarClicks = Array.from({ length: 8 }, (_, i) => sketch.toolbarAt([10 + i * 31 + 14, sketch.toolbarTop() + 14]))
      window.layoutScreenshot = offscreen.toDataURL('image/png')
      graphcanvas.setDirty()
      return { checks, icons, toolbarClicks, toolbarTop: sketch.toolbarTop(), padTop: sketch.pad().top, watchTop: watch.contentTop(), watchRowHeight: watch._rowHeight, watchHeight: watch.size[1], renderedResult: calls.some(call => call.text === '[0]: 152.092') }
    })
    assert.equal(layout.checks.length, 11)
    for (const widget of layout.checks) {
      assert(!widget.error, widget.type + ': ' + widget.error)
      assert(widget.top >= (widget.slots ? 34 + widget.slots * 22 : 12), widget.type + ': overlaps ports')
      assert.deepEqual(widget.clipped, [], widget.type + ': input text clipped at maximum font size')
      assert(widget.overflow <= 1, widget.type + ': controls should fit without scrolling')
    }
    assert.equal(layout.icons.length, 8)
    assert(layout.icons.every(icon => icon.font.includes('Sketch Material Icons')))
    assert.deepEqual(layout.toolbarClicks, [0, 1, 2, 3, 4, 5, 6, 7])
    assert(layout.toolbarTop > 45 && layout.padTop > layout.toolbarTop + 50)
    assert(layout.watchTop > 45 && layout.watchRowHeight >= 26)
    assert(layout.watchHeight >= 180 && layout.renderedResult, 'A newly created Watch must have enough height for its values')
    const screenshots = path.resolve(__dirname, '../.tmp')
    fs.mkdirSync(screenshots, { recursive: true })
    fs.writeFileSync(path.join(screenshots, 'watch-sketch-layout.png'), Buffer.from((await page.evaluate(() => window.layoutScreenshot)).split(',')[1], 'base64'))
    await page.screenshot({ path: path.join(screenshots, 'widget-layout.png') })
    console.log('PASS layout: 11 widgets at maximum font size, unclipped fields, separated port/content areas, Sketch icon fonts and toolbar hit regions, Watch row spacing.')
    console.log('PASS Length: real C++ solver in browser Worker; line, polyline, rational circle, data-tree paths/empty branches, invalid items, editor output, stale/cancel/recovery.')
    assert.deepEqual(errors, [])
    console.log('PASS browser: offline auto-discovery, 9 packages / ' + expectedCount + ' Add Node types, KukaNodeC/NodeMeshC menu placement and graph restoration, real Worker load, unavailable warnings, ports, enable/disable, idempotent reload, failure isolation, cancellation, Worker recovery.')
    console.log('PASS menus: mixed-case categories merged, functional WASM placement, unavailable labels, normalized search, legacy node creation and stable type IDs.')
    const removal = await page.evaluate(() => {
      const entry = { id: '11111111-2222-4333-8444-555555555555', name: 'Temporary installed node', libraryName: 'Synthetic', category: 'Test', inputs: [], outputs: [{ name: 'Result', type: 'number' }] }
      const wasmBefore = Object.keys(PandaUI.nodeTypes).filter(t => t.startsWith('WASM/')).length
      registerPandaUIGhCatalog([entry])
      const type = Object.keys(PandaUI.nodeTypes).find(t => t.endsWith(entry.id))
      const node = PandaUI.createNode(type); graph.add(node)
      registerPandaUIGhCatalog([])
      const removed = !PandaUI.nodeTypes[type] && !PandaUI.searchbox_extras[type] && node._catalogUnavailable === true
      const absent = !getPandaUINodePluginCatalog().some(p => p.id === 'gh-catalog')
      let blocked = false
      try { PandaUIExecuteBackendNode({ node }) } catch (e) { blocked = /no longer installed/.test(e.message) }
      registerPandaUIGhCatalog([entry])
      const restored = !!PandaUI.nodeTypes[type] && node._catalogUnavailable === false
      graph.remove(node); registerPandaUIGhCatalog([])
      return { removed, absent, blocked, restored, wasmBefore, wasmAfter: Object.keys(PandaUI.nodeTypes).filter(t => t.startsWith('WASM/')).length }
    })
    assert(removal.removed && removal.absent && removal.blocked && removal.restored)
    assert.equal(removal.wasmBefore, expectedCount)
    assert.equal(removal.wasmAfter, expectedCount)
    console.log('PASS empty backend catalog removes old menu/search/execution registrations, supports reinstall and preserves all ' + expectedCount + ' WASM definitions.')
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
