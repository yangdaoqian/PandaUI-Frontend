(function (global) {
  'use strict'
  const PandaUI = global.PandaUI
  const registered = new Map()
  let states = global.PandaUINodePluginStates || {}
  let client
  let loading
  let closed = false
  let sequence = 0
  const resolutions = new Map()
  global.addEventListener('message', event => {
    if (event.source === global.parent && event.origin === global.location.origin && event.data?.type === 'pandaui-make2d-scene-changed') {
      const graph = global.graph?.getGraphDocument?.()
      for (const node of global.graph?._nodes || []) {
        if (node.constructor.pandauiDefinition?.guid === '96e40f6b-ba46-4102-bf15-ebf90471f4a0' && node.properties.autoCompute) graph?.invalidateNode(node, { propagate: true, reason: 'scene-geometry' })
      }
      return
    }
    if (event.source === global.parent && event.origin === global.location.origin && event.data?.type === 'pandaui-make2d-view-changed') {
      const graph = global.graph?.getGraphDocument?.()
      for (const node of global.graph?._nodes || []) {
        const id = node.constructor.pandauiDefinition?.guid
        if (id === '4ac24770-e38b-4363-be38-551a3b134707' || id === '96e40f6b-ba46-4102-bf15-ebf90471f4a0' && node.properties.autoCompute && !node.inputs[2]?.link) graph?.invalidateNode(node, { propagate: true, reason: 'scene-view' })
      }
      return
    }
    if (event.source !== global.parent || event.origin !== global.location.origin || !['pandaui-package-curves-result', 'pandaui-make2d-scene-result'].includes(event.data?.type)) return
    const request = resolutions.get(event.data.requestId)
    if (request) request.finish(event.data.error ? new Error(event.data.error) : null, event.data.result || event.data.inputs)
  })
  function sceneContext (options, signal) {
    if (global.parent === global) return Promise.reject(new Error('Make2D requires an open PandaUI 3D scene.'))
    return new Promise((resolve, reject) => {
      const requestId = 'make2d-scene-' + ++sequence
      const finish = (error, result) => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); resolutions.delete(requestId); error ? reject(error) : resolve(result) }
      const cancel = () => { global.parent.postMessage({ type: 'pandaui-make2d-scene-cancel', requestId }, global.location.origin); finish(new DOMException('Node cancelled.', 'AbortError')) }
      const timer = setTimeout(cancel, 30000)
      resolutions.set(requestId, { finish })
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted) { cancel(); return }
      global.parent.postMessage({ type: 'pandaui-make2d-scene', requestId, options }, global.location.origin)
    })
  }
  function inputTree (value, access) {
    value = global.PandaUIKernel.DataTree.unwrap(value)
    if (value?.kind === 'paramRef') value = value.dataTreeSummary
    if (access === 'list' && Array.isArray(value) && value.every(item => !Array.isArray(item))) {
      return { path0: ['{0}', value] }
    }
    if (Array.isArray(value?.path) && value.path.length && value.path.length === value.datas?.length &&
        value.path.every(path => path === value.path[0])) {
      const tuple = [value.path[0], value.datas]
      if (value.previews?.some(item => item != null)) tuple.push(value.previews)
      return { path0: tuple }
    }
    // Preserve empty wire branches, which are meaningful to item-access nodes.
    if (value && Object.keys(value).some(key => /^path\d+$/.test(key))) return value
    return global.PandaUIKernel.DataTree.from(value).toWire()
  }
  function resolveInputs (inputs, signal, allowMesh = false, allowSceneDisplay = false) {
    const reference = value => { if (value?.kind === 'structRef') value = value.data; return value && !value.__geo && (value.sceneObject || value.kind === 'sceneReference' || value.kind === 'geometryRef') }
    if (!inputs.some(tree => tree && Object.values(tree).some(tuple => tuple[1]?.some(reference)))) return Promise.resolve(inputs)
    if (global.parent === global) return Promise.reject(new Error('Scene geometry requires an open PandaUI document.'))
    return new Promise((resolve, reject) => {
      const requestId = 'package-curves-' + ++sequence
      const finish = (error, result) => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); resolutions.delete(requestId); error ? reject(error) : resolve(result) }
      const cancel = () => { global.parent.postMessage({ type: 'pandaui-package-curves-cancel', requestId }, global.location.origin); finish(new DOMException('Node cancelled.', 'AbortError')) }
      const timer = setTimeout(() => { cancel() }, 30000)
      resolutions.set(requestId, { finish })
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted) { cancel(); return }
      global.parent.postMessage({ type: 'pandaui-package-curves', requestId, inputs, allowMesh, allowSceneDisplay }, global.location.origin)
    })
  }
  function applyStates (event) {
    states = event.detail || states
    for (const plugin of registered.values()) {
      const state = states[plugin.id] || {}
      for (const type of plugin.types) PandaUI.nodeTypes[type].pandauiPluginEnabled = state.installed !== false && state.enabled !== false
    }
  }
  function register ({ manifest }) {
    const id = 'wasm:' + manifest.id
    if (registered.has(id)) return
    const manifestTypes = manifest.nodes.map(node => 'WASM/' + manifest.name + '/' + node.category.replace(/[\\/]/g, '_') + '/' + node.id)
    const types = manifestTypes.map((type, i) => manifest.id === 'nodexformc' && manifest.nodes[i].category === 'SubD'
      ? type.replace('/SubD/', '/PNurbs/') : type)
    const legacyTypes = types.map(type => manifest.id === 'nodexformc' ? type.replace('/PNurbs/', '/SubD/') : type)
    if ([...types, ...legacyTypes].some(type => PandaUI.nodeTypes[type])) throw new Error('WASM node type is already registered.')
    const categories = new Map()
    manifest.nodes.forEach((definition, index) => {
      const rename = text => text?.replace(/SubD|\bSuD\b/g, 'PNurbs')
      const renamePort = port => ({ ...port, name: rename(port.name), nickname: rename(port.nickname), description: rename(port.description) })
      const entry = manifest.id === 'nodexformc' && definition.category === 'SubD'
        ? { ...definition, category: 'PNurbs', name: rename(definition.name), nickname: rename(definition.nickname),
            description: rename(definition.description), inputs: definition.inputs.map(renamePort), outputs: definition.outputs.map(renamePort) }
        : definition
      const type = types[index]
      const robotCore = manifest.id === 'kukanodec' && entry.id === '4737f9ba-52bf-124e-053f-3a0469886568'
      const offsetCurve = manifest.id === 'nodecurvec' && entry.id === '1a38d325-98de-455c-93f1-bca431bc1243'
      const derivatives = manifest.id === 'nodecurvec' && entry.id === 'ab14760f-87a6-462e-b481-4a2c26a9a0d7'
      const meshAddAttributes = manifest.id === 'nodemeshc' && entry.id === 'b156650f-5b94-4b59-9ad5-ad466435d1bc'
      const meshExtractAttributes = manifest.id === 'nodemeshc' && entry.id === '770b71bf-1a1d-45d1-bc55-cc2a6b097070'
      const regionPointOutput = manifest.id === 'nodecurvec' ? entry.id === 'a72b0bd3-c7a7-458e-875d-09ae1624638c' ? 1 : entry.id === '0b04e8b9-00d7-47a7-95c3-0d51e654fe88' ? 2 : null : null
      const make2d = manifest.id === 'nodecurvec' && entry.id === '96e40f6b-ba46-4102-bf15-ebf90471f4a0'
      const sceneView = manifest.id === 'nodecurvec' && entry.id === '4ac24770-e38b-4363-be38-551a3b134707'
      const directionEdges = manifest.id === 'nodecurvec' && entry.id === '64ff9813-8fe8-4708-ac9f-61b825213e83'
      const meshAngleUnits = manifest.id === 'nodesurfacec' && ['9f6d85c9-1143-4538-bca7-69dcb11a74ef', '47814a17-ca9e-4305-9400-3a9c8d71c19d'].includes(entry.id)
      const hasAngleUnits = meshAngleUnits || directionEdges || manifest.id === 'nodecurvec' && entry.id === 'ae57e09b-a1e4-4d05-8491-abd232213bc9'
      const meshSpray = manifest.id === 'nodesurfacec' && entry.id === 'edcf10e1-02a0-48a4-ae2d-70c50d903dc8'
      const surfaceBoundingBox = manifest.id === 'nodesurfacec' && entry.id === '0bb3d234-9097-45db-9998-621639c87d3b'
      const planeThroughShape = manifest.id === 'nodesurfacec' && entry.id === 'd8698126-0e91-4ae7-ba05-2490258573ea'
      const brepLineIntersection = manifest.id === 'nodesurfacec' && entry.id === 'ed0742f9-6647-4d95-9dfd-9ad17080ae9c'
      const restoredView = manifest.id === 'nodecurvec' && ['3fc08088-d75d-43bc-83cc-7a654f156cb7', '33359c6d-984e-42f3-a869-0c3364ab33b6'].includes(entry.id)
      const implemented = entry.status === 'implemented'
      const description = entry.description + (implemented ? '\n\nCompiled C++ SolveInstance runs locally in NodeC WASM.' : '\n\n' + (entry.unavailableReason || 'No frontend solver is connected.'))
      function PackageNode () {
        this.size = [210, 80]
        // Grasshopper-style default data: a compiled component starts with
        // usable Integer/Number/Point/Plane data instead of "missing input".
        entry.inputs.forEach(port => this.addInput(port.name, port.type, Object.assign({}, port, {
          defaultData: !['kukanodec', 'nodemeshc', 'nodesurfacec'].includes(manifest.id) && port.defaultExpression == null && !((manifest.id === 'nodecurvec' || entry.category === 'PNurbs') && port.optional) && !make2d
        })))
        entry.outputs.forEach(port => this.addOutput(port.name, port.type, port))
        for (const side of ['inputs', 'outputs']) entry[side].forEach((port, index) => {
          if (port.hiddenPreview) this[side][index].previewAttributes.visible = false
        })
        if (regionPointOutput != null) this.outputs[regionPointOutput].previewAttributes.visible = false
        this._executionBackend = 'node-package-wasm'
        if (robotCore) this.addWidget('button', 'Save .src…', null, () => this.saveRobotProgram())
        if (make2d) Object.assign(this.properties, { autoCompute: false, geometrySource: 'inputs' })
        if (sceneView) this.properties.sceneViews = []
        if (hasAngleUnits) this.properties.angleDegrees = false
        if (meshSpray) this.properties.sprayMode = 11
        if (surfaceBoundingBox) this.properties.unionBox = false
        if (planeThroughShape) this.properties.sectionLogic = false
        if (brepLineIntersection) this.configureBrepLineIntersection(false)
        if (derivatives) this.configureDerivativeOutputs(2)
        if (meshAddAttributes || meshExtractAttributes) this.configureMeshAttributes(1)
      }
      if (robotCore) {
        PackageNode.prototype.writeRobotProgram = function () {
          const write = async () => {
            const file = this._programFile, target = this._programTarget
            if (!file || !target || target.path !== file.path || target.text === file.text) return
            const stream = await target.handle.createWritable()
            try {
              await stream.write(file.text)
              if (target !== this._programTarget || file !== this._programFile) { await stream.abort(); return }
              await stream.close()
              target.text = file.text
            } catch (error) {
              await stream.abort().catch(() => {})
              throw error
            }
          }
          this._programWrite = (this._programWrite || Promise.resolve()).then(write).catch(error => {
            this._programTarget = null
            global.alert('Unable to save the robot program. ' + error.message)
          })
          return this._programWrite
        }
        PackageNode.prototype.saveRobotProgram = async function () {
          const file = this._programFile
          if (!file) { global.alert('Compute the CORE with Save Toggle enabled to generate a program.'); return }
          try {
            if (global.showSaveFilePicker) {
              const handle = await global.showSaveFilePicker({ suggestedName: file.name, types: [{ description: 'KRL program', accept: { 'text/plain': ['.src'] } }] })
              if (this._programFile?.path !== file.path) return
              this._programTarget = { handle, path: file.path }
              await this.writeRobotProgram()
            } else {
              const url = URL.createObjectURL(new Blob([file.text], { type: 'text/plain' }))
              const link = document.createElement('a')
              link.href = url
              link.download = file.name
              link.click()
              setTimeout(() => URL.revokeObjectURL(url), 30000)
            }
          } catch (error) {
            if (error.name !== 'AbortError') global.alert('Unable to save the robot program. ' + error.message)
          }
        }
      }
      if (meshAddAttributes || meshExtractAttributes) {
        PackageNode.prototype.configureMeshAttributes = function (count) {
          const ports = meshAddAttributes ? this.inputs : this.outputs
          const first = meshAddAttributes ? 2 : 1
          count = Number.isInteger(count) && count >= 0 ? count : 1
          while (ports.length > count + first) meshAddAttributes ? this.removeInput(ports.length - 1) : this.removeOutput(ports.length - 1)
          while (ports.length < count + first) {
            const options = { access: 'list', optional: true, defaultData: false, nickname: meshAddAttributes ? 'Data' : '' }
            if (meshAddAttributes) this.addInput('Data', 0, options)
            else this.addOutput('Attr', 0, options)
          }
          ports.slice(first).forEach((port, i) => {
            Object.assign(port, { name: (meshAddAttributes ? 'Data ' : 'Attr ') + i, description: (meshAddAttributes ? 'Attribute to add # ' : 'Extracted attribute #') + i, access: 'list', optional: true, defaultData: false })
            if (!meshAddAttributes || port.nickname == null || port.nickname === 'Data') port.nickname = meshAddAttributes ? 'Data ' + i : String(i)
          })
          this.properties.attributeCount = count
        }
        PackageNode.prototype.onConfigure = function (saved) {
          if (meshAddAttributes && this.outputs.length === 0) entry.outputs.forEach(port => this.addOutput(port.name, port.type, port))
          const savedPorts = meshAddAttributes ? saved?.inputs : saved?.outputs
          this.configureMeshAttributes(savedPorts ? Math.max(0, savedPorts.length - (meshAddAttributes ? 2 : 1)) : saved?.properties?.attributeCount ?? 1)
          if (meshAddAttributes) this.inputs.slice(2).forEach((port, i) => {
            if (savedPorts?.[i + 2]?.nickname != null) port.nickname = savedPorts[i + 2].nickname
          })
        }
        if (meshAddAttributes) PackageNode.prototype.onSerialize = function (saved) {
          this.inputs.slice(2).forEach((port, i) => { saved.inputs[i + 2].nickname = port.nickname })
        }
        PackageNode.prototype.onConnectionsChange = function (side, index, connected) {
          if (meshAddAttributes && connected && side === PandaUI.INPUT && index === this.inputs.length - 1 && this.getInputLinks(index).length > 2) this.configureMeshAttributes(this.inputs.length - 1)
        }
        PackageNode.prototype.getExtraMenuOptions = function () {
          const ports = meshAddAttributes ? this.inputs : this.outputs, first = meshAddAttributes ? 2 : 1
          const invalidate = () => { this.graph?.invalidateNode(this, { source: true, propagate: true, reason: 'mesh-attributes' }); this.setDirtyCanvas(true) }
          return [
            { content: meshAddAttributes ? 'Add Attribute Input' : 'Add Attribute Output', callback: () => { this.configureMeshAttributes(ports.length - first + 1); invalidate() } },
            ...ports.slice(first).flatMap((port, i) => [
              ...(meshAddAttributes ? [{ content: 'Rename ' + port.name + '…', callback: () => { const name = global.prompt('Attribute name:', port.nickname); if (name != null) { port.nickname = name; invalidate() } } }] : []),
              { content: 'Remove ' + port.name, callback: () => { meshAddAttributes ? this.removeInput(first + i) : this.removeOutput(first + i); this.configureMeshAttributes(ports.length - first); invalidate() } }
            ])
          ]
        }
      }
      if (derivatives) {
        PackageNode.prototype.configureDerivativeOutputs = function (count) {
          count = Number.isInteger(count) ? Math.max(1, Math.min(7, count)) : 2
          while (this.outputs.length > count) this.removeOutput(this.outputs.length - 1)
          while (this.outputs.length < count) this.addOutput('', 'vector', { access: 'item' })
          const ordinals = ['Zeroth', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth']
          const meanings = ['Position', 'Velocity', 'Acceleration', 'Jolt', 'Jounce']
          this.outputs.slice(1).forEach((port, index) => {
            const i = index + 1
            Object.assign(port, { name: ordinals[i] + ' derivative', nickname: String(i), description: ordinals[i] + ' curve derivative at t' + (meanings[i] ? ' (' + meanings[i] + ')' : ''), type: 'vector', access: 'item' })
          })
          this.properties.derivativeOutputCount = count
        }
        PackageNode.prototype.onConfigure = function (saved) {
          // Restore ports before saved links are rebuilt, including a point-only
          // component and connections from the original third..sixth derivative.
          this.configureDerivativeOutputs(saved?.outputs?.length || saved?.properties?.derivativeOutputCount || 2)
        }
        PackageNode.prototype.getExtraMenuOptions = function () {
          const resize = count => {
            this.configureDerivativeOutputs(count)
            this.graph?.invalidateNode(this, { source: true, propagate: true, reason: 'derivative-outputs' })
            this.setDirtyCanvas(true)
          }
          return [
            { content: 'Add Derivative Output', disabled: this.outputs.length >= 7, callback: () => resize(this.outputs.length + 1) },
            { content: 'Remove Last Derivative Output', disabled: this.outputs.length <= 1, callback: () => resize(this.outputs.length - 1) }
          ]
        }
      }
      if (restoredView) PackageNode.prototype.onConfigure = function () {
        if (this.outputs.length === 0) entry.outputs.forEach(port => this.addOutput(port.name, port.type, port))
      }
      if (manifest.id === 'nodemeshc' && entry.id === '4373a3f7-7b9a-4379-bb16-a760ba0dde4f') PackageNode.prototype.onConfigure = function () {
        if (this.outputs.length === 0) entry.outputs.forEach(port => this.addOutput(port.name, port.type, port))
      }
      if (sceneView) PackageNode.prototype.onConfigure = function (saved) {
        if (saved?.title === 'Make2D Rhino View') this.title = entry.name
      }
      if (hasAngleUnits) PackageNode.prototype.getExtraMenuOptions = function () {
        return [{ content: 'Angle in Degrees', checked: this.properties.angleDegrees === true, callback: () => {
          this.properties.angleDegrees = !this.properties.angleDegrees
          this.graph?.invalidateNode(this, { source: true, propagate: true, reason: 'angle-units' })
          this.setDirtyCanvas(true)
        } }]
      }
      if (meshSpray) PackageNode.prototype.getExtraMenuOptions = function () {
        return [[0, 'Nearest'], [1, 'Furthest'], [10, 'Blend (linear)'], [11, 'Blend (square)'], [12, 'Blend (root)']].map(([mode, label]) => ({
          content: label, checked: this.properties.sprayMode === mode, callback: () => {
            this.setProperty('sprayMode', mode)
            this.graph?.invalidateNode(this, { source: true, propagate: true, reason: 'spray-mode' })
            this.setDirtyCanvas(true)
          }
        }))
      }
      if (brepLineIntersection) {
        PackageNode.prototype.configureBrepLineIntersection = function (first) {
          this.properties.limitToFirst = first === true
          this._componentMessage = this.properties.limitToFirst ? 'Limit First' : ''
          this.outputs.forEach(port => { port.access = this.properties.limitToFirst ? 'item' : 'list' })
        }
        PackageNode.prototype.onDrawForeground = function (context) {
          if (!this._componentMessage || this.flags?.collapsed) return
          context.fillStyle = '#aaa'
          context.font = '11px Arial'
          context.textAlign = 'center'
          context.fillText(this._componentMessage, this.size[0] / 2, this.size[1] - 8)
        }
        PackageNode.prototype.onConfigure = function () {
          this.configureBrepLineIntersection(this.properties.limitToFirst)
        }
        PackageNode.prototype.onSerialize = function (saved) {
          saved.properties.LimitToFirst = this.properties.limitToFirst === true
        }
        PackageNode.prototype.getExtraMenuOptions = function () {
          return [{ content: 'Limit To First', checked: this.properties.limitToFirst === true, callback: () => {
            this.setProperty('limitToFirst', !this.properties.limitToFirst)
            this.configureBrepLineIntersection(this.properties.limitToFirst)
            this.graph?.invalidateNode(this, { source: true, propagate: true, reason: 'limitToFirst' })
            this.setDirtyCanvas(true)
          } }]
        }
        PackageNode.prototype.onPropertyChanged = function (name, value) {
          if (name === 'limitToFirst') this.configureBrepLineIntersection(value)
        }
      }
      if (surfaceBoundingBox || planeThroughShape) PackageNode.prototype.getExtraMenuOptions = function () {
        const key = surfaceBoundingBox ? 'unionBox' : 'sectionLogic'
        return [{ content: surfaceBoundingBox ? 'Union Box' : 'Section', checked: this.properties[key] === true, callback: () => {
          this.setProperty(key, !this.properties[key])
          this.graph?.invalidateNode(this, { source: true, propagate: true, reason: key })
          this.setDirtyCanvas(true)
        } }]
      }
      if (make2d || sceneView) PackageNode.prototype.getExtraMenuOptions = function () {
        const node = this
        const invalidate = () => { node.graph?.invalidateNode(node, { source: true, propagate: true, reason: 'make2d' }); node.setDirtyCanvas(true) }
        if (sceneView) return [{ content: 'Capture Current 3D View…', callback: async () => {
          const name = global.prompt('Name for the captured 3D scene view:', 'View')
          if (!name?.trim()) return
          try {
            const result = await sceneContext({ captureName: name })
            node.properties.sceneViews = result.context.namedViews
            invalidate()
          } catch (error) { node._runtimeMessages = { errors: [error.message], warnings: [], remarks: [] }; node.setDirtyCanvas(true) }
        } }]
        return [
          { content: 'Compute Once', callback: () => { node._make2dCompute = (node._make2dCompute || 0) + 1; invalidate() } },
          { content: 'Automatic Compute', checked: node.properties.autoCompute === true, callback: () => { node.properties.autoCompute = !node.properties.autoCompute; invalidate() } },
          ...[['inputs', 'Connected Geometry'], ['selection', 'Selected 3D Scene Objects'], ['visible', 'Visible 3D Scene Objects']].map(([value, label]) => ({ content: label, checked: (node.properties.geometrySource || 'inputs') === value, callback: () => { node.properties.geometrySource = value; invalidate() } }))
        ]
      }
      PackageNode.title = entry.name
      if (legacyTypes[index] !== type) PackageNode.prototype.onConfigure = function () {
        this.type = type
        if (rename(this.title) === entry.name) this.title = entry.name
        for (const side of ['inputs', 'outputs']) this[side].forEach((port, i) => {
          const original = definition[side][i]
          if (!original) return
          for (const key of ['name', 'nickname', 'description']) {
            if (typeof port[key] === 'string' && rename(port[key]) === entry[side][i][key]) port[key] = entry[side][i][key]
          }
        })
      }
      if (manifest.id === 'kukanodec') PackageNode.prototype.onConfigure = function () {
        // Saved graphs carry their own titles and port captions.
        for (const item of [this, ...this.inputs, ...this.outputs]) {
          for (const key of ['title', 'name', 'label', 'nickname', 'description']) {
            if (typeof item[key] === 'string') item[key] = item[key].replace(/KUKA\s*\|\s*prc/gi, 'RoboArm')
          }
        }
      }
      if (manifest.id === 'nodesurfacec') PackageNode.prototype.configure = function (saved) {
        if (!saved) return this
        const data = { ...saved }
        if (meshSpray && saved.properties?.sprayMode == null) data.properties = { ...saved.properties, sprayMode: Number.isInteger(saved.properties?.SprayMode) ? saved.properties.SprayMode : 10 }
        if (surfaceBoundingBox && saved.properties?.unionBox == null) data.properties = { ...saved.properties, unionBox: saved.properties?.UnionBox === true }
        if (planeThroughShape && saved.properties?.sectionLogic == null) data.properties = { ...saved.properties, sectionLogic: saved.properties?.SectionLogic === true }
        if (brepLineIntersection && saved.properties?.limitToFirst == null) data.properties = { ...saved.properties, limitToFirst: saved.properties?.LimitToFirst === true }
        if (meshAngleUnits && saved.properties?.angleDegrees == null) data.properties = { ...saved.properties, angleDegrees: saved.inputs?.[1]?.UseDegrees === true || saved.properties?.UseDegrees === true }
        const maps = {}
        for (const side of ['inputs', 'outputs']) {
          if (!Array.isArray(saved[side])) continue
          const definitions = entry[side]
          const used = new Set()
          const map = saved[side].map(port => {
            // Match component port identity before restoring index-based links.
            // A removed historical port must not silently become another input.
            const candidates = definitions.map((definition, index) => ({ definition, index }))
              .filter(({ definition, index }) => !used.has(index) && definition.name === port.name)
            const match = candidates.find(({ definition }) => definition.nickname === port.nickname) || candidates[0]
            if (!match) return null
            used.add(match.index)
            return match.index
          })
          data[side] = definitions.map((definition, index) => {
            const previous = saved[side][map.indexOf(index)]
            return { ...previous, ...definition, optional: definition.optional === true, ...(side === 'inputs' ? { defaultData: false } : {}) }
          })
          maps[side] = map
        }
        PandaUI.BaseNode.prototype.configure.call(this, data)
        this._restoredInputSlotMap = maps.inputs
        this._restoredOutputSlotMap = maps.outputs
        return this
      }
      if (['fb6bc9e0-96f4-458f-940f-016c33b9be08', 'b9a2dcf8-9edb-42d2-b0f9-fd4ffb87ae85'].includes(entry.id)) {
        PackageNode.prototype.onConfigure = function () {
          if (this.inputs.length === 2) {
            const vertex = entry.inputs[2]
            this.addInput(vertex.name, vertex.type, { ...vertex, defaultData: false })
          }
          this.inputs[1].optional = true
        }
      }
      if (offsetCurve) {
        PackageNode.prototype.onConfigure = function (saved) {
          if (saved?.inputs?.length !== 3 || this.inputs.length !== 3) return
          const corner = entry.inputs[3]
          this.addInput(corner.name, corner.type, { ...corner, defaultData: false })
          // Let the native defaults supply distance and infer the plane.
          for (const port of this.inputs.slice(1, 3)) {
            port.defaultData = false
            if (port.autoDefault) {
              port.persistentData = undefined
              port.autoDefault = false
            }
          }
        }
      }
      if (entry.id === '8d8f6a31-5fb0-4f04-9f54-6c2f3f4d7a11') {
        PackageNode.prototype.onConfigure = function (saved) {
          if (![7,8].includes(saved?.inputs?.length) || this.inputs.length !== saved.inputs.length) return
          for (const port of entry.inputs.slice(this.inputs.length))
            this.addInput(port.name, port.type, { ...port, defaultData: false })
        }
      }
      PackageNode.desc = description
      if (['nodecurvec', 'nodemeshc', 'nodesurfacec'].includes(manifest.id)) {
        const configure = PackageNode.prototype.onConfigure
        PackageNode.prototype.onConfigure = function (saved) {
          configure?.call(this, saved)
          for (const side of ['inputs', 'outputs']) entry[side].forEach((port, index) => {
            if (port.hiddenPreview && saved?.[side]?.[index]?.previewAttributes == null && this[side][index]) this[side][index].previewAttributes.visible = false
          })
          if (regionPointOutput != null && saved?.outputs?.[regionPointOutput]?.previewAttributes == null) this.outputs[regionPointOutput].previewAttributes.visible = false
          entry.inputs.forEach((definition, index) => {
            if (!['nodemeshc', 'nodesurfacec'].includes(manifest.id) && definition.defaultExpression == null && !definition.optional) return
            const port = this.inputs[index]
            if (!port) return
            // Old graphs stored the generic type-default opt-in. Registered
            // component defaults and optional absence now belong to NodeBase.
            port.defaultData = false
            if (port.autoDefault && !Object.prototype.hasOwnProperty.call(saved?.inputs?.[index] || {}, 'persistentData')) {
              port.persistentData = undefined
              port.autoDefault = false
            }
          })
        }
      }
      PackageNode.pandauiDefinition = {
        id: id + ':' + entry.id, guid: entry.id, version: manifest.version,
        title: entry.name, category: entry.category, description, pluginId: id,
        executor: 'native', execution: 'wasm-package', inputs: entry.inputs, outputs: entry.outputs,
        metadata: { packageId: manifest.id, frontendImplementation: implemented ? { status: 'implemented', label: 'WASM · C++ SolveInstance' } : { status: 'unavailable', label: 'WASM · Unavailable', reason: entry.unavailableReason || 'No frontend solver is connected.' } }
      }
      PackageNode.prototype.onExecute = async function () {
        if (robotCore) this._programFile = null
        if (PandaUI.nodeTypes[type].pandauiPluginEnabled === false) throw new Error('WASM node package is disabled.')
        const context = this.getActiveExecutionContext?.()
        this.outputs.forEach((port, i) => this.setOutputData(i, undefined))
        const computeToken = this._make2dCompute || 0
        const settings = make2d ? { autoCompute: this.properties.autoCompute === true, compute: computeToken > 0 } : meshSpray ? { sprayMode: this.properties.sprayMode } : surfaceBoundingBox ? { unionBox: this.properties.unionBox === true } : planeThroughShape ? { sectionLogic: this.properties.sectionLogic === true } : brepLineIntersection ? { limitToFirst: this.properties.limitToFirst === true } : hasAngleUnits ? { angleDegrees: this.properties.angleDegrees === true } : derivatives ? { outputCount: this.outputs.length } : meshAddAttributes ? { attributeNames: this.inputs.slice(2).map(port => port.nickname ?? port.name) } : meshExtractAttributes ? { outputCount: this.outputs.length } : undefined
        if (make2d && !settings.autoCompute && !settings.compute) {
          global.PandaUISyncNativeComponentPreviews?.(this, [])
          this._runtimeMessages = { errors: [], warnings: [], remarks: ['Awaiting Compute Once or Automatic Compute.'] }
          return
        }
        const kuka = manifest.id === 'kukanodec'
        const rawInputs = implemented ? this.inputs.map((port, i) => {
          const value = this.getInputData(i)
          return (kuka || entry.execution?.operation === 'native.solve') && value === undefined ? null : inputTree(value, port.access)
        }) : undefined
        const listItem = manifest.id === 'nodemathc' && entry.id === '59daf374-bc21-4a5e-8282-5504fb7ae9ae'
        const inputs = implemented && !listItem ? await resolveInputs(rawInputs, context?.signal, kuka || entry.execution?.operation === 'native.solve', make2d) : rawInputs
        let scene
        if (sceneView || make2d && (inputs[2] === null || this.properties.geometrySource && this.properties.geometrySource !== 'inputs')) {
          scene = await sceneContext({ geometrySource: make2d ? this.properties.geometrySource : 'inputs' }, context?.signal)
          if (sceneView) {
            const named = new Map((this.properties.sceneViews || []).map(item => [item.name, item]))
            for (const item of scene.context.namedViews) named.set(item.name, item)
            scene.context.namedViews = [...named.values()]
          }
          if (make2d && scene.geometry) inputs[0] = { path0: ['{0}', scene.geometry] }
          if (make2d && inputs[2] === null) inputs[2] = inputTree(scene.context.views[0].view)
        }
        const result = await client.solve(manifest.id, entry.id, { signal: context?.signal, inputs, settings, context: scene?.context })
        if (context?.signal?.aborted || context?.isCurrent && !context.isCurrent()) throw new DOMException('Node cancelled.', 'AbortError')
        if (result.status === 'completed') {
          if (brepLineIntersection) this._componentMessage = result.componentMessage || ''
          if (make2d && this._make2dCompute === computeToken) this._make2dCompute = 0
          global.PandaUISyncNativeComponentPreviews?.(this, result.componentPreviews || [])
          result.outputs.forEach((tree, i) => {
            // An empty native branch map has no values. The editor otherwise
            // treats a plain object without path keys as one JSON value.
            const wire = Object.keys(tree).length ? tree : { path: [], datas: [] }
            this.setOutputData(i, global.PandaUIBuildNativeNodeOutput ? global.PandaUIBuildNativeNodeOutput(this, i, wire) : wire)
          })
          this._runtimeMessages = result.runtimeMessages
          if (robotCore && result.programFile?.text) {
            const nameInput = Object.values(inputs[6] || {})[0]?.[1]?.[0]
            this._programFile = { ...result.programFile, path: nameInput ?? result.programFile.name }
            if (this._programTarget?.path !== this._programFile.path) this._programTarget = null
            if (this._programTarget) this.writeRobotProgram()
          }
        } else {
          global.PandaUISyncNativeComponentPreviews?.(this, [])
          this._runtimeMessages = { errors: [], warnings: [result.message], remarks: [] }
        }
      }
      PackageNode.prototype.onRemoved = function () {
        if (robotCore) { this._programFile = null; this._programTarget = null }
        global.PandaUISyncNativeComponentPreviews?.(this, [])
      }
      PandaUI.registerNode(type, PackageNode)
      if (legacyTypes[index] !== type) Object.defineProperty(PandaUI.nodeTypes, legacyTypes[index], { value: PackageNode, configurable: true })
      // SubDVertices_OBSOLETE has two outputs. Keep its own constructor for
      // saved links while exposing the three-output Vertices in the palette.
      if (manifest.id === 'nodexformc' && entry.id === 'cd9efa8f-0084-4d52-ab13-ad88ff22dc46') {
        Object.defineProperty(PandaUI.nodeTypes, type, { enumerable: false })
        return
      }
      PandaUI.registerSearchboxExtra(type, PandaUI.GraphCanvas.prototype.nodeMenuPath(type).concat(entry.name).join(' / '), null)
      if (!categories.has(entry.category)) categories.set(entry.category, [])
      categories.get(entry.category).push({ type, name: entry.name, description })
    })
    const plugin = { id, name: manifest.name + ' · WASM', version: manifest.version, icon: 'extension', description: 'Loaded locally. Connected C++ solvers execute in the browser; unsupported nodes report their reason.', types,
      groups: [{ name: manifest.name, categories: [...categories].map(([name, nodes]) => ({ name, nodes })) }] }
    registered.set(id, plugin)
    global.PandaUINodePlugins.push(plugin)
    applyStates({ detail: states })
    global.dispatchEvent(new CustomEvent('pandaui-wasm-packages-loaded'))
    global.dispatchEvent(new CustomEvent('pandaui-node-plugins-changed'))
  }
  async function reload () {
    if (loading) return loading
    loading = (async () => {
      const { NodePackageLoader } = await import('/nodec/NodePackageLoader.mjs')
      if (closed) return []
      if (!client) client = new NodePackageLoader()
      const results = await client.loadAll(undefined, register)
      const failures = results.filter(r => r.status === 'failed')
      if (failures.length) throw new Error(failures.map(r => r.path + ': ' + r.error).join('\n'))
      return results
    })().finally(() => { loading = null })
    return loading
  }
  global.addEventListener('pandaui-plugin-states-applied', applyStates)
  global.addEventListener('pagehide', () => { closed = true; client?.dispose(); client = null })
  global.addEventListener('pageshow', event => { if (event.persisted) { closed = false; reload().catch(report) } })
  function report (error) {
    console.error('WASM node packages:', error)
    if (global.parent !== global) global.parent.postMessage({ type: 'pandaui-editor-status', status: 'WASM node packages: ' + error.message }, global.location.origin)
  }
  global.PandaUIWasmPackages = { reload, get loader () { return client }, get packages () { return [...registered.values()] } }
  global.PandaUIWasmPackages.ready = reload().catch(error => { report(error); return [] })
})(window)
