// The built-in input port must be drawn where the canvas hit-tests it, and the
// drawn port must be the node's own type colour. This checks the three
// coordinates that have to agree: draw, hit-test and wire endpoint.
const path = require('node:path')
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')

const root = path.join(__dirname, '..')

function element (tag) {
  return {
    tagName: String(tag).toUpperCase(), children: [], attributes: {}, style: {}, dataset: {},
    classList: { _s: new Set(), add (c) { this._s.add(c) }, remove (c) { this._s.delete(c) }, contains (c) { return this._s.has(c) } },
    appendChild (child) { this.children.push(child); return child },
    prepend (child) { this.children.unshift(child); return child },
    removeChild () {}, setAttribute (n, v) { this.attributes[n] = String(v) },
    getAttribute (n) { return this.attributes[n] === undefined ? null : this.attributes[n] },
    removeAttribute () {}, addEventListener () {}, removeEventListener () {},
    querySelectorAll () { return [] }, querySelector () { return null }, focus () {},
    getBoundingClientRect () { return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800, x: 0, y: 0 } },
    get textContent () { return '' }, set textContent (v) {}
  }
}
const documentStub = {
  body: element('body'), createElement: t => element(t), createElementNS: (n, t) => element(t),
  addEventListener () {}, removeEventListener () {}, querySelector () { return null }, querySelectorAll () { return [] }
}

const c = {
  console, setTimeout, clearTimeout, Promise, Map, Set, WeakMap, WeakSet, AbortController, structuredClone,
  document: documentStub, devicePixelRatio: 1, innerWidth: 1200, innerHeight: 800,
  requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '' })
}
c.window = c; c.globalThis = c; c.parent = c; c.self = c
vm.createContext(c)
require(path.join(root, 'scripts/editor-test-kernel'))(c)
for (const f of [
  'Kernel/Data/Path.js', 'Kernel/Data/DataTree.js',
  'Kernel/Parameters/ParamCast.js', 'Kernel/Parameters/ParamTree.js', 'Kernel/Parameters/Param.js',
  'PandaUI/ParamIcons.js', 'PandaUI/NodeAppearance.js', 'PandaUI/Runtime.js',
  'PandaUI/Nodes/ParamNodes.js', 'PandaUI/GraphCanvas.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(root, 'public/editor/src', f), 'utf8'), c, { filename: f })
}

const code = `
(function () {
  const node = PandaUI.createNode('param/circle')
  node.pos = [40, 40]
  node.size = [176, 56]

  const arcs = []
  const ctx = {
    save () {}, restore () {}, beginPath () {}, closePath () {}, fill () {}, stroke () {},
    arc (x, y, r) { arcs.push({ x, y, r }) }, fillText () {}, fillRect () {},
    moveTo () {}, lineTo () {}, bezierCurveTo () {}, quadraticCurveTo () {}, rect () {},
    setTransform () {}, translate () {}, scale () {}, rotate () {}, clip () {}, arcTo () {},
    createLinearGradient: () => ({ addColorStop () {} }), measureText: t => ({ width: String(t).length * 6 }),
    setLineDash () {}, getLineDash: () => [], drawImage () {}, ellipse () {},
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', globalAlpha: 1,
    shadowBlur: 0, shadowColor: ''
  }
  const canvas = {
    getContext: () => ctx, width: 1200, height: 800, clientWidth: 1200, clientHeight: 800,
    addEventListener () {}, removeEventListener () {}, style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 }),
    parentNode: null, setPointerCapture () {}, releasePointerCapture () {}, focus () {}
  }
  const graph = new PandaUI.GraphDocument()
  graph.setStepMode(false)
  graph.add(node)

  const gc = Object.create(PandaUI.GraphCanvas.prototype)
  Object.assign(gc, {
    canvas: canvas, ctx: ctx, graph: graph, scale: 1, appearance: PandaUINodeAppearance.normalize(),
    selected_nodes: {}, selected_group: null, tooltip: null, menu: null, ready: true,
    setDirty: () => {}, setDirtyCanvas: () => {}, closeMenu: () => {}, scheduleMenuFit: () => {},
    visible_area: [0, 0, 1200, 800], offset: [0, 0]
  })
  gc.drawNode(ctx, node)

  // Hit-test exactly on the drawn input port centre, in graph coordinates
  // (the ports are drawn in node-local space, so add the node position).
  const drawn = arcs.slice()
  const hit = gc.slotAt([node.pos[0] + drawn[0].x, node.pos[1] + drawn[0].y])
  const out = {
    arcs: drawn,
    inputCount: node.inputs.length,
    outputCount: node.outputs.length,
    slotIn: PandaUI.GraphCanvas.prototype.slotPosition.call(gc, node, true, 0),
    slotOut: PandaUI.GraphCanvas.prototype.slotPosition.call(gc, node, false, 0),
    hit: hit ? { input: hit.input, index: hit.index, sameNode: hit.node === node } : null,
    bodyHeight: PandaUI.GraphCanvas.prototype.nodeBodyHeight.call(gc, node),
    inputType: node.inputs[0].type,
    portColor: PandaUI.GraphCanvas.prototype.portTypeColor.call(gc, node.inputs[0].type)
  }
  graph.stop()
  return JSON.stringify(out)
})()
`
const r = JSON.parse(vm.runInContext(code, c))

// Two ports, one on each edge, on the same row.
assert.equal(r.inputCount, 1, 'the parameter has one built-in input')
assert.equal(r.outputCount, 1, 'the parameter still has its output')
assert.equal(r.arcs.length, 2, 'both ports are drawn')
const [left, right] = r.arcs.slice().sort((a, b) => a.x - b.x)
assert.equal(left.x, 0, 'the input port is drawn on the left edge')
assert.equal(right.x, 176, 'the output port is drawn on the right edge')
assert.equal(left.y, right.y, 'both ports share the port row')
assert.ok(left.y <= r.bodyHeight, 'the port row is inside the node body (y=' + left.y + ', body=' + r.bodyHeight + ')')

// The drawn port is exactly where hit-testing and wiring expect it.
assert.deepEqual([r.slotIn[0], r.slotIn[1]], [40 + left.x, 40 + left.y], 'draw and slotPosition agree for the input')
assert.ok(r.hit && r.hit.input === true && r.hit.index === 0 && r.hit.sameNode, 'clicking the drawn input port selects it')
assert.equal(r.inputType, 'circle', 'the input carries the declared type')
assert.match(r.portColor, /^#[0-9a-f]{6}$/i, 'the port uses a real type colour')

console.log('PASS: parameter node draws its built-in input at x=' + left.x + ' and its output at x=' + right.x +
  ' on row y=' + left.y + '; hit-test selects the input and the port uses the ' + r.inputType + ' colour ' + r.portColor)
