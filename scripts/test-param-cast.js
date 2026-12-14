const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

function loadEditor (files) {
  const context = { console, setTimeout, clearTimeout, Map, Set, Promise, AbortController, structuredClone }
  context.window = context
  context.globalThis = context
  context.parent = context
  vm.createContext(context)
  require('./editor-test-kernel')(context)
  for (const file of files) {
    const filename = path.join(__dirname, '../public/editor/src', file)
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename: file })
  }
  return context
}

const context = loadEditor([
  'Kernel/Data/Path.js',
  'Kernel/Data/DataTree.js',
  'PandaUI/NodeAppearance.js',
  'PandaUI/Runtime.js',
  'PandaUI/ParamIcons.js',
  'PandaUI/Nodes/ParamNodes.js',
  'PandaUI/GraphCanvas.js'
])
const { PandaUI, PandaUIKernel } = context
const Cast = PandaUIKernel.ParamCast
const plain = value => JSON.parse(JSON.stringify(value))

// ---- Type parsing, aliases and labels -------------------------------------
assert.strictEqual(Cast.parse('Rhino.Geometry.Brep').key, 'brep')
assert.strictEqual(Cast.parse('System.Double').key, 'number')
assert.strictEqual(Cast.parse('vec3').key, 'vector')
assert.strictEqual(Cast.parse('[number]').list, true)
assert.strictEqual(Cast.parse('number,vec3').accepted.length, 2)
assert.strictEqual(Cast.label('Rhino.Geometry.Brep'), 'Brep')
assert.strictEqual(Cast.label('[number]'), 'List of Number')
assert.strictEqual(Cast.pluralLabel('number'), 'Numbers')

// ---- Scalar conversions ---------------------------------------------------
assert.strictEqual(Cast.cast(12, 'number', 'string'), '12')
assert.strictEqual(Cast.cast('3.5', 'string', 'number'), 3.5)
assert.strictEqual(Cast.cast('3.5', 0, 'number'), 3.5, 'generic sources convert by runtime value')
assert.strictEqual(Cast.cast('3.5', 'number', 'number'), '3.5', 'a declared number is not re-parsed')
assert.strictEqual(Cast.cast(3.7, 'number', 'integer'), 4)
assert.strictEqual(Cast.cast(3.7, 'integer', 'integer'), 3.7, 'a declared integer is not re-rounded')
assert.strictEqual(Cast.cast(true, 'boolean', 'number'), 1)
assert.strictEqual(Cast.cast(true, 'number', 'number'), true, 'a declared number is not rewritten from a mislabelled value')
assert.strictEqual(Cast.cast('true', 'string', 'boolean'), true)
assert.strictEqual(Cast.cast(0, 'number', 'boolean'), false)
assert.deepStrictEqual(plain(Cast.cast([1, 2, 0], 'point', 'point')), [1, 2, 0])
assert.strictEqual(Cast.cast([1, 2], 0, 'number').length, 2, 'generic lists map element wise')

// ---- Geometry families are pass-through, never coerced --------------------
const brep = { __geo: 'panda.brep', geometryType: 'Brep' }
assert.strictEqual(Cast.cast(brep, 'brep', 'geometry'), brep)
assert.strictEqual(Cast.cast(brep, 'brep', 'curve'), undefined)
assert.strictEqual(Cast.cast(brep, 'brep', 'number'), undefined)

// ---- Compatibility --------------------------------------------------------
assert.strictEqual(Cast.canCast('curve', 'number'), false)
assert.strictEqual(Cast.canCast('number', 'string'), true)
assert.strictEqual(Cast.canCast('brep', 'geometry'), true)
assert.strictEqual(Cast.canCast('brep', 'number'), false, 'geometry never becomes a number')

// Quick casts: the structures a Grasshopper user expects to connect directly.
assert.strictEqual(Cast.canCast('point', 'plane'), true, 'Point drives a Plane')
assert.strictEqual(Cast.canCast('plane', 'point'), true, 'Plane drives a Point')
assert.strictEqual(Cast.canCast('plane', 'vector'), true, 'Plane normal feeds a Vector')
assert.strictEqual(Cast.canCast('vector', 'plane'), true)
assert.strictEqual(Cast.canCast('line', 'point'), true, 'Line midpoint feeds a Point')

