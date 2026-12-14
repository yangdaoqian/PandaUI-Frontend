import { reactive } from 'vue'

export default class ViewportOverlayState {
  #actions = new Map()
  #pick = null
  #timer = null
  state = reactive({ menu: null, selection: null, modeling: null, pnurbsEdit: null, pointer: '', status: '', gpu: null })
  constructor () {
    this.state.snaps = { End: true, Near: false, Point: true, Mid: false, Cen: false, Int: false, Perp: false, Tan: false, Quad: false, Knot: false, Vertex: false, Project: false, Disable: false }
    this.state.snapHit = null
  }

  setActions (actions) { this.#actions = new Map(Object.entries(actions)) }
  dispatch (action) {
    if (action.type === 'toggle-snap' && Object.hasOwn(this.state.snaps, action.name)) {
      this.state.snaps[action.name] = !this.state.snaps[action.name]
      this.state.snapHit = null
      return
    }
    if (action.type === 'pick-candidate') {
      const pick = this.#pick
      this.hideMenu()
      return pick?.(action.index)
    }
    return this.#actions.get(action.type)?.(action)
  }
  showMenu (items, x, y) { this.#pick = null; this.state.menu = { items, x, y } }
  showPickMenu (labels, x, y, pick) {
    this.clearSelection()
    this.#pick = pick
    const items = labels.map((label, index) => ({ type: 'pick-candidate', label, index }))
    this.state.menu = { kind: 'pick', items: [{ heading: 'Select object' }, ...items], x: x + 8, y: y + 8 }
  }
  hideMenu () { this.#pick = null; this.state.menu = null }
  showSelection (rows, x, y) {
    this.clearSelection()
    this.state.selection = { rows, x: x + 12, y: y + 12 }
    this.#timer = setTimeout(() => this.clearSelection(), 1000)
  }
  clearSelection () { clearTimeout(this.#timer); this.#timer = null; this.state.selection = null }
  dispose () { this.clearSelection(); this.hideMenu(); this.state.modeling = null; this.state.pnurbsEdit = null; this.state.snapHit = null; this.state.status = ''; this.#actions.clear() }
}
