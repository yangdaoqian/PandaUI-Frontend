// The node right-click menu is flat: parameter types, cast types, per-port
// disconnect entries and runtime messages all appear at the first level, with no
// "… >" submenu entries.
require('./editor-test-kernel')
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')

function element (tag) {
  const node = {
    tagName: String(tag).toUpperCase(),
    children: [],
    attributes: {},
    style: {},
    dataset: {},
    classList: { _set: new Set(), add (c) { this._set.add(c) }, remove (c) { this._set.delete(c) }, contains (c) { return this._set.has(c) } },
    appendChild (child) { this.children.push(child); child.parentNode = this; return child },
    prepend (child) { this.children.unshift(child); child.parentNode = this; return child },
    removeChild (child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); return child },
    setAttribute (name, value) { this.attributes[name] = String(value) },
    getAttribute (name) { return this.attributes[name] === undefined ? null : this.attributes[name] },
    removeAttribute (name) { delete this.attributes[name] },
    addEventListener () {},
    removeEventListener () {},
    querySelectorAll () { return [] },
    querySelector () { return null },
    getBoundingClientRect () { return { left: 0, top: 0, right: 200, bottom: 200, width: 200, height: 200, x: 0, y: 0 } },
    focus () {},
    get textContent () { return this._text === undefined ? this.children.map(c => c.textContent).join('') : this._text },
    set textContent (value) { this._text = String(value); this.children.length = 0 }
  }
  return node
}

const documentStub = {
  body: element('body'),
  createElement: tag => element(tag),
  createElementNS: (ns, tag) => element(tag),
  addEventListener () {},
  removeEventListener () {},
  querySelector () { return null },
  querySelectorAll () { return [] }
}

const context = {
  console, setTimeout, clearTimeout, Promise, Map, Set, WeakMap, WeakSet, AbortController,
  structuredClone, Math, Date, JSON, Object, Array, String, Number, Boolean, Error, RegExp,
  document: documentStub, requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout,
  devicePixelRatio: 1, innerWidth: 1600, innerHeight: 900, getComputedStyle: () => ({ getPropertyValue: () => '' })
}
context.window = context
context.globalThis = context
context.parent = context
context.self = context
vm.createContext(context)
require(path.join(root, 'scripts/editor-test-kernel'))(context)