// A Point becomes an XY plane through that point.
assert.deepStrictEqual(plain(Cast.cast({ __geo: 'panda.point', data: [3, 4, 5] }, 'point', 'plane')),
  { __geo: 'panda.plane', data: [3, 4, 5, 1, 0, 0, 0, 1, 0] })
// A Plane becomes its origin.
assert.deepStrictEqual(plain(Cast.cast({ __geo: 'panda.plane', data: [1, 2, 3, 1, 0, 0, 0, 1, 0] }, 'plane', 'point')),
  { __geo: 'panda.point', data: [1, 2, 3] })
// A Plane becomes its normal.
assert.deepStrictEqual(plain(Cast.cast({ __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] }, 'plane', 'vector')),
  { __geo: 'panda.vector', data: [0, 0, 1] })
// A Line becomes its midpoint.
assert.deepStrictEqual(plain(Cast.cast({ __geo: 'panda.line', data: [0, 0, 0, 4, 0, 0] }, 'line', 'point')),
  { __geo: 'panda.point', data: [2, 0, 0] })
// Quick casts also read the raw value out of a dual-data preview object.
assert.deepStrictEqual(plain(Cast.cast({
  _isDualData: true,
  display: { treeData: { path: ['{0}'], datas: [{ __geo: 'panda.point', data: [7, 8, 9] }] } }
}, 'point', 'plane')), { __geo: 'panda.plane', data: [7, 8, 9, 1, 0, 0, 0, 1, 0] })
assert.strictEqual(Cast.hasQuickCast('point', 'plane'), true)
assert.strictEqual(Cast.hasQuickCast('brep', 'plane'), false)

assert.strictEqual(Cast.canCast('brep', 'surface'), true, 'a single-face brep reads as a surface')
assert.strictEqual(Cast.canCast('mesh', 'geometry'), true)
assert.strictEqual(Cast.canCast('array', 'table'), true)
assert.strictEqual(Cast.canCast('vendor.Type', 0), true, 'generic accepts anything')
assert.strictEqual(Cast.canCast('vendor.Thing', 'number'), true, 'unknown plugin types stay pass-through')
assert.strictEqual(Cast.canCast('number', 'vendor.Thing'), true, 'unknown plugin targets stay pass-through')
assert.strictEqual(Cast.cast({ marker: 1 }, 'vendor.Thing', 'number').marker, 1)
assert.strictEqual(Cast.describe('number', 'number'), '')

// ---- Tree casting keeps branch paths --------------------------------------
const tree = { path: ['{0}', '{0;1}'], datas: [1, 2], previews: [null, null] }
const castedTree = Cast.cast(tree, 'number', 'string')
assert.deepStrictEqual(plain(castedTree.path), ['{0}', '{0;1}'])
assert.deepStrictEqual(plain(castedTree.datas), ['1', '2'])

// ---- Parsing helpers ------------------------------------------------------
assert.deepStrictEqual(plain(Cast.parseText('3, 4', 'point')), { ok: true, value: [3, 4, 0] })
assert.strictEqual(Cast.parseText('nope', 'number').ok, false)
assert.strictEqual(Cast.parseText('#3366cc', 'color').value, '#3366cc')
assert.deepStrictEqual(plain(Cast.parseListText('1\n2\n3', 'number').value), [1, 2, 3])
assert.deepStrictEqual(plain(Cast.parseTreeText('{0} 1\n{0;1} 2', 'number').value.datas), [1, 2])
assert.strictEqual(Cast.parseTreeText('{0} nope', 'number').ok, false)

// ---- Cast-aware graph reads, persistent data and serialization ------------
function Source () { this.addOutput('N', 'number'); this.addOutput('T', 'string') }
Source.prototype.onExecute = function () { this.setOutputData(0, 21); this.setOutputData(1, '4') }
function Sink () { this.addInput('Text', 'string'); this.addInput('Number', 'number') }
PandaUI.registerNode('test/param-source', Source)
PandaUI.registerNode('test/param-sink', Sink)

const graph = new PandaUI.GraphDocument()
graph.setStepMode(false)
const source = graph.add(PandaUI.createNode('test/param-source'))
const sink = graph.add(PandaUI.createNode('test/param-sink'))
source.setOutputData(0, 21)
source.setOutputData(1, '4')
graph.connect(source, 0, sink, 0)
graph.connect(source, 1, sink, 1)
assert.strictEqual(sink.getInputData(0), '21', 'number output is read as text')
assert.strictEqual(sink.getInputData(1), 4, 'text output is read as number')

