// Production 3D scene -> authenticated iframe bridge -> configured shared native
// solver. Verify page runtime identity or the legacy Worker path explicitly.
// Only generated lines are imported; no backend or private model.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), http = require('node:http')
const { chromium } = require('playwright')
const repo = path.resolve(__dirname, '..')
const root = path.resolve(process.argv[2] || path.join(repo, 'dist/spa'))
const runtime = path.resolve(process.env.PANDA_NODECURVE_RUNTIME_ROOT || path.join(root, 'nodec'))
async function main () {
  const module = await require(path.join(runtime, 'NodeC.js'))()
  const linePoints = packet => {
    if(packet?.__geo==='panda.polyline')return packet.data
    assert.equal(packet?.__geo,'panda.curve','Make2D curve archive packet')
    const curve=module.CommonObject.decode(packet.data)
    try {assert(curve?.isLinear(1e-12),'Generated Make2D line remains linear');return [curve.pointAtStart,curve.pointAtEnd]} finally {curve?.delete()}
  }
  const doc = new module.File3dm()
  const layer = new module.Layer(); layer.name = 'Generated Make2D'; doc.layers().add(layer); layer.delete()
  for (const x of [0, 5]) { const curve = new module.LineCurve([x, 0, 0], [x + 2, 0, 0]); doc.objects().add(curve, null); curve.delete() }
  const bytes = Array.from(doc.toByteArray()); doc.delete()
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (url.startsWith('/api/')) { res.writeHead(503, { 'content-type': 'application/json' }); res.end('{"code":"BACKEND_UNAVAILABLE"}'); return }
    const staged = url.startsWith('/nodec/') && fs.existsSync(path.join(runtime, url.slice(7)))
    const base = staged ? runtime : root
    const file = path.resolve(base, '.' + (staged ? url.slice(6) : url === '/' ? '/index.html' : url))
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return }
    res.setHeader('content-type', ({ '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.html': 'text/html', '.css': 'text/css' })[path.extname(file)] || 'application/octet-stream')
    fs.createReadStream(file).pipe(res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
    // Poll actual native archive results outside waitForFunction: this runtime's
    // synchronous predicate would treat an async predicate's Promise as true.
    const waitLineOutputs=async predicate=>{
      const deadline=Date.now()+10000;let curves=[]
      while(Date.now()<deadline){
        const packets=await page.evaluate(()=>{
          const w=document.getElementById('editorFrame').contentWindow
          const value=w.PandaUIKernel.DataTree.unwrap(w.make2DLiveTestNode.getOutputData(0))
          return (value?.dataTreeSummary||value)?.datas||[]
        })
        curves=packets.map(linePoints)
        if(predicate(curves))return curves
        await page.waitForTimeout(50)
      }
      assert.fail('Timed out waiting for projected scene geometry: '+JSON.stringify(curves))
    }
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => requests.push(new URL(request.url()).pathname))
    page.setDefaultTimeout(60000)
    await page.addInitScript(() => { window.PandaUIBackendMode = 'local' })
    await page.route('**/api/auth/session', route => route.fulfill({ json: { user: { userId: 'make2d-fixture', username: 'Fixture', role: 'admin' }, csrfToken: 'fixture', expiresAt: Date.now() + 3600000 } }))
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.waitForFunction(() => document.getElementById('editorFrame')?.contentWindow?.PandaUIWasmPackages?.loader).catch(async error => { console.error(await page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 600) })), errors); throw error })
    await page.evaluate(() => {
      const key = Object.keys(window).find(k => k.startsWith('webpackChunk'))
      window[key].push([['make2d-scene-test'], {}, require => {
        for (const [id, factory] of Object.entries(require.m)) {
          if (!factory.toString().includes('modelDocuments()') || !factory.toString().includes('openLocalFile(')) continue
          for (const value of Object.values(require(id))) if (typeof value?.modelDocuments === 'function' && typeof value?.openLocalFile === 'function') window.make2DTestApp = value
        }
      }])
      if (!window.make2DTestApp) throw new Error('Application test hook missing')
    })
    await page.waitForFunction(() => window.make2DTestApp.getNodeC())
    const result = await page.evaluate(async bytes => {
      const app = window.make2DTestApp
      await app.openLocalFile(new File([new Uint8Array(bytes)], 'make2d-generated.3dm'), 'open')
      const pipeline = app.getDisplayPipeline(), doc = app.modelDocuments().find(doc => doc.name === 'make2d-generated.3dm')
      const roots = []
      doc.three.middleground.traverse(object => { if (object.userData?.pandauiObjectId && object.userData.importedModelObject) roots.push(object) })
      if (roots.length !== 2) { const parts = []; doc.three.middleground.traverse(object => parts.push({ type: object.type, data: object.userData })); throw new Error('Expected two original scene placements, got ' + roots.length + ', imported=' + doc.importedObjectCount + ', skipped=' + doc.skippedObjectCount + ': ' + JSON.stringify(parts).slice(0, 2500)) }
      roots[0].matrixAutoUpdate = false
      roots[0].matrix.makeTranslation(3, 4, 0)
      roots[1].visible = false
      pipeline.setSelectedObject(roots[0])
      pipeline.setCameraSettings({ projection: 'orthographic', near: 0.1, far: 100, orthographicHeight: 20, position: { x: 0, y: 0, z: 10 }, target: { x: 0, y: 0, z: 0 } })
      const captured = await pipeline.make2DSceneContext({ geometrySource: 'visible' })
      const w = document.getElementById('editorFrame').contentWindow
      await w.PandaUIWasmPackages.ready
      const plugin = w.PandaUIWasmPackages.packages.find(item => item.id === 'wasm:nodecurvec')
      const create = id => w.PandaUI.createNode(plugin.types.find(type => type.endsWith(id)))
      w.graph.clear()
      const view = create('4ac24770-e38b-4363-be38-551a3b134707')
      const drawing = create('96e40f6b-ba46-4102-bf15-ebf90471f4a0')
      drawing.properties.autoCompute = true; drawing.properties.geometrySource = 'visible'
      w.graph.add(view); w.graph.add(drawing)
      view.connect(0, drawing, 2)
      await w.graph.getGraphDocument().flushDirty()
      const extract = node => {
        let value = w.PandaUIKernel.DataTree.unwrap(node.getOutputData(0))
        if (value?.kind === 'paramRef') value = value.dataTreeSummary
        const values = value?.datas || Object.values(value || {}).filter(Array.isArray).flatMap(tuple => tuple[1] || [])
        return { values, messages: node._runtimeMessages, error: node._executionError?.message || node._executionError }
      }
      const first = extract(drawing)
      const parallel = create('3fc08088-d75d-43bc-83cc-7a654f156cb7')
      const probe = create('96e40f6b-ba46-4102-bf15-ebf90471f4a0')
      w.graph.add(parallel); w.graph.add(probe); parallel.connect(0, probe, 2)
      const serialized = w.graph.serialize()
      serialized.nodes.find(node => node.id === parallel.id).outputs = []
      serialized.nodes.find(node => node.id === view.id).title = 'Make2D Rhino View'
      w.graph.configure(serialized)
      await w.graph.getGraphDocument().flushDirty()
      const restored = w.graph._nodes.find(node => node.type === drawing.type)
      const restoredParallel = w.graph._nodes.find(node => node.id === parallel.id)
      const restoredProbe = w.graph._nodes.find(node => node.id === probe.id)
      const restoredScene = w.graph._nodes.find(node => node.id === view.id)
      const second = extract(restored)
      // Also exercise direct current-scene fallback without a View connection.
      restored.disconnectInput(2)
      restored.properties.geometrySource = 'selection'
      restored.graph.invalidateNode(restored, { propagate: true })
      await w.graph.getGraphDocument().flushDirty()
      const selected = extract(restored)
      restored.properties.autoCompute = false
      restored.graph.invalidateNode(restored, { propagate: true })
      await w.graph.getGraphDocument().flushDirty()
      const waiting = extract(restored)
      restored.getExtraMenuOptions().find(item => item.content === 'Compute Once').callback()
      await w.graph.getGraphDocument().flushDirty()
      const once = extract(restored)
      w.make2DLiveTestNode = restored
      return { geometryCount: captured.geometry.length, transform: captured.geometry[0]?.pickTransform, viewResult: extract(view), first, second, selected, waiting, once, oneShotReset: restored._make2dCompute === 0, restoredViewOutput: restoredParallel.outputs.length === 1 && restoredProbe.inputs[2].link != null, ports: [view.inputs.length, view.outputs.length, restored.inputs.length, restored.outputs.length], sceneTitle: restoredScene.title }
    }, bytes)
    assert.equal(result.geometryCount, 1)
    assert.equal(result.transform[12], 3); assert.equal(result.transform[13], 4)
    assert.deepEqual(result.ports, [2, 1, 5, 6])
    assert.match(result.sceneTitle, /Scene/)
    for (const name of ['first', 'second', 'selected', 'once']) {
      assert(!result[name].error, name + ': ' + result[name].error)
      assert.deepEqual(result[name].messages?.errors, [], name)
      assert.equal(result[name].values.length, 1, name + ': output count ' + JSON.stringify({ result: result[name], view: result.viewResult }))
      const packet = result[name].values[0]
      const curve = packet.__geo === 'panda.polyline' ? new module.PolylineCurve(packet.data) : module.CommonObject.decode(packet.data)
      try {
        for (const [actual, expected] of [[curve.pointAtStart, [3, 4, 0]], [curve.pointAtEnd, [5, 4, 0]]]) actual.forEach((v, i) => assert(Math.abs(v - expected[i]) < 1e-6, name + ': world projection ' + actual))
      } finally { curve.delete() }
    }
    assert.match(result.waiting.messages.remarks[0], /Awaiting/)
    assert(result.oneShotReset)
    assert(result.restoredViewOutput, 'Restore the missing view output before rebuilding saved connections')
    await page.evaluate(() => {
      const w = document.getElementById('editorFrame').contentWindow, node = w.make2DLiveTestNode
      w.make2DMessages = []
      w.addEventListener('message', event => { if (event.data?.type?.includes('make2d')) w.make2DMessages.push(event.data.type) })
      node.properties.autoCompute = true
      window.make2DTestApp.getDisplayPipeline().setCameraSettings({ projection: 'orthographic', position: { x: 0, y: 0, z: -10 }, target: { x: 0, y: 0, z: 0 } })
    })
    const live=(await waitLineOutputs(curves=>curves[0]?.[0]?.[1]<-3.99).catch(async error => { console.error('Live camera', await page.evaluate(() => {
      const w = document.getElementById('editorFrame').contentWindow, node = w.make2DLiveTestNode
      return JSON.stringify({ value: w.PandaUIKernel.DataTree.unwrap(node.getOutputData(0)), messages: node._runtimeMessages, events: w.make2DMessages, input: node.getInputData(2), link: node.inputs[2].link, settings: window.make2DTestApp.getDisplayPipeline().getCameraSettings() })
    })); throw error }))[0]
    assert(Math.abs(live[0][0] - 3) < 1e-6 && Math.abs(live.at(-1)[0] - 5) < 1e-6 && Math.abs(live[0][1] + 4) < 1e-6,JSON.stringify(live))
    result.liveCamera = live
    await page.evaluate(() => {
      const pipeline = window.make2DTestApp.getDisplayPipeline()
      const root = pipeline.getSelectedObjectRoot()
      root.matrix.makeTranslation(7, 4, 0)
      pipeline.setDirtyFlag(true)
    })
    await waitLineOutputs(curves=>Math.abs(curves[0]?.[0]?.[0])>6.99)
    result.liveWorldTransform = true
    await page.evaluate(async () => {
      const app = window.make2DTestApp, w = document.getElementById('editorFrame').contentWindow, node = w.make2DLiveTestNode
      app.modelDocuments()[0].three.middleground.traverse(object => { if (object.userData?.importedModelObject) object.visible = true })
      node.properties.geometrySource = 'visible'
      node.graph.invalidateNode(node, { propagate: true })
      await w.graph.getGraphDocument().flushDirty()
    })
    await page.waitForFunction(() => {
      const w = document.getElementById('editorFrame').contentWindow
      const value = w.PandaUIKernel.DataTree.unwrap(w.make2DLiveTestNode.getOutputData(1))
      return (value?.dataTreeSummary || value)?.datas?.length === 2
    })
    const multiple = await page.evaluate(() => {
      const w = document.getElementById('editorFrame').contentWindow
      const value = w.PandaUIKernel.DataTree.unwrap(w.make2DLiveTestNode.getOutputData(1))
      return { output: value?.dataTreeSummary || value }
    })
    assert.deepEqual(multiple.output.datas, [0, 1], 'Scene objects share one native list and retain distinct source indices: ' + JSON.stringify(multiple))
    // Original SetDataList grafts the iteration index for mixed item/list
    // inputs (View and tangent flags are item inputs).
    assert.deepEqual(multiple.output.path, ['{0;0}', '{0;0}'])
    result.multipleSceneIndices = multiple.output.datas
    const displayOnly = await page.evaluate(async () => {
      const app = window.make2DTestApp, pipeline = app.getDisplayPipeline()
      const w = document.getElementById('editorFrame').contentWindow, node = w.make2DLiveTestNode
      await app.openLocalFile(new File(['OFF\n4 2 0\n0 0 0\n2 0 0\n2 2 0\n0 2 0\n3 0 1 2\n3 0 2 3\n'], 'make2d-display.off'), 'import')
      let doc = app.modelDocuments().find(doc => doc.name === 'make2d-display.off')
      const roots = []; doc.three.middleground.traverse(object => { if (object.userData?.importedModelObject) roots.push(object) })
      if (roots.length !== 1) throw new Error('Display import must contain one placement')
      roots[0].matrixAutoUpdate = false; roots[0].matrix.makeTranslation(3, 4, 0)
      pipeline.setSelectedObject(roots[0])
      pipeline.setCameraSettings({ projection: 'orthographic', position: { x: 0, y: 0, z: 10 }, target: { x: 0, y: 0, z: 0 } })
      const solve = async () => {
        node.properties.autoCompute = true; node.properties.geometrySource = 'selection'
        node.graph.invalidateNode(node, { propagate: true })
        await w.graph.getGraphDocument().flushDirty()
        const values = port => { const value = w.PandaUIKernel.DataTree.unwrap(node.getOutputData(port)); return (value?.dataTreeSummary || value)?.datas || [] }
        return { curves: values(0), indices: values(1), hidden: values(3), messages: node._runtimeMessages }
      }
      const capture = await pipeline.make2DSceneContext({ geometrySource: 'selection' })
      const first = await solve()
      node.inputs[0].persistentData = { sceneObject: { documentId: doc.documentId, objectId: roots[0].userData.pandauiObjectId } }
      node.properties.geometrySource = 'inputs'
      node.graph.invalidateNode(node, { propagate: true })
      await w.graph.getGraphDocument().flushDirty()
      const connectedValue = w.PandaUIKernel.DataTree.unwrap(node.getOutputData(0))
      const connected = { curves: (connectedValue?.dataTreeSummary || connectedValue)?.datas || [], messages: node._runtimeMessages }
      node.inputs[0].persistentData = undefined
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('make2d-display-test-' + crypto.randomUUID(), { create: true })
      await app.saveLocalRenderDataFolder(doc.documentId, { directory, permissionChecked: true })
      app.removeSceneDocuments([doc.documentId])
      doc = await app.openLocalRenderDataFolder({ directory })
      let placement; doc.three.middleground.traverse(object => { if (object.userData?.importedModelObject) placement ||= object })
      if (!doc.renderOnly || !placement) throw new Error('Render-only scene restoration failed')
      pipeline.setSelectedObject(placement)
      const restored = await solve()
      window.make2DDisplayTest = { placement, doc }
      return { count: capture.geometry.length, kind: capture.geometry[0]?.__geo, positions: capture.geometry[0]?.data.positions, nativeSourceAvailable: !!placement.userData.sourceGeometryId && !!doc.importedGeometrySources?.size, first, connected, restored }
    })
    assert.equal(displayOnly.kind, 'panda.sceneMesh')
    assert.equal(displayOnly.count, 1, 'Nested scene documents must not duplicate placements')
    assert.deepEqual(displayOnly.connected.messages.errors, [])
    assert.equal(displayOnly.connected.curves.length, 4, 'Explicit scene references resolve display-only geometry through the iframe bridge')
    assert.equal(displayOnly.nativeSourceAvailable, false)
    assert.equal(Math.min(...displayOnly.positions.filter((v, i) => i % 3 === 0)), 3)
    assert.equal(Math.max(...displayOnly.positions.filter((v, i) => i % 3 === 0)), 5)
    for (const [stage, value] of Object.entries({ first: displayOnly.first, restored: displayOnly.restored })) {
      assert.deepEqual(value.messages.errors, [])
      assert.equal(value.curves.length, 4, JSON.stringify({ stage, value, positions: displayOnly.positions }))
      assert.deepEqual(value.indices, [0, 0, 0, 0])
      assert.equal(value.hidden.length, 0)
      assert(value.curves.every(curve => linePoints(curve).length === 2))
    }
    result.displayOnly = displayOnly
    await page.evaluate(() => {
      const { placement } = window.make2DDisplayTest
      let mesh; placement.traverse(object => { if (object.isMesh) mesh ||= object })
      if (!mesh) throw new Error('Missing render-only scene mesh')
      mesh.matrixAutoUpdate = false; mesh.matrix.elements[12] += 1
      window.make2DTestApp.getDisplayPipeline().setDirtyFlag(true)
    })
    await waitLineOutputs(curves=>{
      const xs=curves.flatMap(points=>points.map(point=>point[0]))
      return xs.length === 8 && Math.abs(Math.abs(xs.reduce((a, b) => a + b, 0) / xs.length) - 5) < 1e-6
    })
    result.displayOnlyChildTransformUpdated = true
    const high = module.Curve.createControlPointCurve(Array.from({ length: 7 }, (_, i) => [i / 6, 0, i === 6 ? 1 : 0]), 6)
    const highPacket = { __geo: 'panda.curve', data: high.encode() }; high.delete()
    result.derivatives = await page.evaluate(async packet => {
      const w = document.getElementById('editorFrame').contentWindow
      w.graph.clear()
      const create = (packageId, guid) => w.PandaUI.createNode(w.PandaUIWasmPackages.packages.find(item => item.id === 'wasm:' + packageId).types.find(type => type.endsWith(guid)))
      const node = create('nodecurvec', 'ab14760f-87a6-462e-b481-4a2c26a9a0d7')
      node.inputs[0].persistentData = packet; node.inputs[1].persistentData = 0.5
      const menu = title => node.getExtraMenuOptions().find(item => item.content === title)
      for (let i = 0; i < 5; i++) menu('Add Derivative Output').callback()
      const atMaximum = menu('Add Derivative Output').disabled
      const sink = create('nodepointc', '675e31bf-1775-48d7-bb8d-76b77786dd53')
      w.graph.add(node); w.graph.add(sink); node.connect(6, sink, 0)
      await w.graph.getGraphDocument().flushDirty()
      const saved = w.graph.serialize()
      w.graph.configure(saved)
      await w.graph.getGraphDocument().flushDirty()
      const restored = w.graph._nodes.find(item => item.id === node.id), consumer = w.graph._nodes.find(item => item.id === sink.id)
      const value = w.PandaUIKernel.DataTree.unwrap(consumer.getOutputData(0))
      const length = (value?.dataTreeSummary || value)?.datas?.[0]
      const labels = restored.outputs.map(port => port.name)
      const connected = consumer.inputs[0].link != null && restored.outputs.length === 7
      restored.getExtraMenuOptions().find(item => item.content === 'Remove Last Derivative Output').callback()
      const removedConnection = consumer.inputs[0].link == null
      for (let i = 0; i < 5; i++) restored.getExtraMenuOptions().find(item => item.content === 'Remove Last Derivative Output').callback()
      const atMinimum = restored.outputs.length === 1 && restored.getExtraMenuOptions().find(item => item.content === 'Remove Last Derivative Output').disabled
      const missing = saved.nodes.find(item => item.id === node.id)
      missing.outputs = []
      w.graph.configure(saved)
      await w.graph.getGraphDocument().flushDirty()
      const rebuilt = w.graph._nodes.find(item => item.id === node.id), target = w.graph._nodes.find(item => item.id === sink.id)
      w.derivativeLiveTestNode = rebuilt
      return { atMaximum, atMinimum, length, labels, connected, removedConnection, rebuiltConnection: rebuilt.outputs.length === 7 && target.inputs[0].link != null }
    }, highPacket)
    assert.equal(result.derivatives.length, 720)
    for (const key of ['atMaximum', 'atMinimum', 'connected', 'removedConnection', 'rebuiltConnection']) assert.equal(result.derivatives[key], true, key)
    assert.equal(result.derivatives.labels[6], 'Sixth derivative')
    await page.waitForFunction(() => document.querySelectorAll('.pandaui-component-preview-dot').length === 6, null, { timeout: 10000 }).catch(async error => {
      console.error('Derivative preview', errors, await page.evaluate(() => {
        const w = document.getElementById('editorFrame').contentWindow, node = w.derivativeLiveTestNode, objects = []
        for (const doc of window.make2DTestApp.getDisplayPipeline().renderDocuments()) for (const scene of [doc.three.middleground, doc.three.foreground, doc.three.background]) scene?.traverse(object => { if (object.userData?.nodeId === String(node.id)) objects.push({ type: object.type, visible: object.visible, data: object.userData, element: object.element?.outerHTML }) })
        return { count: node._nativeComponentPreviewCount, objects, labels: [...document.querySelectorAll('.pandaui-component-preview-dot')].map(element => element.outerHTML), messages: node._runtimeMessages }
      })); throw error
    })
    result.derivatives.previewLabels = await page.locator('.pandaui-component-preview-dot').allTextContents()
    assert.deepEqual(result.derivatives.previewLabels, ['1', '2', '3', '4', '5', '6'])
    await page.evaluate(() => {
      const w = document.getElementById('editorFrame').contentWindow
      window.make2DTestApp.getDisplayPipeline().setGraphNodePreviewVisibility(w.derivativeLiveTestNode.id, false)
    })
    await page.waitForFunction(() => [...document.querySelectorAll('.pandaui-component-preview-dot')].every(element => element.style.display === 'none'))
    await page.evaluate(() => {
      const w = document.getElementById('editorFrame').contentWindow, pipeline = window.make2DTestApp.getDisplayPipeline()
      pipeline.setGraphNodePreviewVisibility(w.derivativeLiveTestNode.id, true)
      pipeline.setGraphNodeSelection([w.derivativeLiveTestNode.id])
      pipeline.setDirtyFlag(true)
    })
    await page.waitForFunction(() => [...document.querySelectorAll('.pandaui-component-preview-dot')].every(element => element.style.display !== 'none' && element.style.background === 'rgb(255, 255, 0)'))
    await page.evaluate(() => document.getElementById('editorFrame').contentWindow.graph.clear())
    await page.waitForFunction(() => document.querySelectorAll('.pandaui-component-preview-dot').length === 0)
    result.derivatives.previewVisibilitySelectionAndCleanup = true
    result.execution = await page.evaluate(async () => {
      const loader = document.getElementById('editorFrame').contentWindow.PandaUIWasmPackages.loader
      if (typeof loader.getRuntime === 'function') {
        return { mode: 'page', sameSceneRuntime: await loader.getRuntime() === window.make2DTestApp.getNodeC(),
          packageWorker: loader.worker !== null, loadedPackages: loader.modules.size }
      }
      return { mode: 'worker', packageWorker: loader.worker !== null }
    })
    if (result.execution.mode === 'page') {
      assert.equal(result.execution.sameSceneRuntime, true, 'Scene and editor use the same native runtime')
      assert.equal(result.execution.packageWorker, false)
      assert(result.execution.loadedPackages > 0)
      assert(!requests.some(url => url.endsWith('/NodePackage.worker.mjs')), 'Page solver does not start a package Worker')
    } else {
      assert.equal(result.execution.packageWorker, true)
      assert(requests.some(url => url.endsWith('/NodePackage.worker.mjs')))
    }
    assert.deepEqual(errors, [])
      fs.mkdirSync(path.join(repo,'.runtime-builds'),{recursive:true})
      fs.writeFileSync(path.join(repo, '.runtime-builds/nodecurvec-make2d-scene-evidence.json'), JSON.stringify(result, null, 2) + '\n')
    console.log('PASS production 3D scene Make2D plus variable derivative outputs, saved links and 3D preview labels')
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
