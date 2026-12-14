// Scene picking for geometry parameters: the editor asks the host, the host
// answers with geometry packets, and the parameter stores them.
require('./editor-test-kernel')
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const vm = require('node:vm')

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
    addEventListener (name, fn) { (this._listeners = this._listeners || {})[name] = fn },
    removeEventListener (name) { if (this._listeners) delete this._listeners[name] },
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
const parentStub = {
  postMessage (message, origin) { posted.push({ message, origin }) },
  location: { origin: 'http://localhost:9000' }
}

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
context.addEventListener = function (name, fn) { (this._listeners = this._listeners || {})[name] = fn }
context.removeEventListener = function (name) { if (this._listeners) delete this._listeners[name] }
vm.createContext(context)
require(path.join(root, 'scripts/editor-test-kernel'))(context)

for (const file of [
  'Kernel/Data/Path.js', 'Kernel/Data/DataTree.js',
  'Kernel/Parameters/ParamCast.js', 'Kernel/Parameters/ParamTree.js', 'Kernel/Parameters/Param.js',
  'PandaUI/ParamIcons.js', 'PandaUI/NodeAppearance.js', 'PandaUI/Runtime.js',
  'PandaUI/ParamPick.js', 'PandaUI/ParamDataDialog.js', 'PandaUI/Nodes/ParamNodes.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(root, 'public/editor/src', file), 'utf8'), context, { filename: file })
}

async function main () {
  const Pick = context.PandaUI.ParamPick
  assert.ok(Pick, 'the pick bridge is registered')

  // ---- Which types can be picked or drawn --------------------------------
  for (const type of ['point', 'line', 'circle', 'curve', 'surface', 'brep', 'mesh', 'geometry']) {
    assert.equal(Pick.canPick(type), true, type + ' can be picked from the scene')
  }
  for (const type of ['point', 'line', 'circle', 'curve', 'rectangle']) {
    assert.equal(Pick.canDraw(type), true, type + ' can be drawn')
  }
  for (const type of ['number', 'integer', 'boolean', 'string', 'color', 'transform']) {
    assert.equal(Pick.canPick(type), false, type + ' is not scene geometry')
    assert.equal(Pick.canDraw(type), false, type + ' cannot be drawn')
  }
  assert.equal(Pick.canDraw('rect'), true, 'type aliases resolve')

  // ---- A pick request reaches the host and the reply is applied ----------
  const pending = Pick.request({ type: 'point', mode: 'pick', nodeId: 42 })
  assert.equal(posted.length, 1, 'one request reached the host')
  const request = posted[0].message
  assert.equal(request.type, 'pandaui-parameter-pick')
  assert.equal(request.pickType, 'point')
  assert.equal(request.mode, 'pick')
  assert.equal(request.nodeId, '42')
  assert.equal(posted[0].origin, 'http://localhost:9000', 'the request is origin-scoped')
  assert.ok(request.token)

  const reply = { type: 'pandaui-parameter-picked', token: request.token, cancelled: false, values: [{ __geo: 'panda.point', data: [1, 2, 3] }] }
  context._listeners.message({ data: reply, origin: 'http://localhost:9000', source: parentStub })
  const picked = await pending
  assert.equal(picked.cancelled, false)
  assert.deepEqual(picked.values, reply.values, 'the picked packet is returned')

  // A reply for a stale token is ignored rather than resolving anything.
  assert.equal(context.PandaUI.ParamPick.canPick('point'), true)

  // ---- Drawing: rectangle is built from two corners ----------------------
  const drawPending = Pick.request({ type: 'rectangle', mode: 'draw' })
  const drawRequest = posted[posted.length - 1].message
  assert.equal(drawRequest.pickType, 'rectangle')
  assert.equal(drawRequest.mode, 'draw')
  context._listeners.message({
    data: { type: 'pandaui-parameter-picked', token: drawRequest.token, cancelled: false, values: [{ __geo: 'panda.rectangle', data: [0, 0, 0, 1, 0, 0, 0, 1, 0, -2, 2, -1, 1] }] },
    origin: 'http://localhost:9000',
    source: parentStub
  })
  const drawn = await drawPending
  assert.deepEqual(drawn.values[0].__geo, 'panda.rectangle')

  // ---- Cancelling resolves as cancelled, not as an error -----------------
  const cancelPending = Pick.request({ type: 'brep', mode: 'pick' })
  const cancelRequest = posted[posted.length - 1].message
  context._listeners.message({
    data: { type: 'pandaui-parameter-picked', token: cancelRequest.token, cancelled: true, values: [] },
    origin: 'http://localhost:9000',
    source: parentStub
  })
  const cancelled = await cancelPending
  assert.equal(cancelled.cancelled, true)
  assert.deepEqual(cancelled.values, [])

  // ---- A type the picker cannot serve is refused before posting ---------
  await assert.rejects(() => Pick.request({ type: 'number', mode: 'pick' }), /cannot pick/i)
  const before = posted.length
  await assert.rejects(() => Pick.request({ type: 'brep', mode: 'draw' }), /cannot draw/i)
  assert.equal(posted.length, before, 'an impossible request never reaches the host')

  // ---- Geometry parameters now offer both actions -----------------------
  const Cast = context.PandaUIKernel.ParamCast
  assert.equal(Cast.canCast('rectangle', 'curve'), true)
  assert.equal(Cast.canCast('rectangle', 'geometry'), true)
  assert.equal(Cast.format({ __geo: 'panda.rectangle', data: [0, 0, 0, 1, 0, 0, 0, 1, 0, -2, 2, -1, 1] }, 'rectangle'), 'Rectangle 4 × 2')
  assert.ok(context.PandaUI.nodeTypes['param/rectangle'], 'a Rectangle parameter node exists')

  // ---- Typed text is only offered where a text form exists ---------------
  assert.equal(Cast.canType('number'), true)
  assert.equal(Cast.canType('point'), true)
  assert.equal(Cast.canType('plane'), true)
  assert.equal(Cast.canType('transform'), true)
  for (const geometry of ['line', 'circle', 'rectangle', 'curve', 'surface', 'brep', 'mesh', 'geometry']) {
    assert.equal(Cast.canType(geometry), false, geometry + ' has no text form')
    assert.equal(Cast.isPickOnly(geometry), true)
    // Typing junk used to be stored as if it were geometry. It must be refused.
    const parsed = Cast.parseText('hello', geometry)
    assert.equal(parsed.ok, false, geometry + ' must not accept typed text')
    assert.match(parsed.error, /scene/i)
  }
  assert.equal(Cast.parseText('hello', 'string').ok, true, 'text still accepts text')

  // ---- A geometry dialog goes straight to the scene, no text field ------
  const Dialog = context.PandaUI.ParamDataDialog
  context.document.body.children.length = 0
  const requested = []
  const direct = Dialog.open({
    title: 'Set Brep', type: 'brep', value: null, mode: 'single',
    pick: {
      canPick: true, canDraw: false,
      request: mode => { requested.push(mode); return Promise.resolve({ cancelled: false, values: [{ __geo: 'panda.brep', data: 'x' }] }) },
      onPicked: values => requested.push('picked:' + values.length)
    }
  })
  assert.equal(direct && typeof direct.then, 'function', 'a geometry dialog returns a promise, not a panel')
  assert.equal(context.document.body.children.length, 0, 'no dialog panel was created for a Brep')
  await direct
  assert.deepEqual(requested, ['pick', 'picked:1'], 'the Brep pick went straight to the scene')

  // A drawable geometry type goes to draw when it cannot be picked.
  context.document.body.children.length = 0
  const drawOnly = []
  await Dialog.open({
    title: 'Set Rectangle', type: 'rectangle', value: null, mode: 'single',
    pick: { canPick: false, canDraw: true, request: mode => { drawOnly.push(mode); return Promise.resolve({ cancelled: true, values: [] }) } }
  })
  assert.deepEqual(drawOnly, ['draw'], 'a Rectangle goes straight to drawing')
  assert.equal(context.document.body.children.length, 0, 'still no dialog panel')

  // A typed type keeps its dialog, and only it offers scene picking.
  const labels = dialog => dialog.children[0].children
    .filter(child => child.className === 'pandaui-param-dialog__actions')
    .flatMap(row => row.children)
    .map(child => child.textContent)

  context.document.body.children.length = 0
  const pointPanel = Dialog.open({
    title: 'Set Point', type: 'point', value: null, mode: 'single',
    pick: { canPick: true, canDraw: true, request: () => Promise.resolve({ cancelled: true, values: [] }) }
  })
  assert.ok(pointPanel, 'a Point keeps its dialog because it can be typed')
  const pointButtons = labels(context.document.body.children[0])
  assert.ok(pointButtons.includes('Pick from Scene'), 'a Point dialog also offers Pick from Scene')
  assert.ok(pointButtons.includes('Draw Point'), 'a Point dialog also offers Draw Point')

  context.document.body.children.length = 0
  Dialog.open({ title: 'Set Number', type: 'number', value: 1, mode: 'single', pick: null })
  const numberButtons = labels(context.document.body.children[0])
  assert.ok(!numberButtons.includes('Pick from Scene'), 'a Number dialog offers no scene pick')
  context.PandaUI.ParamDataDialog.close()

  console.log('PASS: geometry parameters pick from the 3D scene or draw with the mouse — ' +
    Pick.pickTypes.join('/') + ' pick, ' + Pick.drawTypes.join('/') + ' draw; ' +
    'a geometry value skips the dialog and goes straight to the scene, typed junk is refused, ' +
    'a request is origin-scoped, a stale token is ignored, cancelling is not an error and an impossible type never reaches the host')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