sink.inputs[1].setPersistentData(7)
assert.strictEqual(sink.getInputData(1), 4, 'a wire overrides persistent data')
graph.removeLink(sink.getInputLinks(1)[0])
assert.strictEqual(sink.getInputData(1), 7, 'disconnected input falls back to persistent data')
assert.strictEqual(sink.inputs[1].defaultForType(), 0)
sink.inputs[1].clearPersistentData()
assert.strictEqual(sink.getInputData(1), undefined, 'clearing stored data leaves the input empty')

// ---- Default data on new inputs ------------------------------------------
// A component opts in with `defaultData: true` and its inputs start with usable
// data for their type, so a placed component computes immediately instead of
// reporting missing data.
const defaultsProbe = new PandaUI.BaseNode('Defaults')
const addProbe = (name, type) => defaultsProbe.addInput(name, type, { defaultData: true })
const probeInputs = {
  number: addProbe('N', 'number'),
  integer: addProbe('I', 'integer'),
  boolean: addProbe('B', 'boolean'),
  point: addProbe('P', 'point'),
  plane: addProbe('Pl', 'plane'),
  vector: addProbe('V', 'vector'),
  line: addProbe('L', 'line'),
  surface: addProbe('S', 'surface'),
  brep: addProbe('Br', 'brep'),
  curve: addProbe('C', 'curve')
}
assert.strictEqual(probeInputs.number.persistentData, 1)
assert.strictEqual(probeInputs.number.autoDefault, true, 'type defaults are marked as defaults')
assert.strictEqual(probeInputs.integer.persistentData, 1)
assert.strictEqual(probeInputs.boolean.persistentData, false)
assert.deepStrictEqual(plain(probeInputs.point.persistentData), { __geo: 'panda.point', data: [0, 0, 0] })
assert.deepStrictEqual(plain(probeInputs.plane.persistentData), { __geo: 'panda.plane', data: [0, 0, 0, 1, 0, 0, 0, 1, 0] })
assert.deepStrictEqual(plain(probeInputs.vector.persistentData), { __geo: 'panda.vector', data: [1, 0, 0] })
assert.deepStrictEqual(plain(probeInputs.line.persistentData), { __geo: 'panda.line', data: [0, 0, 0, 1, 0, 0] })
// Geometry that has no meaningful default stays empty rather than faking a value.
assert.strictEqual(probeInputs.surface.persistentData, undefined)
assert.strictEqual(probeInputs.brep.persistentData, undefined)
assert.strictEqual(probeInputs.curve.persistentData, undefined)
assert.strictEqual(defaultsProbe.getInputData(0), 1, 'a default drives the component')
assert.strictEqual(probeInputs.number.isDefaultData(), true)

// Defaults are re-created on load instead of being written to the graph.
const defaultsSaved = defaultsProbe.serialize()
assert.strictEqual(Object.prototype.hasOwnProperty.call(defaultsSaved.inputs[0], 'persistentData'), false,
  'synthesized defaults stay out of the saved graph')
assert.strictEqual(defaultsSaved.inputs[0].autoDefault, undefined)
const defaultsRestored = new PandaUI.BaseNode('Defaults restored')
defaultsRestored.configure(defaultsSaved)
assert.strictEqual(defaultsRestored.inputs[0].persistentData, 1, 'defaults come back after load')
assert.strictEqual(defaultsRestored.inputs[0].autoDefault, true)

// The default is opt-in: a port that does not ask for it stays empty, which is
// what backend nodes rely on (their defaults live server-side).
const optOutNode = new PandaUI.BaseNode('No defaults')
const optOutPort = optOutNode.addInput('Plain', 'number')
assert.strictEqual(optOutPort.persistentData, undefined, 'defaults are opt-in')
assert.strictEqual(optOutPort.autoDefault, undefined)

// User data, by contrast, is persisted and wins over the type default.
probeInputs.number.setPersistentData(12)
assert.strictEqual(probeInputs.number.isDefaultData(), false, 'user data is not a default')
const userSaved = defaultsProbe.serialize()
assert.strictEqual(userSaved.inputs[0].persistentData, 12)
const userRestored = new PandaUI.BaseNode('User restored')
userRestored.configure(userSaved)
assert.strictEqual(userRestored.inputs[0].persistentData, 12)
assert.strictEqual(userRestored.inputs[0].autoDefault, false)

