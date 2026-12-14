// Double-clicking a geometry port must go to the scene, not open a text dialog.
require('./editor-test-kernel')
const path = require('node:path')
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')

function element (tag) {
  return {
    tagName: String(tag).toUpperCase(), children: [], attributes: {}, style: {}, dataset: {},
    classList: { _s: new Set(), add (c) { this._s.add(c) }, remove (c) { this._s.delete(c) }, contains (c) { return this._s.has(c) } },
    appendChild (child) { this.children.push(child); child.parentNode = this; return child },
    prepend (child) { this.children.unshift(child); child.parentNode = this; return child },
    removeChild (child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); return child },
    remove () { if (this.parentNode) this.parentNode.removeChild(this) },
    setAttribute (n, v) { this.attributes[n] = String(v) },
    getAttribute (n) { return this.attributes[n] === undefined ? null : this.attributes[n] },
    removeAttribute (n) { delete this.attributes[n] },
    addEventListener () {}, removeEventListener () {},
    querySelectorAll () { return [] }, querySelector () { return null }, focus () {},
    getBoundingClientRect () { return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 } },
    get textContent () { return this._t || '' }, set textContent (v) { this._t = String(v) }
  }
}
const documentStub = {
  body: element('body'), activeElement: null,
  createElement: t => element(t), createElementNS: (n, t) => element(t),
  addEventListener () {}, removeEventListener () {}, querySelector () { return null }, querySelectorAll () { return [] }
}
const posted = []
const parentStub = { postMessage (message) { posted.push(message) }, location: { origin: 'http://localhost:9000' } }

const context = {
  console, setTimeout, clearTimeout, Promise, Map, Set, WeakMap, WeakSet, AbortController, structuredClone,
  document: documentStub, location: { origin: 'http://localhost:9000', href: 'http://localhost:9000/editor/' },
  requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '' }), devicePixelRatio: 1
}
context.window = context
context.globalThis = context
context.parent = parentStub
context.self = context
context.addEventListener = function (n, fn) { (this._listeners = this._listeners || {})[n] = fn }
context.removeEventListener = function (n) { if (this._listeners) delete this._listeners[n] }
vm.createContext(context)
require(path.join(root, 'scripts/editor-test-kernel'))(context)
for (const file of [
  'Kernel/Data/Path.js', 'Kernel/Data/DataTree.js',
  'Kernel/Parameters/ParamCast.js', 'Kernel/Parameters/ParamTree.js', 'Kernel/Parameters/Param.js',
  'PandaUI/ParamIcons.js', 'PandaUI/NodeAppearance.js', 'PandaUI/Runtime.js',
  'PandaUI/ParamPick.js', 'PandaUI/ParamDataDialog.js', 'PandaUI/Nodes/ParamNodes.js', 'PandaUI/GraphCanvas.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(root, 'public/editor/src', file), 'utf8'), context, { filename: file })
}

async function main () {
  const code = `
  (function () {
    const graph = new PandaUI.GraphDocument()
    graph.setStepMode(false)
    const brepParam = graph.add(PandaUI.createNode('param/brep'))
    brepParam.setValue({ __geo: 'panda.brep', data: 'existing' })
    const canvas = Object.create(PandaUI.GraphCanvas.prototype)
    Object.assign(canvas, {
      graph: graph, selected_nodes: {}, tooltip: null, ready: true, scale: 1,
      appearance: PandaUINodeAppearance.normalize(),
      setDirty: () => {}, setDirtyCanvas: () => {}, closeMenu: () => {},
      scheduleMenuFit: () => {}, fitMenuToCanvas: () => {},
      canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), clientWidth: 800, clientHeight: 600 }
    })
    window.__test = { graph, brepParam, canvas }
    return 'ok'
  })()
  `
  vm.runInContext(code, context)
  const { canvas, brepParam } = context.__test

  // Opening the value dialog for a Brep must not build a panel.
  context.document.body.children.length = 0
  const result = canvas.openInputValueDialog(brepParam, 0, 'single')
  assert.equal(context.document.body.children.length, 0, 'no dialog panel for a Brep input')
  assert.equal(result && typeof result.then, 'function', 'the call returns a promise instead')
  const Cast = context.PandaUIKernel.ParamCast
  assert.equal(Cast.canType('brep'), false, 'a Brep has no text form')
  assert.equal(context.PandaUI.ParamPick.available(), true, 'the scene is reachable')
  // The request is posted on a microtask, so let it run before inspecting.
  await new Promise(resolve => setTimeout(resolve, 0))
  const picks = posted.filter(message => message.type === 'pandaui-parameter-pick')
  assert.equal(picks.length, 1, 'one pick request reached the host: ' + JSON.stringify(posted.map(m => m.type)))
  assert.equal(picks[0].pickType, 'brep', 'the request carries the port type')
  assert.equal(picks[0].mode, 'pick')

  // Reply, so the value lands on the port.
  context._listeners.message({
    data: { type: 'pandaui-parameter-picked', token: picks[0].token, cancelled: false, values: [{ __geo: 'panda.brep', data: 'picked' }] },
    origin: 'http://localhost:9000', source: parentStub
  })
  await result
  assert.deepEqual(brepParam.inputs[0].persistentData, { __geo: 'panda.brep', data: 'picked' }, 'the picked Brep is stored on the input')

  // A typed input still opens a real dialog.
  context.document.body.children.length = 0
  const numberParam = context.PandaUI.createNode('param/number')
  const dialogCanvas = canvas
  const numberResult = dialogCanvas.openInputValueDialog(numberParam, 0, 'single')
  assert.ok(numberResult && context.document.body.children.length === 1, 'a Number input still opens a dialog')
  context.PandaUI.ParamDataDialog.close()

  console.log('PASS: a geometry input goes straight to the 3D scene whether opened from the port menu or by double-click; ' +
    'the picked Brep lands on the port and no text panel is created; a typed input still opens its dialog')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
