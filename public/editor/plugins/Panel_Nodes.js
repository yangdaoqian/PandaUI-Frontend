(function (PandaUI, global) {
  'use strict'
  var panels = { PROPERTIES: 'Properties', ANNOTATIONS: 'Annotations', DOCUMENT: 'Document', HISTORY: 'History', LAYER: 'Layers', VIEW_PRESET: 'Views', CAMERA: 'Camera', VIEW: 'Display', MATERIAL: 'Materials', EDITOR: 'Editor', PLUGINS: 'Plugins' }
  var signature = ''
  Object.keys(panels).forEach(function (key) {
    function PanelNode () {
      this.properties = { panelId: key }
      this.size = [key === 'MATERIAL' || key === 'DOCUMENT' || key === 'EDITOR' ? 420 : 360, key === 'EDITOR' ? 660 : key === 'DOCUMENT' ? 560 : 480]
    }
    PanelNode.title = panels[key]
    PanelNode.desc = panels[key] + ' settings'
    PanelNode.prototype.panelId = key
    PanelNode.prototype.resizable = false
    PanelNode.prototype.getMinimumSize = function () { return [300, 180] }
    PanelNode.prototype.computeSize = function () { return this.size }
    PanelNode.prototype.onExecute = function () {}
    PandaUI.registerNode('Panels/' + panels[key], PanelNode)
  })

  // Panels have no graph ports. Their frame and HTML controls share this
  // screen-space rectangle, including when restoring old graph documents.
  global.PandaUIPanelRects = function (canvas) {
    var rects = new Map()
    if (!global.frameElement || !global.parent.PandaUIUpdatePanelNodes) return rects
    var bounds = canvas.canvas.getBoundingClientRect()
    var nodes = canvas.graph._nodes.filter(function (node) { return node.panelId })
    var columns = bounds.width >= 780 ? 2 : 1
    var gap = 8, header = PandaUI.NODE_TITLE_HEIGHT
    nodes.forEach(function (node, index) {
      var column = index % columns, row = Math.floor(index / columns)
      var rows = Math.ceil((nodes.length - column) / columns)
      var available = Math.max(header, (bounds.height - gap) / rows - gap)
      var width = Math.max(1, Math.min(node.size[0], (bounds.width - gap) / columns - gap))
      var height = node.flags && node.flags.collapsed ? header : Math.min(node.size[1] + header, available)
      var x = column ? bounds.width - width - gap : gap
      var y = gap + row * (available + gap)
      var position = node.properties.panelPosition
      if (Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)) {
        x = position[0]; y = position[1]
      }
      rects.set(node, { x: Math.max(0, Math.min(x, bounds.width - width)), y: Math.max(0, Math.min(y, bounds.height - height)), width: width, height: height })
    })
    return rects
  }

  global.PandaUISyncPanelNodes = function (canvas, force) {
    if (!global.parent.PandaUIUpdatePanelNodes || !canvas || !canvas.graph) return
    var frame = global.frameElement.getBoundingClientRect()
    var bounds = canvas.canvas.getBoundingClientRect()
    var layouts = []
    var rects = !force && canvas.panelRects || global.PandaUIPanelRects(canvas)
    rects.forEach(function (rect, node) {
      layouts.push({
        panelId: node.panelId, nodeId: String(node.id),
        left: frame.left + bounds.left + rect.x + 4,
        top: frame.top + bounds.top + rect.y + PandaUI.NODE_TITLE_HEIGHT + 2,
        width: Math.max(1, rect.width - 8), height: Math.max(1, rect.height - PandaUI.NODE_TITLE_HEIGHT - 6), scale: 1,
        selected: Boolean(canvas.selected_nodes[node.id]),
        visible: !(node.flags && node.flags.collapsed)
      })
    })
    var next = JSON.stringify(layouts)
    if (!force && signature === next) return
    signature = next
    global.parent.PandaUIUpdatePanelNodes(layouts)
  }

  global.PandaUIOpenPanelNode = function (key) {
    if (!panels[key] || !global.graph || !global.graphcanvas) return false
    var node = global.graph._nodes.find(function (candidate) { return candidate.panelId === key })
    if (!node) {
      node = global.graph.add(PandaUI.createNode('Panels/' + panels[key]))
      global.graph.commitHistory('add-panel-node')
    }
    node.flags = node.flags || {}
    node.flags.collapsed = false
    global.graphcanvas.setEditorMode(true)
    global.graphcanvas.selectNode(node)
    global.PandaUISyncPanelNodes(global.graphcanvas, true)
    return true
  }
  global.PandaUIClosePanelNodes = function (key) {
    global.graph._nodes.slice().filter(function (node) { return node.panelId === key }).forEach(function (node) { global.graph.remove(node) })
    global.graph.commitHistory('remove-panel-node')
    global.PandaUISyncPanelNodes(global.graphcanvas, true)
  }
})(window.PandaUI, window)