sink.inputs[0].setPersistentData({ path: ['{0}'], datas: ['a'], previews: [null] })
const saved = sink.serialize()
assert.ok('persistentData' in saved.inputs[0])
saved.inputs[0].persistentData.datas[0] = 'mutated'
assert.strictEqual(sink.inputs[0].persistentData.datas[0], 'a', 'snapshot does not alias live data')
const restored = new PandaUI.BaseNode('Restored')
restored.configure(saved)
assert.deepStrictEqual(plain(restored.inputs[0].persistentData.datas), ['mutated'])
assert.strictEqual(restored.inputs[1].persistentData, undefined, 'a port without opt-in restores empty')

// ---- Parameter nodes ------------------------------------------------------
assert.ok(PandaUI.ParameterNodes.keys.length >= 16)
const numberParam = PandaUI.createNode('param/number')
numberParam.properties.value = 5
numberParam.setValue(9)
assert.strictEqual(numberParam.getOutputData(0), undefined)
numberParam.onExecute()
assert.strictEqual(numberParam.getOutputData(0), 9)
assert.strictEqual(numberParam.getTitle(), 'Number')
assert.strictEqual(numberParam.outputs[0].name, 'Number')
numberParam.setName('Radius')
assert.strictEqual(numberParam.getTitle(), 'Radius')
assert.strictEqual(numberParam.properties.name, 'Radius')
numberParam.setName('')
assert.strictEqual(numberParam.getTitle(), 'Number', 'Clearing the nickname restores the type name')
numberParam.applyParameterType('point')
assert.strictEqual(numberParam.outputs[0].type, 'point')
assert.strictEqual(numberParam.getTitle(), 'Point')
assert.strictEqual(numberParam.outputs[0].name, 'Point', 'Ports keep the type name when the node is renamed')
numberParam.setName('Origin')
assert.strictEqual(numberParam.outputs[0].name, 'Point')

const castNode = PandaUI.createNode('param/cast')
castNode.properties.fromType = 'number'
castNode.properties.toType = 'string'
castNode.onConfigure()
assert.strictEqual(castNode.inputs[0].type, 'number')
assert.strictEqual(castNode.outputs[0].type, 'string')
assert.strictEqual(castNode.getConversionLabel(), 'Number → Text')

// ---- Parameter input ports -------------------------------------------------
// A parameter node can accept an input so it passes a wired value through.
const portParam = PandaUI.createNode('param/number')
// A parameter node ships with its input port, so it can pass a wired value
// through instead of only holding a stored one.
assert.strictEqual(portParam.inputs.length, 1, 'a parameter has an input port by default')
assert.strictEqual(portParam.inputs[0].type, 'number', 'the input shares the declared type')
assert.strictEqual(portParam.inputs[0].name, 'Number')
portParam.properties.value = 7
portParam.onExecute()
assert.strictEqual(portParam.getOutputData(0), 7, 'an unwired parameter outputs its stored value')
const portCanvas = Object.create(PandaUI.GraphCanvas.prototype)
portCanvas.graph = null
portCanvas.setDirty = () => {}

// Exactly one input: a parameter has one output slot, so a second input could
// never be read. Extra ports are not offered and are dropped on load.
assert.strictEqual(portParam.inputs.length, 1, 'a parameter has exactly one input')

// Retargeting a parameter retypes its single input with it.
portParam.applyParameterType('point')
assert.strictEqual(portParam.inputs.length, 1, 'retargeting does not add inputs')
assert.strictEqual(portParam.inputs[0].type, 'point', 'the input follows the parameter type')
assert.strictEqual(portParam.outputs[0].type, 'point')
assert.strictEqual(portParam.outputs[0].name, 'Point')

// A parameter restored from a document saved before inputs existed regains one.
const legacySaved = portParam.serialize()
delete legacySaved.inputs
const legacyNode = PandaUI.createNode('param/point')
legacyNode.configure(legacySaved)
assert.strictEqual(legacyNode.inputs.length, 1, 'restore re-creates the single input')