for (const file of [
  'Kernel/Data/Path.js', 'Kernel/Data/DataTree.js',
  'Kernel/Parameters/ParamCast.js', 'Kernel/Parameters/ParamTree.js', 'Kernel/Parameters/Param.js',
  'PandaUI/ParamIcons.js', 'PandaUI/NodeAppearance.js', 'PandaUI/Runtime.js',
  'PandaUI/Nodes/ParamNodes.js', 'PandaUI/GraphCanvas.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(root, 'public/editor/src', file), 'utf8'), context, { filename: file })
}

const code = `
(function () {
  function labelsOf(menu) {
    return menu.children
      .filter(child => child.tagName === 'BUTTON')
      .map(child => child.textContent)
  }
  function headingsOf(menu) {
    return menu.children
      .filter(child => child.className === 'pandaui-node-menu__section')
      .map(child => child.textContent)
  }

  const graph = new PandaUI.GraphDocument()
  graph.setStepMode(false)
  const node = graph.add(PandaUI.createNode('param/point'))
  const castNode = graph.add(PandaUI.createNode('param/cast'))

  const canvas = Object.create(PandaUI.GraphCanvas.prototype)
  Object.assign(canvas, {
    graph: graph,
    selected_nodes: {},
    tooltip: null,
    setDirty: () => {},
    closeMenu: () => {},
    scheduleMenuFit: () => {},
    fitMenuToCanvas: () => {},
    setDirtyCanvas: () => {},
    ready: true,
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }), clientWidth: 1600, clientHeight: 900 }
  })

  const pointMenu = canvas.createMenu(10, 10)
  PandaUI.GraphCanvas.prototype.showNodeMenu.call(canvas, 10, 10, node)
  const pointLabels = labelsOf(canvas.menu)
  const pointHeadings = headingsOf(canvas.menu)

  const castMenu = canvas.createMenu(10, 10)
  PandaUI.GraphCanvas.prototype.showNodeMenu.call(canvas, 10, 10, castNode)
  const castLabels = labelsOf(canvas.menu)
  const castHeadings = headingsOf(canvas.menu)

  // A port menu carries port actions only: no route back into the node menu and
  // therefore no way to retype a port that its node already declared.
  const outputMenu = canvas.createMenu(10, 10)
  PandaUI.GraphCanvas.prototype.showPortMenu.call(canvas, 10, 10, { node: node, input: false, index: 0 })
  const outputLabels = labelsOf(canvas.menu)

  const inputMenu = canvas.createMenu(10, 10)
  PandaUI.GraphCanvas.prototype.showPortMenu.call(canvas, 10, 10, { node: node, input: true, index: 0 })
  const inputLabels = labelsOf(canvas.menu)

  graph.stop()
  return JSON.stringify({
    pointLabels: pointLabels,
    pointHeadings: pointHeadings,
    castLabels: castLabels,
    castHeadings: castHeadings,
    outputLabels: outputLabels,
    inputLabels: inputLabels,
    parameterTypes: PandaUI.ParameterNodes.keys.map(key => PandaUI.ParameterNodes.label(key))
  })
})()
`
const result = JSON.parse(vm.runInContext(code, context))

// A port menu offers only port actions, so a port's type cannot be changed from it.
for (const [label, labels] of [['output', result.outputLabels], ['input', result.inputLabels]]) {
  assert.ok(!labels.some(entry => /node menu/i.test(entry)),
    'the ' + label + ' port menu must not link back into the node menu')
  for (const type of result.parameterTypes) {
    assert.ok(!labels.some(entry => entry.replace(/^● /, '') === type),
      'the ' + label + ' port menu must not offer the "' + type + '" parameter type')
  }
}
// The port menu still carries its own actions.
assert.ok(result.outputLabels.some(entry => entry === 'Create Parameter'), 'the output menu can create a parameter')
for (const labels of [result.pointLabels, result.inputLabels, result.outputLabels]) assert.ok(labels.includes('Add to Scene'))
assert.ok(result.inputLabels.some(entry => entry.startsWith('Set ')), 'the input menu can set a value')
assert.ok(result.inputLabels.some(entry => entry === 'Extract Parameter'), 'the input menu can extract a parameter')

// No submenu entries anywhere in the node menu.
const submenuLabels = result.pointLabels.concat(result.castLabels).filter(label => label.trim().endsWith('>'))
assert.deepStrictEqual(submenuLabels, [], 'the node menu lists actions inline, with no "… >" submenus')

// Every parameter type is reachable at the first level.
for (const label of result.parameterTypes) {
  assert.ok(result.pointLabels.some(entry => entry.replace(/^● /, '') === label),
    'parameter type "' + label + '" must be listed inline')
}
assert.ok(result.pointHeadings.includes('Parameter type'), 'the types sit under a Parameter type heading')

// Every cast type is reachable at the first level too, in both directions.
for (const label of result.parameterTypes) {
  if (label === 'Any') continue
  assert.ok(result.castLabels.some(entry => entry.replace(/^● /, '') === label),
    'cast type "' + label + '" must be listed inline')
}
for (const heading of ['Convert from', 'Convert to']) {
  assert.ok(result.castHeadings.includes(heading), heading + ' must be a first-level section')
}

// Disconnect and runtime sections are inline as well.
assert.ok(result.castHeadings.includes('Disconnect input'), 'per-input disconnect sits at the first level')
// A parameter has exactly one input, so there is no port to add or remove.
assert.ok(!result.pointHeadings.includes('Inputs'), 'a parameter shows no input-port section')
assert.ok(!result.pointLabels.some(entry => /input port|remove input/i.test(entry)),
  'a parameter offers no add/remove input-port actions')
assert.ok(result.pointHeadings.includes('Runtime information'), 'runtime messages sit at the first level')

console.log('PASS: node menu is flat — ' + result.parameterTypes.length +
  ' parameter types, both cast type lists, disconnect entries and runtime information all appear inline with no "… >" submenu entries; port menus offer port actions only, with no route to change a declared type')