// A document saved by the earlier build (which allowed extra inputs) is
// collapsed back to one port instead of leaving the surplus ones inert.
const inflatedSaved = portParam.serialize()
inflatedSaved.inputs.push({ name: 'Point 2', type: 'point' }, { name: 'Point 3', type: 'point' })
const inflatedNode = PandaUI.createNode('param/point')
inflatedNode.configure(inflatedSaved)
assert.strictEqual(inflatedNode.inputs.length, 1, 'surplus inputs are dropped on load')
assert.strictEqual(inflatedNode.inputs[0].type, 'point')

// A surplus port on a live document must not swallow a wire: the load path
// refuses the link, so nothing is connected to a port that never gets read.
const portGraph = new PandaUI.GraphDocument()
portGraph.setStepMode(false)
const sourceNode = portGraph.add(PandaUI.createNode('param/number'))
sourceNode.setValue(5)
const graphParam = portGraph.add(PandaUI.createNode('param/integer'))
assert.strictEqual(graphParam.inputs.length, 1, 'the single input is present in a document too')
assert.strictEqual(graphParam.inputs.length, 1, 'and it is the only one')
assert.ok(portGraph.connect(sourceNode, 0, graphParam, 0), 'the single input accepts a wire')
// A second input does not exist, so a wire cannot be attached to one and be lost.
assert.throws(() => portGraph.connect(sourceNode, 0, graphParam, 1), /port does not exist/i,
  'there is no second input to connect to')
portGraph.stop()


castNode.setOutputData(0, null)
const castGraph = new PandaUI.GraphDocument()
castGraph.setStepMode(false)
castGraph.add(castNode)
const textSource = castGraph.add(PandaUI.createNode('test/param-source'))
textSource.setOutputData(0, 21)
castGraph.connect(textSource, 0, castNode, 0)
castNode.onExecute()
assert.strictEqual(castNode.getOutputData(0), '21')

// ---- Canvas rendering helpers --------------------------------------------
const canvas = Object.create(PandaUI.GraphCanvas.prototype)
canvas.graph = graph
canvas.appearance = context.PandaUINodeAppearance.normalize()
canvas.portTypeColor = PandaUI.GraphCanvas.prototype.portTypeColor
canvas.inputSourceType = PandaUI.GraphCanvas.prototype.inputSourceType
canvas.portCastStyle = PandaUI.GraphCanvas.prototype.portCastStyle
assert.strictEqual(canvas.inputSourceType(sink, 0), 'number')
const castStyle = canvas.portCastStyle(sink, 0)
assert.ok(castStyle && castStyle.castable, 'number into text is a visible conversion')
assert.strictEqual(castStyle.dashed, false)
graph.remove(sink)
graph.remove(source)
graph.stop()
castGraph.stop()

// ---- Icon painters are complete and drawable -----------------------------
const icons = PandaUI.ParamIcons
assert.strictEqual(icons.keys.length, 34)
const calls = []
const stub = new Proxy({}, {
  get: (target, key) => {
    if (key === 'measureText') return () => ({ width: 8 })
    if (typeof key === 'string') return (...args) => { calls.push([key, ...args]) }
    return undefined
  },
  set: () => true
})
icons.keys.forEach(key => icons.drawChip(stub, key, 10, 10, 13, { scale: 1, list: true, persistent: true }))
assert.ok(calls.length > 100, 'every glyph paints')

// Every port type spelling in the editor/node packages resolves to a glyph. New
// libraries must add a painter or an explicit generic fallback here.
const genericFallbacks = new Set(['complex', 'culture', 'binding', 'config', 'display_buffer_marker', 'scene_object', 'subd', 'annotation', 'textdot', 'textentity', 'lineardimension', 'leader', 'hatch'])
for (const key of ['textdot', 'textentity', 'lineardimension', 'leader', 'hatch']) {
  assert.ok(Cast.canCast(key, 'annotation'), key + ' connects to Deconstruct Annotation')
}
const spellings = new Set()
function collectSpellings (directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!/^(?:imgs|nodes_data|data|demodata|doc|libs|codemirror|placeholders|packages)$/.test(entry.name)) collectSpellings(full)
      continue
    }
    if (!entry.name.endsWith('.js')) continue
    const text = fs.readFileSync(full, 'utf8')
    const pattern = /add(?:Input|Output)\(\s*(?:'[^']*'|"[^"]*")\s*,\s*['"]([^'"]+)['"]/g
    let match
    while ((match = pattern.exec(text))) spellings.add(match[1])
  }
}
collectSpellings(path.join(__dirname, '../public/editor'))
collectSpellings(path.join(__dirname, '../public/nodec'))
const missing = [...spellings].map(type => ({ type, key: Cast.parse(type).key }))
  .filter(entry => !icons.keys.includes(entry.key) && !genericFallbacks.has(entry.key))
assert.deepStrictEqual(plain(missing), [], 'Unpainted port type spellings: ' + JSON.stringify(missing))

// ---- Data-tree access and tree operations ---------------------------------
const Tree = PandaUIKernel.ParamTree
assert.deepStrictEqual(plain(Tree.accesses), ['', 'item', 'list', 'tree'])
assert.deepStrictEqual(plain(Tree.ops), ['', 'flatten', 'graft', 'simplify'])
assert.strictEqual(Tree.accessLabel('list'), 'List')
assert.strictEqual(Tree.opLabel('graft'), 'Graft')
assert.strictEqual(Tree.normalizeAccess('bogus'), '')
assert.strictEqual(Tree.normalizeOp('bogus'), '')

const layered = { path: ['{0}', '{0}', '{0;1}', '{0;1}'], datas: [1, 2, 3, 4], previews: [null, null, null, null] }
assert.deepStrictEqual(plain(Tree.flatten(layered).path), ['{0}', '{0}', '{0}', '{0}'])
assert.deepStrictEqual(plain(Tree.flatten(layered).datas), [1, 2, 3, 4])
const grafted = Tree.graft(layered)
assert.deepStrictEqual(plain(grafted.path), ['{0;0}', '{0;1}', '{0;1;0}', '{0;1;1}'])
assert.deepStrictEqual(plain(grafted.datas), [1, 2, 3, 4])
// Every branch shares the leading 0, so Simplify drops it and merges duplicates.
const simplified = Tree.simplify(layered)
assert.deepStrictEqual(plain(simplified.path), ['{0}', '{0}', '{1}', '{1}'])
assert.deepStrictEqual(plain(simplified.datas), [1, 2, 3, 4])
// Nothing shared: Simplify keeps the indices.
const disjoint = { path: ['{0}', '{1}'], datas: ['a', 'b'], previews: [null, null] }
assert.deepStrictEqual(plain(Tree.simplify(disjoint).path), ['{0}', '{1}'])

assert.strictEqual(Tree.applyAccess(layeredNumberTree(), '').datas.length, 2)
assert.strictEqual(Tree.applyAccess(layeredNumberTree(), 'item'), 1)
assert.deepStrictEqual(plain(Tree.applyAccess(layeredNumberTree(), 'list')), [1, 2])
assert.strictEqual(Tree.applyAccess(layeredNumberTree(), 'tree').path.length, 2)
assert.strictEqual(Tree.describe({ op: '', access: '' }), '')
assert.strictEqual(Tree.describe({ op: 'flatten', access: 'list' }), 'Flatten · List access')
function layeredNumberTree () { return { path: ['{0;1}', '{0;1}'], datas: [1, 2], previews: [null, null] } }

// Port data options round-trip through a graph read and serialization.
const treeSource = graph.add(new PandaUI.BaseNode('Tree source'))
treeSource.addOutput('Values', 'number')
treeSource.setOutputData(0, { path: ['{0}', '{0;1}'], datas: [1, 2], previews: [null, null] })
const treeSink = graph.add(new PandaUI.BaseNode('Tree sink'))
treeSink.addInput('Values', 'number')
graph.connect(treeSource, 0, treeSink, 0)
assert.strictEqual(treeSink.getInputData(0).path.length, 2, 'tree passes through unchanged by default')
treeSink.inputs[0].setDataAccess('item')
assert.strictEqual(treeSink.getInputData(0), 1, 'Item access returns the first value')
treeSink.inputs[0].setDataAccess('list')
assert.deepStrictEqual(plain(treeSink.getInputData(0)), [1, 2], 'List access flattens the branches')
treeSink.inputs[0].setTreeOp('flatten')
assert.deepStrictEqual(plain(treeSink.getInputData(0)), [1, 2])
// Tree operations apply to the tree, then data access selects what the node sees.
treeSink.inputs[0].setDataAccess('')
treeSink.inputs[0].setTreeOp('graft')
// Graft appends each item's index inside its branch: {0} -> {0;0}.
assert.deepStrictEqual(plain(treeSink.getInputData(0).path), ['{0;0}', '{0;1;0}'])
treeSink.inputs[0].setDataAccess('list')
assert.deepStrictEqual(plain(treeSink.getInputData(0)), [1, 2], 'List access still flattens a grafted tree')
const treeSaved = treeSink.serialize()
assert.strictEqual(treeSaved.inputs[0].dataAccess, 'list')
assert.strictEqual(treeSaved.inputs[0].treeOp, 'graft')
const treeRestored = new PandaUI.BaseNode('Tree restored')
treeRestored.configure(treeSaved)
assert.strictEqual(treeRestored.inputs[0].dataAccess, 'list')
assert.strictEqual(treeRestored.inputs[0].treeOp, 'graft')
assert.strictEqual(treeRestored.inputs[0].describeDataOptions(), 'Graft · List access')
graph.remove(treeSink)
graph.remove(treeSource)

// ---- Add-node menu placement ---------------------------------------------
const menuCanvas = Object.create(PandaUI.GraphCanvas.prototype)
PandaUI.ParameterNodes.keys.forEach(key => {
  const path = PandaUI.GraphCanvas.prototype.nodeMenuPath.call(menuCanvas, 'param/' + key)
  assert.strictEqual(path[0], 'Parameters', 'Parameter nodes live under Parameters: ' + key)
})
assert.deepStrictEqual(plain(PandaUI.GraphCanvas.prototype.nodeMenuPath.call(menuCanvas, 'param/cast')), ['Parameters'])
assert.strictEqual(PandaUI.GraphCanvas.prototype.nodeMenuLabel.call(menuCanvas, 'param/cast'), 'Cast')

// ---- Canvas drawing: port tiles, labels, wire conversion ring -------------
function fakeContext (record) {
  return new Proxy({ font: '12px Arial' }, {
    get: (target, key) => {
      if (key === 'measureText') return value => ({ width: String(value).length * 7 })
      if (key in target) return target[key]
      if (typeof key !== 'string') return undefined
      return (...args) => { record.push({ op: key, args }) }
    },
    set: (target, key, value) => { target[key] = value; return true }
  })
}

const drawGraph = new PandaUI.GraphDocument()
drawGraph.setStepMode(false)
const drawNode = drawGraph.add(new PandaUI.BaseNode('Draw'))
drawNode.addInput('Curve', 'curve')
drawNode.addInput('Amount', 'number')
drawNode.addOutput('Mesh', 'mesh')
drawNode.pos = [100, 100]
drawNode.size = [220, 130]
const drawCanvas = Object.create(PandaUI.GraphCanvas.prototype)
Object.assign(drawCanvas, {
  appearance: context.PandaUINodeAppearance.normalize(),
  scale: 1,
  selected_nodes: {},
  paramIcons: PandaUI.ParamIcons,
  graph: drawGraph,
  width: 220,
  nodeBodyHeight: PandaUI.GraphCanvas.prototype.nodeBodyHeight,
  nodeDisplayWidth: PandaUI.GraphCanvas.prototype.nodeDisplayWidth,
  widgetStartOffset: PandaUI.GraphCanvas.prototype.widgetStartOffset,
  roundedRect: PandaUI.GraphCanvas.prototype.roundedRect,
  nodeContentContext: PandaUI.GraphCanvas.prototype.nodeContentContext,
  portTypeColor: PandaUI.GraphCanvas.prototype.portTypeColor,
  portCastStyle: PandaUI.GraphCanvas.prototype.portCastStyle,
  inputSourceType: PandaUI.GraphCanvas.prototype.inputSourceType,
  setDirty: () => {}
})
const graphics = []
PandaUI.GraphCanvas.prototype.drawNode.call(drawCanvas, fakeContext(graphics), drawNode)
const labels = graphics.filter(call => call.op === 'fillText').map(call => call.args[0])
assert.ok(labels.includes('Curve') && labels.includes('Amount') && labels.includes('Mesh'), 'Port labels are painted')
// Input tiles sit on the left edge, output tiles on the right edge.
const chipEdges = graphics.filter(call => call.op === 'roundRect').map(call => call.args[0])
assert.ok(chipEdges.some(x => Math.abs(x + 6.5) < 1.5), 'Input glyph is drawn at the left edge')
assert.ok(chipEdges.some(x => Math.abs(x + 6.5 - 220) < 1.5), 'Output glyph is drawn at the right edge')
// A connected cross-type wire adds a conversion ring.
const castSource = drawGraph.add(new PandaUI.BaseNode('Number source'))
castSource.addOutput('Value', 'number')
drawGraph.connect(castSource, 0, drawNode, 0)
const castGraphics = []
PandaUI.GraphCanvas.prototype.drawNode.call(drawCanvas, fakeContext(castGraphics), drawNode)
assert.ok(castGraphics.some(call => call.op === 'setLineDash' || call.op === 'stroke'), 'Conversion ring is painted')
// Turning icons off returns to the classic dots.
drawCanvas.appearance = context.PandaUINodeAppearance.normalize({ showPortIcons: false })
const dotGraphics = []
PandaUI.GraphCanvas.prototype.drawNode.call(drawCanvas, fakeContext(dotGraphics), drawNode)
assert.ok(dotGraphics.filter(call => call.op === 'arc').length >= 3, 'Classic port dots are painted when icons are off')
drawGraph.stop()

console.log('PASS: parameter types, casting, persistent input data, parameter nodes, cast node and port glyphs')

async function testSurfaceDomain () {
  const runtime = await require('../public/nodec/NodeC.js')()
  context.PandaUIReadSurfaceDomain = archive => runtime.nodecSurfaceDomain2D(archive)
  const surface = new runtime.PlaneSurface(runtime.Plane.worldXY(), [-4, 8], [10, 16])
  const face = runtime.Brep.createFromSurface(surface)
  const bounds = new runtime.BoundingBox([0, 0, 0], [1, 2, 3])
  const solid = runtime.Brep.createFromBoundingBox(bounds)
  const graph = new PandaUI.GraphDocument()
  graph.setStepMode(false)
  try {
    const packet = { __geo: 'panda.surface', data: surface.encode() }
    const facePacket = { __geo: 'panda.brep', data: face.encode() }
    const source = graph.add(PandaUI.createNode('param/surface'))
    const domain = graph.add(PandaUI.createNode('param/interval2d'))
    graph.connect(source, 0, domain, 0)
    const input = { path: ['{0}', '{2;1}'], datas: [packet, facePacket] }
    source.setOutputData(0, { _isDualData: true, display: { treeData: input } })
    domain.onExecute()
    const output = plain(domain.outputs[0]._data)
    assert.deepStrictEqual(output.path, input.path)
    assert.deepStrictEqual(output.datas, Array(2).fill({ __geo: 'panda.interval2d', data: [-4, 8, 10, 16] }))
    assert.equal(Cast.cast({ __geo: 'panda.brep', data: solid.encode() }, 'brep', 'Domain²'), undefined)

    require('../public/nodec/NodePackageExecution.js')
    const branch = items => ({ path0: ['{0}', items] })
    const solve = (nodeId, inputs) => {
      const result = global.PandaUIPackageExecution.execute(runtime, { version: 1, operation: 'native.solve', nodeId, inputs })
      assert.equal(result.status, 'completed', result.message)
      assert.deepStrictEqual(result.runtimeMessages.errors, [])
      return Object.values(result.outputs[0]).flatMap(tuple => tuple[1])
    }
    const tiles = solve('75ac008b-1bc2-4edd-b967-667d628b9d24', [branch([facePacket]), branch([2]), branch([3])])
    assert.equal(tiles.length, 6)
    assert.deepStrictEqual(tiles[0].data, [-4, 2, 10, 12])
    assert.deepStrictEqual(tiles[5].data, [2, 8, 14, 16])
    const subset = solve('6a9ccaab-1b03-484e-bbda-be9c81584a66', [branch([packet]), branch([packet])])
    assert.equal(subset.length, 1)
    assert.deepStrictEqual(runtime.nodecSurfaceDomain2D(subset[0].data), [-4, 8, 10, 16])
  } finally {
    graph.stop()
    solid.delete()
    bounds.delete()
    face.delete()
    surface.delete()
  }
  console.log('PASS: Surface to Domain² through editor ports, Divide Domain² and Isotrim')
}
testSurfaceDomain().catch(error => { console.error(error); process.exitCode = 1 })
