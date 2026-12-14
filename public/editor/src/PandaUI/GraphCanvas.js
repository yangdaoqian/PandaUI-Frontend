(function (global) {
  'use strict'
  var PandaUI = global.PandaUI
  var NodeAppearance = global.PandaUINodeAppearance
  if (!PandaUI || !PandaUI.GraphDocument) throw new Error('PandaUI Runtime must be loaded before GraphCanvas.')
  var GraphDocument = PandaUI.GraphDocument
  var GraphGroup = PandaUI.GraphGroup
  function ensureGroups (graph) { return graph._groups || (graph._groups = []) }
  var portTypeAliases = Object.assign(Object.create(null), { float: 'number', double: 'number', decimal: 'number', int: 'integer', int32: 'integer', bool: 'boolean', text: 'string', vec2: 'vector', vec3: 'vector', vec4: 'vector', vector3d: 'vector', point3d: 'point', nurbscurve: 'curve', polycurve: 'curve', polyline: 'curve', linecurve: 'line', nurbssurface: 'surface', polysurface: 'brep', matrix: 'transform', matrix4: 'transform', xform: 'transform', colour: 'color', object: 'generic', any: 'generic', action: 'event' })
  var portTypeColors = Object.assign(Object.create(null), { generic: '#657080', number: '#936519', integer: '#987b25', boolean: '#a34255', string: '#7d5297', vector: '#347642', point: '#b15139', plane: '#237a83', line: '#277d9e', circle: '#42699d', curve: '#245e9d', surface: '#90557f', brep: '#53498e', mesh: '#347e70', geometry: '#566477', transform: '#7c5185', color: '#a84678', event: '#a4622d', array: '#5f7d8c', table: '#5d7085', interval: '#6f7f3d', interval2d: '#71854a', rectangle: '#7a6a45', box: '#7d6748', group: '#63707d', quat: '#7a5b8d', path: '#4f7280', material: '#8a5c6d', texture: '#8b6a4f', field: '#4d7a72', location: '#a0623a', time: '#6a6f92', guid: '#6d6a5d', clippingplane: '#5c6f84', scene_object: '#5a6f7e', pnurbs: '#6b7f8a', subd: '#6b7f8a' })

  function paramCast () { return global.PandaUIKernel && global.PandaUIKernel.ParamCast }
  function paramTree () { return global.PandaUIKernel && global.PandaUIKernel.ParamTree }

  function executionStatus (node) {
    var state = node && node._executionState || 'ready'
    if (state === 'running') return { label: 'Computing ' + formatElapsed(node), color: '#ffc247' }
    var mesh = node && node._meshTiming
    if (mesh && mesh.pending) return { label: 'Meshing ' + formatDuration(performance.now() - mesh.started), color: '#ffc247' }
    var meshLabel = mesh ? ' · ' + (mesh.outcome === 'complete' ? 'Meshed' : 'Meshing ' + mesh.outcome) + ' ' + formatDuration(mesh.elapsed) : ''
    if (state === 'success') return { label: 'Computed' + meshLabel, color: '#42c98b' }
    if (state === 'error') return { label: 'Error', color: '#ff5252' }
    if (state === 'aborting') return { label: 'Aborting', color: '#ffc247' }
    if (state === 'warning') return { label: 'Warning' + meshLabel, color: '#e6a23c' }
    return { label: 'Ready to Compute', color: '#ffffff' }
  }

  function formatElapsed (node) {
    var elapsed = Number(node && node._executionElapsedMs)
    if ((!isFinite(elapsed) || elapsed < 0) && node && node._executionStartedAt) elapsed = Math.max(0, Date.now() - node._executionStartedAt)
    if (!isFinite(elapsed) || elapsed < 0) elapsed = 0
    return formatDuration(elapsed)
  }

  function formatDuration (elapsed) {
    return elapsed >= 1000 ? (elapsed / 1000).toFixed(1) + ' s' : Math.round(elapsed) + ' ms'
  }

  // Parameter nodes draw as one compact pill instead of a card with a header band.
  //
  // The old shape spent a 28px title row on the type name and then repeated that
  // same name as a label under both ports, with an empty body underneath - three
  // copies of "Curve" and a lot of dead space. A parameter carries exactly one
  // value in and one out, so a single row is enough: type name, an edge chip on
  // each side, and the stored value beside the name when it adds anything.
  //
  // The node's saved size is left alone (documents keep their historical [w, h]);
  // nodeBodyHeight() reports the pill's real height instead, so hit-testing,
  // fit-to-view and link endpoints all follow without touching saved documents.
  var COMPACT_NODE_BODY_HEIGHT = 8
  function compactNodeHeight () { return PandaUI.NODE_TITLE_HEIGHT + COMPACT_NODE_BODY_HEIGHT }

  function GraphCanvas (container, graph) {
    this.container = typeof container === 'string' ? document.querySelector(container) : container
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'pandaui-node-canvas'
    this.canvas.tabIndex = 0
    this.container.appendChild(this.canvas)
    this.context = this.canvas.getContext('2d')
    this.graph = graph
    this.graph.attachCanvas(this)
    this.selected_nodes = {}
    this.selected_group = null
    this.selectionRect = null
    this.hoveredNodeId = null
    this.hoveredLinkId = null
    this.clipboardOffset = 0
    this.snapToGrid = false
    this.gridSize = 10
    this.renderGroups = true
    this.offset = [0, 0]
    this.scale = 1
    this.ds = { scale: 1, offset: this.offset }
    this.graph_mouse = [0, 0]
    this.pointer = null
    this.connecting = null
    this._edgePanHandle = null
    this._edgePanUsesAnimationFrame = false
    this._edgePanPointer = null
    this.lastRightDragMoved = false
    this.dirty = true
    this.clear_background_color = 'transparent'
    this.background_image = null
    this.render_canvas_border = false
    this.onDrawBackground = null
    this.onDrawForeground = null
    this.onDropItem = null
    this.visible_area = [0, 0, 0, 0]
    this.low_quality = false
    this.editorModeActive = true
    this._modeLayoutNodes = new WeakSet()
    this.appearance = NodeAppearance.normalize()
    this.paramIcons = PandaUI.ParamIcons || global.PandaUIParamIcons || null
    var kernel = global.PandaUIKernel || {}
    var ensureAttributes = function (node) { return node && typeof node.getNodeAttributes === 'function' ? node.getNodeAttributes() : node && node._attributes }
    this.renderer = typeof kernel.CanvasRenderer === 'function' ? new kernel.CanvasRenderer(this, ensureAttributes) : null
    this.interactionController = typeof kernel.CanvasInteractionController === 'function' ? new kernel.CanvasInteractionController(this, ensureAttributes) : null
    this.bindEvents()
    this.tooltip = typeof PandaUI.NodeTooltip === 'function' ? new PandaUI.NodeTooltip(this) : null
    this.resize()
    this.animate()
  }
  GraphCanvas.prototype.setDirty = function () { this.dirty = true }
  GraphCanvas.prototype.appearance = NodeAppearance.defaults
  GraphCanvas.prototype.setAppearance = function (settings) {
    this.appearance = NodeAppearance.normalize(settings)
    var style = this.canvas.ownerDocument.documentElement.style
    var variables = NodeAppearance.cssVariables(this.appearance)
    Object.keys(variables).forEach(function (key) { style.setProperty(key, variables[key]) })
    if (this.renderer) this.renderer.showStateBadge = this.appearance.showStatusBadge
    this.setDirty()
  }
  GraphCanvas.prototype.setDirtyCanvas = GraphCanvas.prototype.setDirty
  GraphCanvas.prototype.resize = function () {
    if (this.tooltip) this.tooltip.hide()
    var rect = this.container.getBoundingClientRect()
    var ratio = global.devicePixelRatio || 1
    this.canvas.width = Math.max(1, Math.floor(rect.width * ratio))
    this.canvas.height = Math.max(1, Math.floor(rect.height * ratio))
    this.canvas.style.width = rect.width + 'px'
    this.canvas.style.height = rect.height + 'px'
    this.ratio = ratio
    if (this.menu) this.fitMenuToCanvas(this.menu)
    this.setDirty()
  }
  GraphCanvas.prototype.animate = function () {
    try { if (this.dirty) this.draw() } finally { global.requestAnimationFrame(this.animate.bind(this)) }
  }
  GraphCanvas.prototype.toGraph = function (clientX, clientY) {
    var rect = this.canvas.getBoundingClientRect()
    return [(clientX - rect.left) / this.scale - this.offset[0], (clientY - rect.top) / this.scale - this.offset[1]]
  }
  GraphCanvas.prototype.slotPosition = function (node, input, index) {
    var count = input ? node.inputs.length : node.outputs.length
    if (node.flags && node.flags.collapsed) return [node.pos[0] + (input ? 0 : this.nodeDisplayWidth(node)), node.pos[1] - PandaUI.NODE_TITLE_HEIGHT * 0.5, count]
    // A compact node keeps its one port per side on the pill's centre line, which is
    // above pos[1] - the body box is only a few pixels tall.
    if (this.isCompactNode(node)) {
      return [node.pos[0] + (input ? 0 : this.nodeDisplayWidth(node)), node.pos[1] - PandaUI.NODE_TITLE_HEIGHT + compactNodeHeight() / 2, count]
    }
    var y = node.pos[1] + 34 + index * 22
    return [node.pos[0] + (input ? 0 : node.size[0]), y, count]
  }
  GraphCanvas.prototype.nodeAt = function (point) {
    var panels = this.panelRects
    if (panels && panels.size) {
      var x = (point[0] + this.offset[0]) * this.scale
      var y = (point[1] + this.offset[1]) * this.scale
      var hit = null
      panels.forEach(function (rect, node) {
        if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) hit = node
      })
      if (hit) return hit
    }
    for (var i = this.graph._nodes.length - 1; i >= 0; i--) {
      var node = this.graph._nodes[i]
      if (panels && panels.has(node)) continue
      if (point[0] >= node.pos[0] && point[0] <= node.pos[0] + this.nodeDisplayWidth(node) && point[1] >= node.pos[1] - PandaUI.NODE_TITLE_HEIGHT && point[1] <= node.pos[1] + this.nodeBodyHeight(node)) return node
    }
    return null
  }
  GraphCanvas.prototype.slotAt = function (point) {
    var radius = Math.max(9 / this.scale, this.appearance.portRadius + 3)
    for (var n = this.graph._nodes.length - 1; n >= 0; n--) {
      var node = this.graph._nodes[n]
      if (node.flags && node.flags.collapsed) {
        var collapsedInput = this.slotPosition(node, true, 0)
        var collapsedOutput = this.slotPosition(node, false, 0)
        if (node.inputs.length && Math.hypot(point[0] - collapsedInput[0], point[1] - collapsedInput[1]) <= radius) return { node: node, input: true, index: 0, pos: collapsedInput }
        if (node.outputs.length && Math.hypot(point[0] - collapsedOutput[0], point[1] - collapsedOutput[1]) <= radius) return { node: node, input: false, index: 0, pos: collapsedOutput }
        continue
      }
      for (var i = 0; i < node.inputs.length; i++) {
        var inputPos = this.slotPosition(node, true, i)
        if (Math.hypot(point[0] - inputPos[0], point[1] - inputPos[1]) <= radius) return { node: node, input: true, index: i, pos: inputPos }
      }
      for (var o = 0; o < node.outputs.length; o++) {
        var outputPos = this.slotPosition(node, false, o)
        if (Math.hypot(point[0] - outputPos[0], point[1] - outputPos[1]) <= radius) return { node: node, input: false, index: o, pos: outputPos }
      }
    }
    return null
  }
  GraphCanvas.prototype.widgetAt = function (point) {
    var node = this.nodeAt(point)
    if (node && node.widgetUI) return null
    if (!node || !node.widgets.length || node.flags && node.flags.collapsed) return null
    var startY = node.pos[1] + this.widgetStartOffset(node)
    for (var index = 0; index < node.widgets.length; index++) {
      var top = startY + index * 24 - 10
      if (point[0] >= node.pos[0] + 8 && point[0] <= node.pos[0] + node.size[0] - 8 && point[1] >= top && point[1] <= top + 20) {
        return { node: node, widget: node.widgets[index], index: index, left: node.pos[0] + 8, width: node.size[0] - 16 }
      }
    }
    return null
  }
  GraphCanvas.prototype.widgetStartOffset = function (node) {
    return node && node.widgets_up ? 14 : 34 + Math.max(node.inputs.length, node.outputs.length) * PandaUI.NODE_SLOT_HEIGHT
  }
  GraphCanvas.prototype.minimumNodeSize = function (node) {
    var contentHeight = Math.max(node.inputs.length, node.outputs.length) * PandaUI.NODE_SLOT_HEIGHT + node.widgets.length * 24 + 34
    var contentWidth = typeof node.getPortLabelMinimumWidth === 'function' ? node.getPortLabelMinimumWidth(this.appearance) : 180
    var custom = typeof node.getMinimumSize === 'function' ? node.getMinimumSize() : [0, 0]
    return [Math.max(contentWidth, Number(custom[0]) || 0), Math.max(60, contentHeight, Number(custom[1]) || 0)]
  }
  GraphCanvas.prototype.nodeResizeHandleAt = function (point, node) {
    if (!node || node.resizable === false || node.flags && node.flags.collapsed) return false
    // The compact pill has a fixed height and is not resizable, so there is no handle
    // to grab even though the node may still carry a taller saved size.
    if (this.isCompactNode(node)) return false
    var handleSize = 14 / this.scale
    return point[0] >= node.pos[0] + node.size[0] - handleSize && point[0] <= node.pos[0] + node.size[0] + handleSize * 0.25 &&
      point[1] >= node.pos[1] + node.size[1] - handleSize && point[1] <= node.pos[1] + node.size[1] + handleSize * 0.25
  }
  GraphCanvas.prototype.resizeNodeTo = function (node, width, height) {
    var minimum = this.minimumNodeSize(node)
    node.size[0] = Math.max(minimum[0], width)
    node.size[1] = Math.max(minimum[1], height)
    if (typeof node.onResize === 'function') node.onResize(node.size.slice())
    node.setDirtyCanvas(true, true)
    return node.size
  }
  GraphCanvas.prototype.nodeBodyHeight = function (node) {
    if (node && node.flags && node.flags.collapsed) return 0
    if (this.isCompactNode(node)) return COMPACT_NODE_BODY_HEIGHT
    return node.size[1]
  }
  // widgetUI values that host a full DOM surface rather than a small inline control.
  // Only these get an opaque card: a compact slider or toggle keeps the transparent body
  // every other node has, so this change stays scoped to the panel the user sees as
  // see-through.
  var OPAQUE_PANEL_WIDGETS = ['chat']
  GraphCanvas.prototype.hasWidgetPanel = function (node) {
    if (!node || !node.widgetUI) return false
    return OPAQUE_PANEL_WIDGETS.indexOf(node.widgetUI) >= 0
  }
  // A parameter node renders as the compact pill. Collapsed nodes already use their
  // own 28px shape, so they are excluded rather than double-compacted.
  //
  // The definition lives on the constructor (Runtime.registerNode assigns it there and
  // NodeTooltip reads it the same way); the instance property is only a fallback for
  // documents whose nodes were built by hand.
  GraphCanvas.prototype.isCompactNode = function (node) {
    if (!node) return false
    if (node.flags && node.flags.collapsed) return false
    var constructor = node.constructor
    var definition = (constructor && constructor.pandauiDefinition) || node.pandauiDefinition
    return !!(definition && definition.isParam)
  }
  GraphCanvas.prototype.nodeDisplayWidth = function (node) {
    return node && node.flags && node.flags.collapsed ? Math.max(90, Number(node._collapsed_width) || 120) : node.size[0]
  }
  GraphCanvas.prototype.selectNode = function (node, add) {
    if (!node) return null
    if (!add) this.clearSelection()
    this.selected_nodes[node.id] = node
    node.is_selected = true
    if (typeof node.onSelected === 'function') node.onSelected()
    this.syncPreviewSelection()
    this.setDirty()
    return node
  }
  GraphCanvas.prototype.deselectNode = function (node) {
    if (!node || !this.selected_nodes[node.id]) return false
    delete this.selected_nodes[node.id]
    node.is_selected = false
    if (typeof node.onDeselected === 'function') node.onDeselected()
    this.syncPreviewSelection()
    this.setDirty()
    return true
  }
  GraphCanvas.prototype.selectAll = function () {
    this.clearSelection()
    this.graph._nodes.forEach(function (node) { this.selectNode(node, true) }, this)
    return this.selected_nodes
  }
  GraphCanvas.prototype.nodesInRectangle = function (rectangle) {
    var left = Math.min(rectangle[0], rectangle[2])
    var top = Math.min(rectangle[1], rectangle[3])
    var right = Math.max(rectangle[0], rectangle[2])
    var bottom = Math.max(rectangle[1], rectangle[3])
    return this.graph._nodes.filter(function (node) {
      if (this.panelRects && this.panelRects.has(node)) return false
      var width = this.nodeDisplayWidth(node)
      var height = this.nodeBodyHeight(node) + PandaUI.NODE_TITLE_HEIGHT
      return node.pos[0] + width >= left && node.pos[0] <= right && node.pos[1] + this.nodeBodyHeight(node) >= top && node.pos[1] - PandaUI.NODE_TITLE_HEIGHT <= bottom && height > 0
    }, this)
  }
  GraphCanvas.prototype.groupAt = function (point) {
    var groups = ensureGroups(this.graph)
    for (var index = groups.length - 1; index >= 0; index--) {
      var group = groups[index]
      if (point[0] >= group.pos[0] && point[0] <= group.pos[0] + group.size[0] && point[1] >= group.pos[1] && point[1] <= group.pos[1] + group.size[1]) return group
    }
    return null
  }
  GraphCanvas.prototype.groupResizeHandleAt = function (point, group) {
    if (!group || group.flags && group.flags.locked) return false
    var handle = 16 / this.scale
    return point[0] >= group.pos[0] + group.size[0] - handle && point[1] >= group.pos[1] + group.size[1] - handle
  }
  GraphCanvas.prototype.updateGroupNodes = function (group) {
    if (!group) return []
    group._nodes = this.graph._nodes.filter(function (node) {
      if (this.panelRects && this.panelRects.has(node)) return false
      var centerX = node.pos[0] + this.nodeDisplayWidth(node) * 0.5
      var centerY = node.pos[1] + this.nodeBodyHeight(node) * 0.5
      return centerX >= group.pos[0] && centerX <= group.pos[0] + group.size[0] && centerY >= group.pos[1] && centerY <= group.pos[1] + group.size[1]
    }, this)
    return group._nodes
  }
  GraphCanvas.prototype.addGroupAt = function (point) {
    var group = this.graph.addGroup(new GraphGroup({ pos: [point[0], point[1]], size: [320, 220] }))
    this.selected_group = group
    return group
  }
  GraphCanvas.prototype.groupSelection = function () {
    var nodes = Object.values(this.selected_nodes).filter(function (node) { return this.graph.getNodeById(node.id) === node }, this)
    if (nodes.length < 2) return null
    var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    nodes.forEach(function (node) {
      left = Math.min(left, node.pos[0])
      top = Math.min(top, node.pos[1] - PandaUI.NODE_TITLE_HEIGHT)
      right = Math.max(right, node.pos[0] + this.nodeDisplayWidth(node))
      bottom = Math.max(bottom, node.pos[1] + this.nodeBodyHeight(node))
    }, this)
    var group = this.graph.addGroup(new GraphGroup({ pos: [left - 24, top - 24], size: [Math.max(140, right - left + 48), Math.max(80, bottom - top + 48)] }))
    this.selected_group = group
    this.setDirty()
    return group
  }
  GraphCanvas.prototype.linkCurve = function (link) {
    var source = this.graph.getNodeById(link.origin_id)
    var target = this.graph.getNodeById(link.target_id)
    if (!source || !target) return null
    if ((source.flags && source.flags.collapsed) || (target.flags && target.flags.collapsed)) return null
    var start = this.slotPosition(source, false, link.origin_slot)
    var end = this.slotPosition(target, true, link.target_slot)
    if (this.appearance.linkShape === 'straight') return { start: start, end: end, control1: start, control2: end }
    var distance = Math.max(40, Math.abs(end[0] - start[0]) * 0.45)
    return { start: start, end: end, control1: [start[0] + distance, start[1]], control2: [end[0] - distance, end[1]] }
  }
  GraphCanvas.prototype.linkAt = function (point) {
    var radius = 8 / this.scale
    var found = null
    this.graph.links.forEach(function (link) {
      if (found) return
      var curve = this.linkCurve(link)
      if (!curve) return
      var previous = curve.start
      for (var step = 1; step <= 24; step++) {
        var t = step / 24
        var inverse = 1 - t
        var current = [
          inverse * inverse * inverse * curve.start[0] + 3 * inverse * inverse * t * curve.control1[0] + 3 * inverse * t * t * curve.control2[0] + t * t * t * curve.end[0],
          inverse * inverse * inverse * curve.start[1] + 3 * inverse * inverse * t * curve.control1[1] + 3 * inverse * t * t * curve.control2[1] + t * t * t * curve.end[1]
        ]
        var segmentX = current[0] - previous[0]
        var segmentY = current[1] - previous[1]
        var lengthSquared = segmentX * segmentX + segmentY * segmentY || 1
        var projection = Math.max(0, Math.min(1, ((point[0] - previous[0]) * segmentX + (point[1] - previous[1]) * segmentY) / lengthSquared))
        var closestX = previous[0] + segmentX * projection
        var closestY = previous[1] + segmentY * projection
        if (Math.hypot(point[0] - closestX, point[1] - closestY) <= radius) { found = link; return }
        previous = current
      }
    }, this)
    return found
  }
  GraphCanvas.prototype.copySelection = function () {
    var nodes = Object.keys(this.selected_nodes).map(function (id) { return this.selected_nodes[id] }, this)
    if (!nodes.length) return null
    var selectedIds = new Set(nodes.map(function (node) { return String(node.id) }))
    var minimumX = Math.min.apply(Math, nodes.map(function (node) { return node.pos[0] }))
    var minimumY = Math.min.apply(Math, nodes.map(function (node) { return node.pos[1] }))
    GraphCanvas.clipboard = {
      nodes: nodes.map(function (node) {
        var data = node.serialize()
        data.pos = [node.pos[0] - minimumX, node.pos[1] - minimumY]
        return data
      }),
      links: Array.from(this.graph.links.values()).filter(function (link) { return selectedIds.has(String(link.origin_id)) && selectedIds.has(String(link.target_id)) }).map(function (link) { return Object.assign({}, link) })
    }
    this.clipboardOffset = 0
    return GraphCanvas.clipboard
  }
  GraphCanvas.prototype.pasteSelection = function (point) {
    var clipboard = GraphCanvas.clipboard
    if (!clipboard || !clipboard.nodes || !clipboard.nodes.length) return []
    point = point || this.graph_mouse || [80, 80]
    this.clipboardOffset += 18
    var idMap = new Map()
    var pasted = []
    this.clearSelection()
    clipboard.nodes.forEach(function (saved) {
      var node = PandaUI.createNode(saved.type, saved.title)
      if (!node) return
      var oldId = saved.id
      var data = PandaUI.cloneObject(saved)
      data.id = null
      data.pos = [point[0] + saved.pos[0] + this.clipboardOffset, point[1] + saved.pos[1] + this.clipboardOffset]
      node.configure(data)
      node.id = null
      this.graph.add(node, { silent: true })
      idMap.set(String(oldId), node)
      pasted.push(node)
      this.selectNode(node, true)
    }, this)
    clipboard.links.forEach(function (link) {
      var source = idMap.get(String(link.origin_id))
      var target = idMap.get(String(link.target_id))
      if (source && target) this.graph.connect(source, link.origin_slot, target, link.target_slot, { silent: true, append: true })
    }, this)
    if (pasted.length) this.graph.commitHistory('paste-nodes')
    this.graph.setDirtyCanvas()
    return pasted
  }
  GraphCanvas.prototype.deleteSelection = function () {
    var nodes = Object.keys(this.selected_nodes).map(function (id) { return this.selected_nodes[id] }, this)
    nodes.forEach(function (node) { this.graph.remove(node, { silent: true }) }, this)
    if (nodes.length) this.graph.commitHistory('delete-nodes')
    this.clearSelection()
    return nodes.length
  }
  GraphCanvas.prototype.duplicateSelection = function () {
    if (!this.copySelection()) return []
    return this.pasteSelection(this.graph_mouse)
  }
  GraphCanvas.prototype.fitView = function (nodes) {
    nodes = nodes && nodes.length ? nodes : this.graph._nodes
    if (this.panelRects && nodes.length) {
      nodes = nodes.filter(function (node) { return !this.panelRects.has(node) }, this)
      if (!nodes.length) return
    }
    var groups = this.renderGroups ? ensureGroups(this.graph) : []
    if (!nodes.length && !groups.length) { this.scale = 1; this.offset = [0, 0]; this.ds.scale = 1; this.ds.offset = this.offset; this.setDirty(); return }
    var left = Infinity; var top = Infinity; var right = -Infinity; var bottom = -Infinity
    nodes.forEach(function (node) {
      left = Math.min(left, node.pos[0]); top = Math.min(top, node.pos[1] - PandaUI.NODE_TITLE_HEIGHT)
      right = Math.max(right, node.pos[0] + this.nodeDisplayWidth(node)); bottom = Math.max(bottom, node.pos[1] + this.nodeBodyHeight(node))
    }, this)
    groups.forEach(function (group) { left = Math.min(left, group.pos[0]); top = Math.min(top, group.pos[1]); right = Math.max(right, group.pos[0] + group.size[0]); bottom = Math.max(bottom, group.pos[1] + group.size[1]) })
    var rect = this.canvas.getBoundingClientRect()
    var width = Math.max(1, right - left); var height = Math.max(1, bottom - top); var margin = 50
    this.scale = Math.max(0.2, Math.min(3, Math.min((rect.width - margin * 2) / width, (rect.height - margin * 2) / height)))
    this.offset = [(rect.width / this.scale - width) * 0.5 - left, (rect.height / this.scale - height) * 0.5 - top]
    this.ds.scale = this.scale; this.ds.offset = this.offset
    this.setDirty()
  }
  GraphCanvas.prototype.resetView = function () {
    this.scale = 1
    this.offset = [0, 0]
    this.ds.scale = 1
    this.ds.offset = this.offset
    this.setDirty()
  }
  GraphCanvas.prototype.setEditorMode = function (active) {
    if (this.tooltip) this.tooltip.hide()
    this.editorModeActive = active !== false
    if (!this.editorModeActive) this.cancelPointerInteraction()
    this.syncNodeModeLayout(true)
    if (typeof global.PandaUISyncPanelNodes === 'function') global.PandaUISyncPanelNodes(this, true)
    if (typeof global.PandaUISyncWidgetControls === 'function') global.PandaUISyncWidgetControls(this)
    this.setDirty()
    return this.editorModeActive
  }
  GraphCanvas.prototype.syncNodeModeLayout = function (force) {
    // Apply the active workspace to new/restored nodes too, without a graph edit
    // or solution request. Manual collapse remains available until the next switch.
    if (!this._modeLayoutNodes) this._modeLayoutNodes = new WeakSet()
    this.graph._nodes.forEach(function (node) {
      if (!force && this._modeLayoutNodes.has(node)) return
      node.flags = node.flags || {}
      node.flags.collapsed = !this.editorModeActive
      this._modeLayoutNodes.add(node)
    }, this)
  }
  GraphCanvas.prototype.stopEdgePan = function () {
    if (this._edgePanHandle != null) {
      if (this._edgePanUsesAnimationFrame && typeof global.cancelAnimationFrame === 'function') global.cancelAnimationFrame(this._edgePanHandle)
      else if (typeof global.clearTimeout === 'function') global.clearTimeout(this._edgePanHandle)
    }
    this._edgePanHandle = null
    this._edgePanPointer = null
    this._edgePanUsesAnimationFrame = false
  }
  GraphCanvas.prototype.edgePanStep = function () {
    if (!this.pointer || this.pointer.mode !== 'node' || !this._edgePanPointer) {
      this.stopEdgePan()
      return
    }
    var rect = this.canvas.getBoundingClientRect()
    var margin = Math.min(64, Math.max(24, Math.min(rect.width, rect.height) * 0.12))
    var x = this._edgePanPointer[0] - rect.left
    var y = this._edgePanPointer[1] - rect.top
    var maxSpeed = 12
    var panX = 0
    var panY = 0
    if (x < margin) panX = Math.max(1, maxSpeed * (1 - Math.max(0, x) / margin))
    else if (x > rect.width - margin) panX = -Math.max(1, maxSpeed * (1 - Math.max(0, rect.width - x) / margin))
    if (y < margin) panY = Math.max(1, maxSpeed * (1 - Math.max(0, y) / margin))
    else if (y > rect.height - margin) panY = -Math.max(1, maxSpeed * (1 - Math.max(0, rect.height - y) / margin))
    if (!panX && !panY) {
      this.stopEdgePan()
      return
    }
    this.offset[0] += panX / this.scale
    this.offset[1] += panY / this.scale
    this.ds.offset = this.offset
    var point = this.toGraph(this._edgePanPointer[0], this._edgePanPointer[1])
    this.graph_mouse = point
    this.applyNodeDrag(point)
    this.setDirty()
    this.scheduleEdgePan()
  }
  GraphCanvas.prototype.scheduleEdgePan = function () {
    if (this._edgePanHandle != null || !this._edgePanPointer) return
    var callback = function () {
      this._edgePanHandle = null
      this.edgePanStep()
    }.bind(this)
    if (typeof global.requestAnimationFrame === 'function') {
      this._edgePanUsesAnimationFrame = true
      this._edgePanHandle = global.requestAnimationFrame(callback)
    } else if (typeof global.setTimeout === 'function') {
      this._edgePanUsesAnimationFrame = false
      this._edgePanHandle = global.setTimeout(callback, 16)
    }
  }
  GraphCanvas.prototype.updateEdgePan = function (clientX, clientY) {
    if (!this.pointer || this.pointer.mode !== 'node') {
      this.stopEdgePan()
      return
    }
    var rect = this.canvas.getBoundingClientRect()
    var margin = Math.min(64, Math.max(24, Math.min(rect.width, rect.height) * 0.12))
    var x = clientX - rect.left
    var y = clientY - rect.top
    var nearEdge = x < margin || x > rect.width - margin || y < margin || y > rect.height - margin
    if (!nearEdge) {
      this.stopEdgePan()
      return
    }
    this._edgePanPointer = [clientX, clientY]
    this.scheduleEdgePan()
  }
  GraphCanvas.prototype.applyNodeDrag = function (point) {
    if (!this.pointer || this.pointer.mode !== 'node') return
    var nodeDeltaX = point[0] - this.pointer.start[0]
    var nodeDeltaY = point[1] - this.pointer.start[1]
    this.pointer.nodes.forEach(function (selected, index) {
      var x = this.pointer.origins[index][0] + nodeDeltaX
      var y = this.pointer.origins[index][1] + nodeDeltaY
      selected.pos[0] = this.snapToGrid ? Math.round(x / this.gridSize) * this.gridSize : x
      selected.pos[1] = this.snapToGrid ? Math.round(y / this.gridSize) * this.gridSize : y
    }, this)
  }
  GraphCanvas.prototype.centerSelection = function () {
    var nodes = Object.keys(this.selected_nodes).map(function (id) { return this.selected_nodes[id] }, this)
    if (nodes.length) this.fitView(nodes)
    return nodes.length
  }
  GraphCanvas.prototype.updateVisibleArea = function () {
    var rect = this.canvas.getBoundingClientRect()
    this.visible_area[0] = -this.offset[0]
    this.visible_area[1] = -this.offset[1]
    this.visible_area[2] = rect.width / this.scale
    this.visible_area[3] = rect.height / this.scale
    return this.visible_area
  }
  GraphCanvas.prototype.isNodeVisible = function (node) {
    var area = this.visible_area
    var width = this.nodeDisplayWidth(node)
    var top = node.pos[1] - PandaUI.NODE_TITLE_HEIGHT
    var height = this.nodeBodyHeight(node) + PandaUI.NODE_TITLE_HEIGHT
    return node.pos[0] + width >= area[0] && node.pos[0] <= area[0] + area[2] && top + height >= area[1] && top <= area[1] + area[3]
  }
  GraphCanvas.prototype.setWidgetValue = function (hit, value, reason) {
    var widget = hit.widget
    var node = hit.node
    var oldValue = widget.property ? node.properties[widget.property] : widget.value
    var previousSliderValue = node.properties.value
    widget.value = value
    if (widget.property) node.properties[widget.property] = value
    if (typeof widget.callback === 'function') this.graph.interactiveEdit(function () { widget.callback(value, widget, node) })
    this.graph.notifyWidgetChange(node, widget.name, function () {
      if (typeof node.graph.onWidgetChanged === 'function') node.graph.onWidgetChanged(node, widget.name, value, oldValue, widget)
      if (oldValue !== value) node.graph.events.emit('widget-changed', { node: node, widget: widget, value: value, oldValue: oldValue })
    })
    node.setDirtyCanvas(true, true)
    if (node.type === 'widget/slider' && widget === node.valueWidget) {
      if (previousSliderValue !== node.properties.value) this.graph.enqueueSliderValue(node, node.properties.value)
    } else this.graph.invalidateNode(node, { source: true, propagate: true, reason: reason || 'widget' })
  }
  GraphCanvas.prototype.activateWidget = function (hit, point) {
    var widget = hit.widget
    if (widget.type === 'button') {
      if (typeof widget.callback === 'function') widget.callback(widget, hit.node)
      return false
    }
    if (widget.type === 'color') {
      var canvas = this
      global.PandaUIWidgetPickers.color(widget.property ? hit.node.properties[widget.property] : widget.value,
        function (value) { if (hit.node.graph === canvas.graph) canvas.setWidgetValue(hit, value, 'widget-color') },
        function () { if (hit.node.graph === canvas.graph) canvas.graph.commitHistory('widget-color', hit.node) })
    } else if (widget.type === 'toggle') this.setWidgetValue(hit, !(widget.property ? hit.node.properties[widget.property] : widget.value), 'widget-toggle')
    else if (widget.type === 'combo') {
      var values = widget.options && widget.options.values || []
      var current = widget.property ? hit.node.properties[widget.property] : widget.value
      this.setWidgetValue(hit, values.length ? values[(Math.max(0, values.indexOf(current)) + 1) % values.length] : current, 'widget-combo')
    } else if (widget.type === 'number') {
      var currentValue = widget.property ? hit.node.properties[widget.property] : widget.value
      var entered = global.prompt(widget.name, String(currentValue == null ? 0 : currentValue))
      if (entered != null && Number.isFinite(Number(entered))) this.setWidgetValue(hit, Number(entered), 'widget-number')
    } else if (widget.type === 'text') {
      var currentText = widget.property ? hit.node.properties[widget.property] : widget.value
      var text = global.prompt(widget.name, String(currentText == null ? '' : currentText))
      if (text != null) this.setWidgetValue(hit, text, 'widget-text')
    } else if (widget.type === 'slider') this.updateSliderWidget(hit, point)
    return widget.type === 'slider'
  }
  GraphCanvas.prototype.updateSliderWidget = function (hit, point) {
    var options = hit.widget.options || {}
    var min = Number.isFinite(Number(options.min)) ? Number(options.min) : 0
    var max = Number.isFinite(Number(options.max)) ? Number(options.max) : 1
    var step = Number(options.step) || 0
    var ratio = Math.max(0, Math.min(1, (point[0] - hit.left) / Math.max(1, hit.width)))
    var value = min + (max - min) * ratio
    if (step > 0) value = Math.round(value / step) * step
    this.setWidgetValue(hit, value, 'widget-slider')
  }
  GraphCanvas.prototype.canConnectPorts = function (fromType, toType) {
    if (!PandaUI.isValidConnection) return true
    return !!PandaUI.isValidConnection(fromType, toType)
  }

  // The port types a node type would have, without building a full node.
  //
  // The add-menu needs to know this before any node exists, and the registered
  // constructors only declare ports by calling addInput/addOutput while running. A bare
  // object off the prototype is enough for that: the port helpers only touch inputs,
  // outputs, widgets, properties and size. onNodeCreated is deliberately skipped, since
  // that is where a node would take side effects (buffers, subscriptions).
  //
  // Returns null when the probe throws; callers must read null as "unknown", never as
  // "no ports" - hiding a type we failed to inspect would be worse than listing it.
  GraphCanvas.prototype.nodePortTypes = function (type) {
    var constructor = PandaUI.nodeTypes[type]
    if (!constructor) return null
    if (constructor._pandauiPortTypesProbed) return constructor._pandauiPortTypes
    var signature = null
    try {
      var probe = Object.create(constructor.prototype)
      probe.id = null
      probe.type = type
      probe.title = constructor.title || type
      probe.inputs = []
      probe.outputs = []
      probe.widgets = []
      probe.properties = {}
      probe.flags = {}
      probe.size = [180, 80]
      probe.graph = null
      probe.resizable = true
      constructor.call(probe)
      signature = {
        inputs: (probe.inputs || []).map(function (port) { return port && port.type }),
        outputs: (probe.outputs || []).map(function (port) { return port && port.type })
      }
    } catch (_) {
      signature = null
    }
    constructor._pandauiPortTypesProbed = true
    constructor._pandauiPortTypes = signature
    return signature
  }

  // Would choosing this node type actually complete the dangling wire?
  //
  // This mirrors addNodeAt: a wire dragged out of an INPUT needs the chosen node to have a
  // compatible OUTPUT, and one dragged out of an OUTPUT needs a compatible INPUT. A type
  // that passes here is one that will really connect, so the menu cannot offer a dead end.
  GraphCanvas.prototype.connectionMatchesNode = function (connection, type) {
    if (!connection) return true
    var signature = this.nodePortTypes(type)
    if (!signature) return true
    var wantOutput = connection.direction === 'input'
    var ports = wantOutput ? signature.outputs : signature.inputs
    if (!ports.length) return false
    return ports.some(function (portType) {
      return wantOutput
        ? this.canConnectPorts(portType, connection.type)
        : this.canConnectPorts(connection.type, portType)
    }, this)
  }

  // The set of node types that can accept `connection`, ordered by how directly they answer
  // the wire. Ranking, closest first:
  //
  //   0. the parameter node for exactly this type ("just give me a Curve")
  //   1. a node with an exact same-type port
  //   2. a node whose port is compatible through a conversion
  //   3. anything else that still has a usable port
  //
  // The parameter node wins over an exact port match because dragging a wire into empty
  // space usually means "I want a value of this type here", not "run a function that
  // returns one" - and the parameter node is the one entry whose whole purpose is that.
  GraphCanvas.prototype.connectionNodeTypes = function (connection) {
    var Cast = paramCast()
    var wanted = connection && connection.type ? (Cast ? Cast.parse(connection.type).key : connection.type) : null
    var matches = this.availableNodeTypes().filter(function (type) {
      return this.connectionMatchesNode(connection, type)
    }, this)
    var paramOfType = new Set()
    var exact = new Set()
    var shared = new Set()
    matches.forEach(function (type) {
      var constructor = PandaUI.nodeTypes[type]
      var definition = constructor && constructor.pandauiDefinition
      var declared = definition && definition.parameterType
      if (wanted && definition && definition.isParam && declared) {
        var declaredKey = Cast ? Cast.parse(declared).key : declared
        if (declaredKey === wanted) paramOfType.add(type)
      }
      var signature = this.nodePortTypes(type)
      if (!signature || !wanted) return
      var wantOutput = connection.direction === 'input'
      var ports = wantOutput ? signature.outputs : signature.inputs
      var parsed = ports.map(function (portType) { return Cast ? Cast.parse(portType).key : portType })
      if (parsed.indexOf(wanted) >= 0) exact.add(type)
      else if (parsed.some(function (key) { return Cast && Cast.compatible(wanted, key) }, this)) shared.add(type)
    }, this)
    return matches.sort(function (left, right) {
      var rank = function (type) {
        if (paramOfType.has(type)) return 0
        if (exact.has(type)) return 1
        if (shared.has(type)) return 2
        return 3
      }
      var delta = rank(left) - rank(right)
      if (delta !== 0) return delta
      return this.nodeMenuLabel(left).localeCompare(this.nodeMenuLabel(right)) || left.localeCompare(right)
    }.bind(this))
  }
  // A short, self-clearing notice: refusing a wire must be visible without a modal.
  GraphCanvas.prototype.flashConnectionRefusal = function (clientX, clientY) {
    if (!this.canvas || !this.canvas.ownerDocument || !this.canvas.ownerDocument.body) return
    var notice = this.canvas.ownerDocument.createElement('div')
    notice.className = 'pandaui-node-toast'
    notice.setAttribute('role', 'status')
    notice.textContent = 'These ports have no compatible conversion'
    notice.style.left = Math.max(8, (Number(clientX) || 0) - 110) + 'px'
    notice.style.top = Math.max(8, (Number(clientY) || 0) - 44) + 'px'
    this.canvas.ownerDocument.body.appendChild(notice)
    var remove = function () { if (notice.parentNode) notice.parentNode.removeChild(notice) }
    if (typeof global.setTimeout === 'function') {
      notice.style.opacity = '1'
      global.setTimeout(function () { notice.style.opacity = '0' }, 1400)
      global.setTimeout(remove, 1900)
    } else remove()
  }
  GraphCanvas.prototype.bindEvents = function () {
    this.canvas.addEventListener('contextmenu', function (event) {
      event.preventDefault()
      if (this.lastRightDragMoved) { this.lastRightDragMoved = false; return }
      var point = this.toGraph(event.clientX, event.clientY)
      this.showContextMenu(event, this.nodeAt(point), this.groupAt(point), this.linkAt(point))
    }.bind(this))
    this.canvas.addEventListener('pointerdown', function (event) {
      this.closeMenu()
      this.canvas.focus()
      var point = this.toGraph(event.clientX, event.clientY)
      this.graph_mouse = point
      if (event.button === 1) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.shiftKey) this.clearSelection()
        this.selected_group = null
        this.selectionRect = [point[0], point[1], point[0], point[1]]
        this.pointer = { mode: 'select', start: point, moved: false, add: event.shiftKey, button: event.button }
        if (!event.pandauiForwardedGesture) this.canvas.setPointerCapture(event.pointerId)
        if (this.interactionController) this.interactionController.handlePointer('down', event)
        this.setDirty()
        return
      }
      var node = this.nodeAt(point)
      var panel = this.panelRects && this.panelRects.get(node)
      var slot = panel ? null : this.slotAt(point)
      var group = node ? null : this.groupAt(point)
      var widget = event.button === 0 ? this.widgetAt(point) : null
      var resizing = event.button === 0 && node && this.nodeResizeHandleAt(point, node)
      var panning = event.button === 2 || event.button === 0 && (event.altKey || !event.shiftKey && !node && !slot && !group)
      if (panning) {
        this.pointer = { mode: 'pan', start: point, startClient: [event.clientX, event.clientY], lastClient: [event.clientX, event.clientY], moved: false, button: event.button }
        this.canvas.style.cursor = 'grabbing'
      } else if (event.button === 0 && panel) {
        this.selectNode(node, event.shiftKey)
        this.pointer = { mode: node.flags && node.flags.pinned ? 'node-click' : 'panel', node: node, origin: [panel.x, panel.y], startClient: [event.clientX, event.clientY], button: 0 }
      } else if (resizing) {
        this.selectNode(node, event.shiftKey)
        this.pointer = { mode: 'resize', node: node, start: point, originSize: node.size.slice(), moved: false, button: event.button }
        this.canvas.style.cursor = 'nwse-resize'
      } else if (widget) {
        var dragging = this.activateWidget(widget, point)
        this.pointer = { mode: dragging ? 'widget' : 'widget-click', widget: widget, start: point, moved: false, button: event.button }
      } else if (event.button === 0 && slot) {
        var connectionSlot = slot.input ? slot.node.inputs[slot.index] : slot.node.outputs[slot.index]
        this.connecting = {
          node: slot.node,
          index: slot.index,
          direction: slot.input ? 'input' : 'output',
          type: connectionSlot && connectionSlot.type,
          start: slot.pos,
          current: point
        }
        this.pointer = { mode: 'connect', start: point, last: point, moved: false, button: event.button }
      } else if (event.button === 0 && node) {
        var local = [point[0] - node.pos[0], point[1] - node.pos[1]]
        event.canvasX = point[0]
        event.canvasY = point[1]
        if (local[1] >= 0 && typeof node.onMouseDown === 'function' && node.onMouseDown(event, local, this)) {
          this.pointer = { mode: 'node-interaction', node: node, start: point, moved: false, button: event.button }
          if (!event.pandauiForwardedGesture) this.canvas.setPointerCapture(event.pointerId)
          this.setDirty()
          return
        }
        if ((event.ctrlKey || event.metaKey) && this.selected_nodes[node.id]) this.deselectNode(node)
        else {
          if (!this.selected_nodes[node.id]) this.selectNode(node, event.shiftKey)
          var dragNodes = Object.keys(this.selected_nodes).map(function (id) { return this.selected_nodes[id] }, this).filter(function (selected) { return !(selected.flags && selected.flags.pinned) && !(this.panelRects && this.panelRects.has(selected)) }, this)
          this.pointer = {
            mode: node.flags && node.flags.pinned ? 'node-click' : 'node',
            node: node,
            nodes: dragNodes,
            origins: dragNodes.map(function (selected) { return selected.pos.slice() }),
            start: point,
            moved: false,
            button: event.button
          }
        }
      } else if (event.button === 0 && group) {
        this.selected_group = group
        var groupNodes = this.updateGroupNodes(group).filter(function (selected) { return !(selected.flags && selected.flags.pinned) })
        this.pointer = {
          mode: this.groupResizeHandleAt(point, group) ? 'group-resize' : 'group',
          group: group,
          nodes: groupNodes,
          nodeOrigins: groupNodes.map(function (selected) { return selected.pos.slice() }),
          origin: group.pos.slice(),
          originSize: group.size.slice(),
          start: point,
          moved: false,
          button: event.button
        }
      } else if (event.button === 0) {
        if (!event.shiftKey) this.clearSelection()
        this.selected_group = null
        this.selectionRect = [point[0], point[1], point[0], point[1]]
        this.pointer = { mode: 'select', start: point, moved: false, add: event.shiftKey, button: event.button }
      }
      if (this.pointer && !event.pandauiForwardedGesture) this.canvas.setPointerCapture(event.pointerId)
      if (this.interactionController) this.interactionController.handlePointer('down', event)
      this.setDirty()
    }.bind(this))
    this.canvas.addEventListener('pointermove', function (event) {
      var point = this.toGraph(event.clientX, event.clientY)
      this.graph_mouse = point
      if (!this.pointer) {
        var hoverNode = this.nodeAt(point)
        this.hoveredNodeId = hoverNode ? String(hoverNode.id) : null
        var hoverGroup = hoverNode ? null : this.groupAt(point)
        var hoveredLink = hoverNode || hoverGroup ? null : this.linkAt(point)
        var nextHoveredLinkId = hoveredLink ? String(hoveredLink.id) : null
        if (nextHoveredLinkId !== this.hoveredLinkId) { this.hoveredLinkId = nextHoveredLinkId; this.setDirty() }
        this.canvas.style.cursor = this.nodeResizeHandleAt(point, hoverNode) || this.groupResizeHandleAt(point, hoverGroup) ? 'nwse-resize' : (hoveredLink ? 'pointer' : 'default')
        if (this.interactionController) this.interactionController.handlePointer('move', event)
        return
      }
      var moved = this.pointer.startClient
        ? Math.hypot(event.clientX - this.pointer.startClient[0], event.clientY - this.pointer.startClient[1]) > 2
        : Math.hypot(point[0] - this.pointer.start[0], point[1] - this.pointer.start[1]) > 2 / this.scale
      if (moved) this.pointer.moved = true
      if (this.pointer.mode === 'node') {
        this.updateEdgePan(event.clientX, event.clientY)
        this.applyNodeDrag(point)
      } else if (this.pointer.mode === 'panel' && this.pointer.moved) {
        this.pointer.node.properties.panelPosition = [
          this.pointer.origin[0] + event.clientX - this.pointer.startClient[0],
          this.pointer.origin[1] + event.clientY - this.pointer.startClient[1]
        ]
      } else if (this.pointer.mode === 'resize') {
        this.resizeNodeTo(
          this.pointer.node,
          this.pointer.originSize[0] + point[0] - this.pointer.start[0],
          this.pointer.originSize[1] + point[1] - this.pointer.start[1]
        )
      } else if (this.pointer.mode === 'pan') {
        var dx = (event.clientX - this.pointer.lastClient[0]) / this.scale
        var dy = (event.clientY - this.pointer.lastClient[1]) / this.scale
        this.offset[0] += dx; this.offset[1] += dy
        this.pointer.lastClient = [event.clientX, event.clientY]
      } else if (this.pointer.mode === 'select') {
        this.selectionRect[2] = point[0]; this.selectionRect[3] = point[1]
      } else if (this.pointer.mode === 'group') {
        var groupDeltaX = point[0] - this.pointer.start[0]
        var groupDeltaY = point[1] - this.pointer.start[1]
        this.pointer.group.pos[0] = this.pointer.origin[0] + groupDeltaX
        this.pointer.group.pos[1] = this.pointer.origin[1] + groupDeltaY
        this.pointer.nodes.forEach(function (selected, index) {
          selected.pos[0] = this.pointer.nodeOrigins[index][0] + groupDeltaX
          selected.pos[1] = this.pointer.nodeOrigins[index][1] + groupDeltaY
        }, this)
      } else if (this.pointer.mode === 'group-resize') {
        this.pointer.group.size[0] = Math.max(140, this.pointer.originSize[0] + point[0] - this.pointer.start[0])
        this.pointer.group.size[1] = Math.max(80, this.pointer.originSize[1] + point[1] - this.pointer.start[1])
      } else if (this.pointer.mode === 'connect') this.connecting.current = point
      else if (this.pointer.mode === 'widget') this.updateSliderWidget(this.pointer.widget, point)
      else if (this.pointer.mode === 'node-interaction' && typeof this.pointer.node.onMouseMove === 'function') {
        event.canvasX = point[0]
        event.canvasY = point[1]
        this.graph.interactiveEdit(function () {
          this.pointer.node.onMouseMove(event, [point[0] - this.pointer.node.pos[0], point[1] - this.pointer.node.pos[1]], this)
        }.bind(this))
      }
      if (this.interactionController) this.interactionController.handlePointer('move', event)
      this.setDirty()
    }.bind(this))
    this.canvas.addEventListener('pointerup', function (event) {
      var point = this.toGraph(event.clientX, event.clientY)
      if (this.connecting) {
        var pendingConnection = this.connecting
        var target = this.slotAt(point)
        var connected = false
        var refused = false
        if (pendingConnection.direction === 'input' && target && !target.input) {
          var targetOutput = target.node.outputs[target.index]
          if (targetOutput && !this.canConnectPorts(targetOutput.type, pendingConnection.type)) refused = true
          else connected = !!this.graph.connect(target.node, target.index, pendingConnection.node, pendingConnection.index, { append: true })
        } else if (pendingConnection.direction === 'output' && target && target.input) {
          var targetInput = target.node.inputs[target.index]
          if (targetInput && !this.canConnectPorts(pendingConnection.type, targetInput.type)) refused = true
          else connected = !!this.graph.connect(pendingConnection.node, pendingConnection.index, target.node, target.index)
        }
        if (refused) this.flashConnectionRefusal(event.clientX, event.clientY)
        else if (!connected && this.pointer && this.pointer.moved) {
          this.showAddNodeMenu(event.clientX, event.clientY, point, [], {
            node: pendingConnection.node,
            index: pendingConnection.index,
            direction: pendingConnection.direction,
            type: pendingConnection.type
          })
        }
      } else if (this.pointer && this.pointer.mode === 'select') {
        if (this.pointer.moved && this.selectionRect) this.nodesInRectangle(this.selectionRect).forEach(function (node) { this.selectNode(node, true) }, this)
        this.selectionRect = null
      } else if (this.pointer && this.pointer.mode === 'pan' && this.pointer.button === 0 && !this.pointer.moved) {
        this.clearSelection()
        this.selected_group = null
      } else if (this.pointer && this.pointer.mode === 'node' && this.pointer.moved) this.graph.commitHistory('move-node', Object.values(this.selected_nodes))
      else if (this.pointer && this.pointer.mode === 'panel' && this.pointer.moved) this.graph.commitHistory('move-panel', this.pointer.node)
      else if (this.pointer && this.pointer.mode === 'resize' && this.pointer.moved) this.graph.commitHistory('resize-node', this.pointer.node)
      else if (this.pointer && (this.pointer.mode === 'group' || this.pointer.mode === 'group-resize') && this.pointer.moved) this.graph.commitHistory('edit-group', [this.pointer.group].concat((this.pointer.nodes || []).map(function (entry) { return entry.node || entry })))
      else if (this.pointer && this.pointer.mode.indexOf('widget') === 0) this.graph.commitHistory('widget', this.pointer.widget && this.pointer.widget.node)
      else if (this.pointer && this.pointer.mode === 'node-interaction' && typeof this.pointer.node.onMouseUp === 'function') {
        event.canvasX = point[0]
        event.canvasY = point[1]
        this.pointer.node.onMouseUp(event, [point[0] - this.pointer.node.pos[0], point[1] - this.pointer.node.pos[1]], this)
      }
      if (this.interactionController) this.interactionController.handlePointer('up', event)
      if (this.pointer && this.pointer.button === 2) this.lastRightDragMoved = this.pointer.moved
      this.connecting = null
      this.stopEdgePan()
      this.pointer = null
      this.canvas.style.cursor = 'default'
      this.setDirty()
    }.bind(this))
    this.canvas.addEventListener('pointercancel', function () { this.cancelPointerInteraction() }.bind(this))
    this.canvas.addEventListener('lostpointercapture', function () {
      if (this.pointer) this.cancelPointerInteraction()
    }.bind(this))
    this.canvas.addEventListener('dblclick', function (event) {
      if (event.button !== 0 || !this.editorModeActive) return
      var point = this.toGraph(event.clientX, event.clientY)
      var slot = this.slotAt(point)
      if (slot && slot.input) {
        event.preventDefault()
        event.stopPropagation()
        this.openInputValueDialog(slot.node, slot.index, 'single')
        return
      }
      var node = this.nodeAt(point)
      if (node && node.parameterType) {
        event.preventDefault()
        event.stopPropagation()
        this.openParameterNodeDialog(node, 'single')
        return
      }
      if (node && typeof node.onDblClick === 'function') node.onDblClick(event, point, this)
      else if (!node && !this.groupAt(point)) {
        event.preventDefault()
        event.stopPropagation()
        this.showNodeChooser(event.clientX, event.clientY, point)
      }
    }.bind(this))
    this.canvas.addEventListener('wheel', function (event) {
      event.preventDefault()
      var before = this.toGraph(event.clientX, event.clientY)
      var node = this.nodeAt(before)
      if (node && typeof node.onMouseWheel === 'function' && this.graph.interactiveEdit(function () { return node.onMouseWheel(event, [before[0] - node.pos[0], before[1] - node.pos[1]], this) }.bind(this))) {
        this.setDirty()
        return
      }
      this.scale = Math.max(0.2, Math.min(3, this.scale * Math.exp(-event.deltaY * 0.001)))
      this.ds.scale = this.scale
      var after = this.toGraph(event.clientX, event.clientY)
      this.offset[0] += after[0] - before[0]; this.offset[1] += after[1] - before[1]
      this.setDirty()
    }.bind(this), { passive: false })
    this.canvas.addEventListener('dragover', function (event) { event.preventDefault() })
    this.canvas.addEventListener('drop', function (event) {
      event.preventDefault()
      var point = this.toGraph(event.clientX, event.clientY)
      var node = this.nodeAt(point)
      if (node && typeof node.onDropFile === 'function' && event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
        Array.prototype.forEach.call(event.dataTransfer.files, function (file) { node.onDropFile(file) })
      } else if (typeof this.onDropItem === 'function') this.onDropItem(event, point, node)
      this.setDirty()
    }.bind(this))
    this.canvas.addEventListener('keydown', function (event) {
      var key = event.key.toLowerCase()
      var command = event.ctrlKey || event.metaKey
      if (event.key === 'Delete' || event.key === 'Backspace') { if (this.deleteSelection()) event.preventDefault() }
      else if (command && key === 'a') { this.selectAll(); event.preventDefault() }
      else if (command && key === 'c') { this.copySelection(); event.preventDefault() }
      else if (command && key === 'x') { if (this.copySelection()) this.deleteSelection(); event.preventDefault() }
      else if (command && key === 'v') { this.pasteSelection(this.graph_mouse); event.preventDefault() }
      else if (command && key === 'd') { this.duplicateSelection(); event.preventDefault() }
      else if (command && key === 'g') { this.groupSelection(); event.preventDefault() }
      else if (command && key === 'z') { event.shiftKey ? this.graph.redo() : this.graph.undo(); event.preventDefault() }
      else if (command && key === 'y') { this.graph.redo(); event.preventDefault() }
      else if (key === 'f' || event.key === 'Home') { this.fitView(Object.keys(this.selected_nodes).map(function (id) { return this.selected_nodes[id] }, this)); event.preventDefault() }
      else if (event.key === 'Escape') { this.cancelPointerInteraction(); this.clearSelection(); event.preventDefault() }
      if (this.interactionController) this.interactionController.handleKey(event)
    }.bind(this))
    global.addEventListener('resize', this.resize.bind(this))
  }
  GraphCanvas.prototype.clearSelection = function () {
    Object.keys(this.selected_nodes).forEach(function (id) {
      var node = this.selected_nodes[id]; node.is_selected = false
      if (typeof node.onDeselected === 'function') node.onDeselected()
    }, this)
    this.selected_nodes = {}
    this.selected_group = null
    this.syncPreviewSelection()
    this.setDirty()
  }
  GraphCanvas.prototype.syncPreviewSelection = function () {
    if (global.parent && global.parent !== global) {
      global.parent.postMessage({ type: 'pandaui-node-preview-selection', nodeIds: Object.keys(this.selected_nodes) }, global.location.origin)
    }
  }
  GraphCanvas.prototype.cancelPointerInteraction = function () {
    if (this.pointer && this.pointer.node && typeof this.pointer.node.onMouseCancel === 'function') this.pointer.node.onMouseCancel()
    this.stopEdgePan()
    this.canvas.style.cursor = 'default'
    this.pointer = null; this.connecting = null; this.selectionRect = null; this.closeMenu(); this.setDirty()
  }
  GraphCanvas.prototype.draw = function () {
    this.dirty = false
    this.syncNodeModeLayout()
    this.panelRects = global.PandaUIPanelRects ? global.PandaUIPanelRects(this) : null
    var context = this.context
    context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0)
    context.clearRect(0, 0, this.canvas.width / this.ratio, this.canvas.height / this.ratio)
    context.save()
    context.scale(this.scale, this.scale)
    context.translate(this.offset[0], this.offset[1])
    this.updateVisibleArea()
    this.drawGrid(context)
    if (this.background_image && this.background_image.complete) context.drawImage(this.background_image, this.visible_area[0], this.visible_area[1])
    if (typeof this.onDrawBackground === 'function') this.onDrawBackground(context)
    if (this.renderGroups) ensureGroups(this.graph).forEach(function (group) { this.drawGroup(context, group) }, this)
    this.graph.links.forEach(function (link) { this.drawLink(context, link) }, this)
    this.graph._nodes.forEach(function (node) { if (!(this.panelRects && this.panelRects.has(node)) && this.isNodeVisible(node)) this.drawNode(context, node) }, this)
    if (this.connecting) this.drawTemporaryLink(context)
    if (this.selectionRect) this.drawSelectionRectangle(context, this.selectionRect)
    if (typeof this.onDrawForeground === 'function') this.onDrawForeground(context)
    context.restore()
    if (this.panelRects) this.panelRects.forEach(function (rect, node) {
      var style = this.appearance
      var title = PandaUI.NODE_TITLE_HEIGHT
      context.save()
      context.beginPath()
      this.roundedRect(context, rect.x, rect.y, rect.width, rect.height, style.cornerRadius)
      var lightInk = global.frameElement && global.frameElement.ownerDocument.documentElement.dataset.panelInk === 'light'
      context.fillStyle = lightInk ? '#fff' : '#000'
      context.shadowColor = lightInk ? '#000' : '#fff'
      context.shadowBlur = 2
      context.font = '600 ' + style.titleFontSize + 'px ' + style.fontFamily
      context.textBaseline = 'middle'
      context.fillText(node.title || node.type, rect.x + 10, rect.y + title / 2, Math.max(1, rect.width - 20))
      context.shadowBlur = 0
      context.strokeStyle = this.selected_nodes[node.id] ? style.selectedBorderColor : style.borderColor
      var border = this.selected_nodes[node.id] ? style.selectedBorderWidth : style.borderWidth
      if (!(node.flags && node.flags.collapsed) && border > 0) { context.lineWidth = border; context.stroke() }
      context.restore()
    }, this)
    if (typeof global.PandaUISyncPanelNodes === 'function') global.PandaUISyncPanelNodes(this)
    if (typeof global.PandaUISyncWidgetControls === 'function') global.PandaUISyncWidgetControls(this)
  }
  GraphCanvas.prototype.drawGrid = function (context) {
    context.strokeStyle = 'rgba(255,255,255,0.55)'; context.lineWidth = 1.2 / this.scale
    context.beginPath(); context.moveTo(-8, 0); context.lineTo(8, 0); context.moveTo(0, -8); context.lineTo(0, 8); context.stroke()
  }
  GraphCanvas.prototype.drawLink = function (context, link) {
    var curve = this.linkCurve(link)
    if (!curve) return
    var hovered = String(link.id) === this.hoveredLinkId
    context.save()
    context.globalAlpha = this.appearance.linkOpacity
    context.strokeStyle = this.linkColor(link); context.lineWidth = (this.appearance.linkWidth + (hovered ? 1 : 0)) / this.scale
    context.beginPath(); context.moveTo(curve.start[0], curve.start[1]); context.bezierCurveTo(curve.control1[0], curve.control1[1], curve.control2[0], curve.control2[1], curve.end[0], curve.end[1]); context.stroke()
    context.restore()
  }
  GraphCanvas.prototype.portTypeKey = function (type) {
    if (type === -1) return 'event'
    if (type == null || type === 0 || type === '*' || type === '') return 'generic'
    // Prefer the shared parameter vocabulary so `[point]`, `Rhino.Geometry.Point`
    // and `point` all paint with the same colour and glyph.
    var Cast = paramCast()
    if (Cast) return Cast.parse(type).key
    var key = String(type).toLowerCase().trim().replace(/\[\]$/, '').split('.').pop().replace(/^(gh_|param_)/, '')
    return portTypeAliases[key] || key
  }
  GraphCanvas.prototype.portTypeColor = function (type) {
    var key = this.portTypeKey(type)
    if (portTypeColors[key]) return portTypeColors[key]
    var hash = 0
    for (var index = 0; index < key.length; index++) hash = (hash * 31 + key.charCodeAt(index)) >>> 0
    return 'hsl(' + (hash % 360) + ', 38%, 38%)'
  }
  GraphCanvas.prototype.linkColor = function (link) {
    if (this.appearance.linkColorMode === 'custom') return this.appearance.linkColor
    var source = this.graph.getNodeById(link.origin_id)
    var target = this.graph.getNodeById(link.target_id)
    var type = source && source.outputs[link.origin_slot] && source.outputs[link.origin_slot].type
    if (this.portTypeKey(type) === 'generic') type = target && target.inputs[link.target_slot] && target.inputs[link.target_slot].type
    return this.portTypeColor(type)
  }
  GraphCanvas.prototype.inputSourceType = function (node, index) {
    if (!node || !node.getInputLinks) return null
    var ids = node.getInputLinks(index)
    if (!ids.length) return null
    var link = this.graph.links.get(String(ids[0]))
    var source = link && this.graph.getNodeById(link.origin_id)
    var output = source && source.outputs[link.origin_slot]
    return output ? output.type : null
  }
  // Describes how a wire is converted at its input, for the port ring and menus.
  GraphCanvas.prototype.portCastStyle = function (node, index) {
    var port = node && node.inputs && node.inputs[index]
    if (!port) return null
    var sourceType = this.inputSourceType(node, index)
    if (sourceType == null) return null
    var Cast = paramCast()
    if (!Cast) return null
    var source = Cast.parse(sourceType)
    var target = Cast.parse(port.type)
    if (source.key === target.key && source.list === target.list && source.accepted.length === 1 && target.accepted.length === 1) return null
    var castable = Cast.canCast(sourceType, port.type)
    return {
      fromType: sourceType,
      castable: castable,
      castColor: castable ? this.portTypeColor(sourceType) : '#d9534f',
      dashed: !castable,
      label: Cast.describe(sourceType, port.type)
    }
  }
  GraphCanvas.prototype.connectionHint = function (point) {
    if (!this.connecting) return null
    var target = this.slotAt(point)
    if (!target) return null
    if (this.connecting.direction === 'input' && target.input) return null
    if (this.connecting.direction === 'output' && !target.input) return null
    var ports = target.input ? target.node.inputs : target.node.outputs
    var port = ports[target.index]
    if (!port) return null
    var fromType = this.connecting.direction === 'input' ? port.type : this.connecting.type
    var toType = this.connecting.direction === 'input' ? this.connecting.type : port.type
    var Cast = paramCast()
    return {
      fromType: fromType,
      toType: toType,
      castable: Cast ? Cast.canCast(fromType, toType) : true,
      label: Cast ? Cast.describe(fromType, toType) : ''
    }
  }
  GraphCanvas.prototype.drawGroup = function (context, group) {
    var selected = this.selected_group === group
    context.save()
    context.fillStyle = group.color
    context.globalAlpha = 0.25
    context.fillRect(group.pos[0], group.pos[1], group.size[0], group.size[1])
    context.globalAlpha = selected ? 0.95 : 0.62
    context.strokeStyle = group.color
    context.lineWidth = (selected ? 2 : 1) / this.scale
    context.strokeRect(group.pos[0], group.pos[1], group.size[0], group.size[1])
    context.globalAlpha = 0.9
    context.fillStyle = group.color
    context.font = Math.max(12, group.font_size) + 'px Arial'
    context.textBaseline = 'bottom'
    context.fillText(group.title, group.pos[0] + 8, group.pos[1] - 4)
    context.strokeStyle = group.color
    context.beginPath()
    context.moveTo(group.pos[0] + group.size[0] - 14, group.pos[1] + group.size[1])
    context.lineTo(group.pos[0] + group.size[0], group.pos[1] + group.size[1] - 14)
    context.stroke()
    context.restore()
  }
  GraphCanvas.prototype.drawSelectionRectangle = function (context, rectangle) {
    var left = Math.min(rectangle[0], rectangle[2]); var top = Math.min(rectangle[1], rectangle[3])
    var width = Math.abs(rectangle[2] - rectangle[0]); var height = Math.abs(rectangle[3] - rectangle[1])
    context.save()
    context.fillStyle = 'rgba(79, 172, 254, 0.25)'; context.strokeStyle = 'rgba(79, 172, 254, 0.9)'; context.lineWidth = 1 / this.scale
    context.fillRect(left, top, width, height); context.strokeRect(left, top, width, height)
    context.restore()
  }
  GraphCanvas.prototype.drawTemporaryLink = function (context) {
    if (this.connecting.node.flags && this.connecting.node.flags.collapsed) return
    var fromInput = this.connecting.direction === 'input'
    var a = fromInput ? this.connecting.current : this.connecting.start
    var b = fromInput ? this.connecting.start : this.connecting.current
    var distance = this.appearance.linkShape === 'straight' ? 0 : Math.max(50, Math.abs(b[0] - a[0]) * 0.45)
    var hint = this.connectionHint(this.connecting.current)
    var incompatible = hint && !hint.castable
    context.save()
    context.globalAlpha = this.appearance.linkOpacity
    context.strokeStyle = incompatible
      ? '#d9534f'
      : this.appearance.linkColorMode === 'custom' ? this.appearance.linkColor : this.portTypeColor(this.connecting.type)
    context.lineWidth = this.appearance.linkWidth / this.scale
    if (incompatible && typeof context.setLineDash === 'function') context.setLineDash([5, 4])
    context.beginPath(); context.moveTo(a[0], a[1]); context.bezierCurveTo(a[0] + distance, a[1], b[0] - distance, b[1], b[0], b[1]); context.stroke()
    if (typeof context.setLineDash === 'function') context.setLineDash([])
    context.restore()
    if (incompatible) {
      context.save()
      context.font = '11px ' + this.appearance.fontFamily
      context.fillStyle = '#ffb3ae'
      context.textAlign = 'center'
      context.textBaseline = 'bottom'
      context.fillText('No conversion', this.connecting.current[0], this.connecting.current[1] - 10)
      context.restore()
    }
  }
  GraphCanvas.prototype.roundedRect = function (context, x, y, width, height, radius) {
    if (typeof context.roundRect === 'function') { context.roundRect(x, y, width, height, radius); return }
    var value = Array.isArray(radius) ? Number(radius[0]) || 0 : Number(radius) || 0
    value = Math.min(value, Math.abs(width) / 2, Math.abs(height) / 2)
    context.moveTo(x + value, y)
    context.arcTo(x + width, y, x + width, y + height, value)
    context.arcTo(x + width, y + height, x, y + height, value)
    context.arcTo(x, y + height, x, y, value)
    context.arcTo(x, y, x + width, y, value)
  }
  // The pill-shaped parameter node. Drawn instead of the card shape when
  // isCompactNode() holds; the node's own onDrawForeground value text is not used
  // here because the value sits inline with the title instead of below it.
  GraphCanvas.prototype.drawCompactNode = function (context, node, selected) {
    var settings = this.appearance
    var width = this.nodeDisplayWidth(node)
    var height = compactNodeHeight()
    var top = -PandaUI.NODE_TITLE_HEIGHT
    var midY = top + height / 2
    var Cast = paramCast()
    var type = node.parameterType || (node.properties && node.properties.type) || 'generic'

    context.save(); context.filter = 'none'; context.globalAlpha = 1
    context.translate(node.pos[0], node.pos[1])
    context.shadowColor = 'transparent'

    // Status caption above the pill, coloured like the execution state.
    var execution = executionStatus(node)
    context.fillStyle = execution.color
    context.font = '12px ' + settings.fontFamily
    context.textAlign = 'left'
    context.textBaseline = 'middle'
    context.fillText(execution.label, 0, top - 12)

    var radius = height / 2
    context.beginPath(); this.roundedRect(context, 0, top, width, height, radius)
    if (settings.backgroundOpacity > 0) {
      context.fillStyle = NodeAppearance.rgba(settings.backgroundColor, settings.backgroundOpacity)
      context.fill()
    }
    context.strokeStyle = selected ? settings.selectedBorderColor : settings.borderColor
    var borderWidth = selected ? settings.selectedBorderWidth : settings.borderWidth
    if (borderWidth > 0) {
      context.lineWidth = borderWidth / this.scale
      context.beginPath(); this.roundedRect(context, 0, top, width, height, radius); context.stroke()
    }

    // One chip per side, sitting on the outline at the vertical centre. A tangle of
    // icons would undo the point of the compact shape, so these are the only marks.
    var icons = this.paramIcons || PandaUI.ParamIcons || null
    var iconSize = Math.max(0, Number(settings.portIconSize) || 0)
    var useIcons = settings.showPortIcons !== false && !!icons && iconSize > 0 && this.scale >= 0.45
    var inset = useIcons ? iconSize / 2 + 6 : 10
    if (useIcons) {
      if (node.inputs.length) {
        var inputCast = this.portCastStyle(node, 0)
        icons.drawChip(context, node.inputs[0].type, 0, midY, iconSize, {
          fill: this.portTypeColor(node.inputs[0].type),
          glyph: 'rgba(255, 255, 255, 0.94)',
          scale: this.scale,
          persistent: node.inputs[0].persistentData !== undefined,
          castColor: inputCast ? inputCast.castColor : null,
          castDashed: inputCast ? inputCast.dashed : false
        })
      }
      if (node.outputs.length) {
        icons.drawChip(context, type, width, midY, iconSize, {
          fill: this.portTypeColor(type),
          glyph: 'rgba(255, 255, 255, 0.94)',
          scale: this.scale
        })
      }
    } else {
      context.fillStyle = this.portTypeColor(type)
      if (node.inputs.length) { context.beginPath(); context.arc(0, midY, settings.portRadius, 0, Math.PI * 2); context.fill() }
      if (node.outputs.length) { context.beginPath(); context.arc(width, midY, settings.portRadius, 0, Math.PI * 2); context.fill() }
    }

    // Title, plus the stored value when it says something the title does not.
    // A wired input makes the pill show the live source value instead, in the
    // link colour, so a pass-through parameter is visibly distinct.
    var title = typeof node.getTitle === 'function' ? String(node.getTitle()) : String(node.title || node.type)
    var connected = node.inputs.length > 0 && typeof node.isInputConnected === 'function' && node.isInputConnected(0)
    var detail = ''
    if (Cast) {
      var value = connected ? node.getInputData(0) : node.properties && node.properties.value
      var text = Cast.format(value, type, { detail: false })
      if (text && text !== title && text !== 'No data' && text !== 'Null' && text !== '—') detail = text
    }
    var textLeft = inset + 2
    var textRight = width - inset - 2
    context.textAlign = 'left'
    context.textBaseline = 'middle'
    context.font = '600 ' + settings.titleFontSize + 'px ' + settings.fontFamily
    if (detail) {
      var detailFont = '11px ' + settings.fontFamily
      context.font = detailFont
      var detailWidth = context.measureText(detail).width
      var available = Math.max(1, textRight - textLeft)
      var titleFont = '600 ' + settings.titleFontSize + 'px ' + settings.fontFamily
      context.font = titleFont
      var titleWidth = context.measureText(title).width
      // Drop the value rather than let it crowd or clip the name.
      if (titleWidth + 6 + detailWidth <= available) {
        context.fillStyle = settings.titleColor
        context.fillText(title, textLeft, midY, available)
        context.font = detailFont
        context.fillStyle = connected ? '#7fc4ef' : settings.textColor
        context.globalAlpha = connected ? 1 : 0.75
        context.fillText(detail, textLeft + titleWidth + 6, midY + 0.5, Math.max(1, available - titleWidth - 6))
        context.globalAlpha = 1
      } else {
        context.fillStyle = settings.titleColor
        context.fillText(title, textLeft, midY, available)
      }
    } else {
      context.fillStyle = settings.titleColor
      context.fillText(title, textLeft, midY, Math.max(1, textRight - textLeft))
    }

    if (node._widgetRenderError || node._executionError) {
      context.fillStyle = '#ff8a80'
      context.font = '11px Arial'
      context.textAlign = 'left'
      context.fillText(String(node._widgetRenderError || node._executionError).slice(0, 60), 8, midY, Math.max(1, width - 16))
    }
    context.restore()
  }

  GraphCanvas.prototype.drawNode = function (context, node) {
    var settings = this.appearance
    var selected = !!this.selected_nodes[node.id]
    var compact = this.isCompactNode(node)
    if (compact) { this.drawCompactNode(context, node, selected); return }
    var bodyHeight = this.nodeBodyHeight(node)
    var width = this.nodeDisplayWidth(node)
    var stateColors = { idle: '#ffffff', ready: '#ffffff', running: '#f4be4f', success: '#49b675', warning: '#d99b24', error: '#d94f4f', aborting: '#f4be4f', aborted: '#ffffff' }
    var color = stateColors[node._executionState] || stateColors.idle
    context.save(); context.filter = 'none'; context.globalAlpha = 1; context.translate(node.pos[0], node.pos[1])
    context.shadowColor = 'transparent'
    var execution = executionStatus(node)
    context.fillStyle = execution.color
    context.font = '12px ' + settings.fontFamily
    context.textAlign = 'left'
    context.textBaseline = 'middle'
    context.fillText(execution.label, 0, -40)
    context.save()
    context.beginPath(); this.roundedRect(context, 0, -28, width, bodyHeight + 28, settings.cornerRadius); context.clip()
    // A widget panel is a real surface, so its node gets an opaque card.
    //
    // backgroundOpacity defaults to 0, which is right for a plain node - only the title
    // band and border show. For a node that hosts a DOM panel it is wrong: the panel sits
    // inset by 12px and the title band is 25% opaque, so the canvas grid showed through
    // the margins and the whole panel read as semi-transparent. Painting the body and the
    // title band solid gives the panel a card to sit on.
    var opaquePanel = this.hasWidgetPanel(node)
    if (bodyHeight && (settings.backgroundOpacity > 0 || opaquePanel)) {
      context.fillStyle = NodeAppearance.rgba(settings.backgroundColor, opaquePanel ? 1 : settings.backgroundOpacity)
      context.fillRect(0, 0, width, bodyHeight)
    }
    context.fillStyle = NodeAppearance.rgba(settings.titleBackgroundColor, opaquePanel ? 1 : settings.titleOpacity); context.fillRect(0, -28, width, 28)
    context.restore()
    context.strokeStyle = selected ? settings.selectedBorderColor : settings.borderColor
    var borderWidth = selected ? settings.selectedBorderWidth : settings.borderWidth
    var collapsed = node.flags && node.flags.collapsed
    if (!collapsed && borderWidth > 0) {
      context.lineWidth = borderWidth / this.scale
      context.beginPath(); this.roundedRect(context, 0, -28, width, bodyHeight + 28, settings.cornerRadius); context.stroke()
    }
    if (!collapsed && settings.showStatusLine) {
      context.strokeStyle = color; context.lineWidth = 1 / this.scale
      context.beginPath(); context.moveTo(1, 0); context.lineTo(width - 1, 0); context.stroke()
    }
    var titleLeft = 10
    if (this.paramIcons && node.parameterType) {
      this.paramIcons.drawChip(context, node.parameterType, 13, -14, 14, {
        fill: this.portTypeColor(node.parameterType),
        glyph: 'rgba(255, 255, 255, 0.94)',
        scale: this.scale,
        outline: false
      })
      titleLeft = 25
    }
    context.fillStyle = settings.titleColor; context.font = '600 ' + settings.titleFontSize + 'px ' + settings.fontFamily
    context.textBaseline = 'middle'; context.textAlign = 'left'
    context.fillText(typeof node.getTitle === 'function' ? node.getTitle() : (node.title || node.type), titleLeft, -14, Math.max(1, width - titleLeft - (settings.showStatusBadge ? 32 : 10)))
    if (!(node.flags && node.flags.collapsed) && typeof node.onDrawBackground === 'function') {
      context.save(); node.onDrawBackground(this.nodeContentContext(context), this); context.restore()
    }
    context.font = settings.fontSize + 'px ' + settings.fontFamily
    var portTextColor = settings.textColor
    var labelWidth = function (ports) { return ports.reduce(function (maximum, port) { var metrics = context.measureText(port.name); return Math.max(maximum, metrics && metrics.width || String(port.name).length * settings.fontSize * 0.6) }, 0) }
    var inputWidth = labelWidth(node.inputs); var outputWidth = labelWidth(node.outputs)
    var labelScale = Math.min(1, Math.max(1, width - 32) / Math.max(1, inputWidth + outputWidth))
    var Cast = paramCast()
    var icons = this.paramIcons || PandaUI.ParamIcons || null
    var iconSize = Math.max(0, Number(settings.portIconSize) || 0)
    var useIcons = settings.showPortIcons !== false && !!icons && iconSize > 0 && this.scale >= 0.45
    var labelInset = useIcons ? Math.max(10, iconSize / 2 + 3) : 10
    if (!(node.flags && node.flags.collapsed)) node.inputs.forEach(function (slot, index) {
      var y = 34 + index * 22
      var color = settings.portColorMode === 'custom' ? settings.portColor : this.portTypeColor(slot.type)
      if (useIcons) {
        var cast = this.portCastStyle(node, index)
        var parsed = Cast ? Cast.parse(slot.type) : null
        icons.drawChip(context, slot.type, 0, y, iconSize, {
          fill: color,
          glyph: 'rgba(255, 255, 255, 0.94)',
          scale: this.scale,
          persistent: slot.persistentData !== undefined,
          list: !!(parsed && parsed.list),
          castColor: cast ? cast.castColor : null,
          castDashed: cast ? cast.dashed : false
        })
      } else {
        context.fillStyle = color
        context.beginPath(); context.arc(0, y, settings.portRadius, 0, Math.PI * 2); context.fill()
      }
      context.fillStyle = portTextColor; context.textAlign = 'left'; context.fillText(slot.name, labelInset, y, Math.max(1, inputWidth * labelScale))
    }, this)
    if (!(node.flags && node.flags.collapsed)) node.outputs.forEach(function (slot, index) {
      var y = 34 + index * 22
      var color = settings.portColorMode === 'custom' ? settings.portColor : this.portTypeColor(slot.type)
      if (useIcons) {
        var parsed = Cast ? Cast.parse(slot.type) : null
        icons.drawChip(context, slot.type, node.size[0], y, iconSize, {
          fill: color,
          glyph: 'rgba(255, 255, 255, 0.94)',
          scale: this.scale,
          list: !!(parsed && parsed.list)
        })
      } else {
        context.fillStyle = color
        context.beginPath(); context.arc(node.size[0], y, settings.portRadius, 0, Math.PI * 2); context.fill()
      }
      context.fillStyle = portTextColor; context.textAlign = 'right'; context.fillText(slot.name, node.size[0] - labelInset, y, Math.max(1, outputWidth * labelScale))
    }, this)
    var widgetY = this.widgetStartOffset(node)
    if (!node.widgetUI && !(node.flags && node.flags.collapsed)) node.widgets.forEach(function (widget, index) {
      var y = widgetY + index * 24
      context.fillStyle = NodeAppearance.rgba(settings.controlBackgroundColor, settings.controlOpacity); context.fillRect(8, y - 10, node.size[0] - 16, 20)
      var widgetValue = widget.property ? node.properties[widget.property] : widget.value
      if (widget.type === 'color') { context.fillStyle = /^#[\da-f]{6}$/i.test(widgetValue) ? widgetValue : '#ffffff'; context.fillRect(node.size[0] - 40, y - 7, 24, 14) }
      context.fillStyle = portTextColor; context.textAlign = 'left'; context.fillText(widget.name + ': ' + String(widgetValue), 13, y, Math.max(1, node.size[0] - (widget.type === 'color' ? 58 : 26)))
    }, this)
    var drawError = node._widgetRenderError ? 'Widget: ' + node._widgetRenderError : node._executionError
    if (!(node.flags && node.flags.collapsed) && drawError) { context.fillStyle = '#ff8a80'; context.textAlign = 'left'; context.font = '11px Arial'; context.fillText(String(drawError).slice(0, 60), 8, node.size[1] - 8, Math.max(1, width - 16)) }
    if (!(node.flags && node.flags.collapsed) && typeof node.onDrawForeground === 'function') {
      context.save(); node.onDrawForeground(this.nodeContentContext(context), this); context.restore()
    }
    if (settings.showResizeHandle && node.resizable !== false && !(node.flags && node.flags.collapsed)) {
      context.strokeStyle = settings.borderColor
      context.lineWidth = 1
      context.beginPath()
      context.moveTo(node.size[0] - 11, node.size[1] - 3); context.lineTo(node.size[0] - 3, node.size[1] - 11)
      context.moveTo(node.size[0] - 7, node.size[1] - 3); context.lineTo(node.size[0] - 3, node.size[1] - 7)
      context.stroke()
    }
    if (this.renderer && node._attributes) this.renderer.drawNodeState(node, node._attributes.syncFromNode(), context)
    context.restore()
  }
  GraphCanvas.prototype.nodeContentContext = function (context) {
    var canvas = this
    if (!this._nodeContentContexts) this._nodeContentContexts = new WeakMap()
    if (this._nodeContentContexts.has(context)) return this._nodeContentContexts.get(context)
    var contentContext = new Proxy(context, {
      get: function (target, key) {
        if (key === 'fill' || key === 'fillRect') return function () {
          target.save(); target.globalAlpha = canvas.appearance.controlOpacity
          target.fillStyle = canvas.nodeBackgroundColor(target.fillStyle)
          target[key].apply(target, arguments); target.restore()
        }
        if (key === 'fillText' || key === 'strokeText') return function () {
          target.save(); target.globalAlpha = 1; target.filter = 'none'; target.shadowColor = 'transparent'
          target.fillStyle = canvas.appearance.textColor; target.strokeStyle = canvas.appearance.textColor
          // Icon fonts encode glyphs/ligatures, not ordinary text. Replacing
          // their family makes toolbar names spill across adjacent buttons.
          if (!/(?:icons|symbols|fontawesome)/i.test(target.font)) target.font = target.font.replace(/[\d.]+px\s+.+$/, canvas.appearance.fontSize + 'px ' + canvas.appearance.fontFamily)
          target[key].apply(target, arguments); target.restore()
        }
        var value = target[key]
        return typeof value === 'function' ? value.bind(target) : value
      },
      set: function (target, key, value) { target[key] = value; return true }
    })
    this._nodeContentContexts.set(context, contentContext)
    return contentContext
  }
  GraphCanvas.prototype.nodeBackgroundColor = function (style) {
    if (typeof style !== 'string') return style
    if (!this._backgroundColors) {
      this._backgroundColors = new Map()
      var canvas = document.createElement('canvas')
      canvas.width = 1; canvas.height = 1
      this._backgroundColorContext = canvas.getContext('2d', { willReadFrequently: true })
    }
    if (this._backgroundColors.has(style)) return this._backgroundColors.get(style)
    var context = this._backgroundColorContext
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = style; context.fillRect(0, 0, 1, 1)
    var color = context.getImageData(0, 0, 1, 1).data
    var opaque = color[3] ? 'rgb(' + color[0] + ',' + color[1] + ',' + color[2] + ')' : 'transparent'
    if (this._backgroundColors.size >= 256) this._backgroundColors.clear()
    this._backgroundColors.set(style, opaque)
    return opaque
  }
  GraphCanvas.prototype.closeMenu = function () {
    if (this.menu && this.menu._pandauiFitFrame && typeof global.cancelAnimationFrame === 'function') global.cancelAnimationFrame(this.menu._pandauiFitFrame)
    if (this.menu && this.menu.parentNode) this.menu.parentNode.removeChild(this.menu)
    this.menu = null
  }
  GraphCanvas.prototype.showContextMenu = function (event, node, group, link) {
    var slot = this.portMenuAt(this.toGraph(event.clientX, event.clientY))
    if (slot) this.showPortMenu(event.clientX, event.clientY, slot)
    else if (node) this.showNodeMenu(event.clientX, event.clientY, node)
    else if (group) this.showGroupMenu(event.clientX, event.clientY, group)
    else if (link) this.showLinkMenu(event.clientX, event.clientY, link)
    else this.showAddNodeMenu(event.clientX, event.clientY, this.toGraph(event.clientX, event.clientY))
  }
  GraphCanvas.prototype.portMenuAt = function (point) {
    var hit = this.slotAt(point)
    var node = this.nodeAt(point)
    if (hit && (!node || node === hit.node)) return hit
    if (!node || node.flags && node.flags.collapsed) return null
    this.context.save()
    this.context.font = '12px Arial'
    for (var direction = 0; direction < 2; direction++) {
      var input = direction === 0
      var ports = input ? node.inputs : node.outputs
      for (var index = 0; index < ports.length; index++) {
        var pos = this.slotPosition(node, input, index)
        var width = Math.min(node.size[0] / 2, this.context.measureText(ports[index].name).width + 16)
        if (Math.abs(point[1] - pos[1]) <= 10 && (input ? point[0] >= pos[0] && point[0] <= pos[0] + width : point[0] <= pos[0] && point[0] >= pos[0] - width)) {
          this.context.restore()
          return { node: node, input: input, index: index, pos: pos }
        }
      }
    }
    this.context.restore()
    return null
  }
  GraphCanvas.prototype.createMenu = function (x, y) {
    if (this.tooltip) this.tooltip.hide()
    this.closeMenu()
    var menu = document.createElement('div')
    menu.className = 'pandaui-node-menu'
    menu._pandauiAnchorX = Number(x) || 0
    menu._pandauiAnchorY = Number(y) || 0
    document.body.appendChild(menu)
    this.menu = menu
    this.scheduleMenuFit(menu)
    return menu
  }
  GraphCanvas.prototype.fitMenuToCanvas = function (menu) {
    if (!menu || !menu.parentNode || !this.canvas) return menu
    var canvasRect = this.canvas.getBoundingClientRect()
    var margin = 6
    var availableWidth = Math.max(1, canvasRect.width - margin * 2)
    var availableHeight = Math.max(1, canvasRect.height - margin * 2)
    var preferredMinimumWidth = menu.classList.contains('pandaui-node-menu--add') ? 180 : (menu.classList.contains('pandaui-node-menu--search') ? 300 : 220)
    menu.style.minWidth = Math.min(preferredMinimumWidth, availableWidth) + 'px'
    menu.style.maxWidth = availableWidth + 'px'
    menu.style.maxHeight = availableHeight + 'px'
    var width = Math.min(menu.offsetWidth, availableWidth)
    var height = Math.min(menu.offsetHeight, availableHeight)
    var minimumLeft = canvasRect.left + margin
    var minimumTop = canvasRect.top + margin
    var maximumLeft = Math.max(minimumLeft, canvasRect.right - width - margin)
    var maximumTop = Math.max(minimumTop, canvasRect.bottom - height - margin)
    menu.style.left = Math.max(minimumLeft, Math.min(menu._pandauiAnchorX, maximumLeft)) + 'px'
    menu.style.top = Math.max(minimumTop, Math.min(menu._pandauiAnchorY, maximumTop)) + 'px'
    return menu
  }
  GraphCanvas.prototype.scheduleMenuFit = function (menu) {
    if (!menu || !menu.parentNode) return
    if (menu._pandauiFitFrame && typeof global.cancelAnimationFrame === 'function') global.cancelAnimationFrame(menu._pandauiFitFrame)
    var fit = function () {
      menu._pandauiFitFrame = null
      this.fitMenuToCanvas(menu)
    }.bind(this)
    if (typeof global.requestAnimationFrame === 'function') menu._pandauiFitFrame = global.requestAnimationFrame(fit)
    else setTimeout(fit, 0)
  }
  GraphCanvas.prototype.addMenuItem = function (menu, label, callback) {
    var item = document.createElement('button'); item.type = 'button'; item.textContent = label; item.addEventListener('click', function () { this.closeMenu(); callback() }.bind(this)); menu.appendChild(item)
    this.scheduleMenuFit(this.menu || menu)
    return item
  }
  GraphCanvas.prototype.addMenuHeading = function (menu, label) {
    var heading = document.createElement('div')
    heading.className = 'pandaui-node-menu__section'
    heading.textContent = label
    menu.appendChild(heading)
    this.scheduleMenuFit(this.menu || menu)
    return heading
  }
  GraphCanvas.prototype.addMenuNote = function (menu, label) {
    var note = document.createElement('div')
    note.className = 'pandaui-node-menu__note'
    note.textContent = label
    menu.appendChild(note)
    this.scheduleMenuFit(this.menu || menu)
    return note
  }
  GraphCanvas.prototype.addMenuSeparator = function (menu) {
    var separator = document.createElement('div')
    separator.className = 'pandaui-node-menu__separator'
    separator.setAttribute('role', 'separator')
    menu.appendChild(separator)
    this.scheduleMenuFit(this.menu || menu)
    return separator
  }
  GraphCanvas.prototype.nodeMenuColor = function (value) {
    var palette = ['#83c5be', '#8ecae6', '#a8dadc', '#b8a1e5', '#f4a261', '#e9c46a', '#e5989b', '#90be6d', '#f28482', '#cdb4db', '#72b7b2', '#f6bd60']
    var key = String(value || 'node')
    var hash = 0
    for (var index = 0; index < key.length; index++) hash = (hash * 31 + key.charCodeAt(index)) >>> 0
    return palette[hash % palette.length]
  }
  GraphCanvas.prototype.styleNodeMenuItem = function (item, key) {
    if (!item) return item
    item.style.color = this.nodeMenuColor(key)
    item.style.borderLeft = '3px solid ' + this.nodeMenuColor(key)
    item.style.paddingLeft = '5px'
    item.dataset.nodeColor = 'true'
    return item
  }
  GraphCanvas.prototype.disconnectNodeInputs = function (node) {
    var changed = false
    node.inputs.forEach(function (input, index) {
      if (input.link == null) return
      node.disconnectInput(index, { silent: true })
      changed = true
    })
    if (changed) this.graph.commitHistory('disconnect-node-inputs')
    return changed
  }
  GraphCanvas.prototype.disconnectNodeOutputs = function (node) {
    var changed = false
    node.outputs.forEach(function (output, index) {
      if (!output.links || !output.links.length) return
      node.disconnectOutput(index, { silent: true })
      changed = true
    })
    if (changed) this.graph.commitHistory('disconnect-node-outputs')
    return changed
  }
  GraphCanvas.prototype.moveNodeInRenderOrder = function (node, front) {
    var index = this.graph._nodes.indexOf(node)
    if (index < 0) return false
    var ordered = this.graph._nodes.filter(function (item) { return item !== node })
    if (front) ordered.push(node)
    else ordered.unshift(node)
    this.graph.applyOperation({ type: 'reorder_nodes', payload: { ids: ordered.map(function (item) { return item.id }) } }, { label: front ? 'bring-node-front' : 'send-node-back' })
    this.setDirty()
    return true
  }
  GraphCanvas.prototype.showNodeMenu = function (x, y, node) {
    if (!this.selected_nodes[node.id]) this.selectNode(node)
    var menu = this.createMenu(x, y)
    this.addMenuItem(menu, Object.keys(this.selected_nodes).length > 1 ? 'Delete Selected Nodes' : 'Delete', function () { this.deleteSelection() }.bind(this))
    var groupItem = this.addMenuItem(menu, 'Group Selected Nodes', function () { this.groupSelection() }.bind(this))
    groupItem.disabled = Object.keys(this.selected_nodes).length < 2
    var previewItem = this.addMenuItem(menu, 'Show Preview', function () {
      node.setPreviewVisible(node.flags.previewVisible === false)
      this.graph.commitHistory('node-preview-visibility', node)
      this.setDirty()
    }.bind(this))
    previewItem.setAttribute('role', 'menuitemcheckbox')
    previewItem.setAttribute('aria-checked', String(node.flags.previewVisible !== false))
    var checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = node.flags.previewVisible !== false
    checkbox.tabIndex = -1
    checkbox.style.pointerEvents = 'none'
    checkbox.style.marginRight = '8px'
    previewItem.prepend(checkbox)
    this.addMenuItem(menu, 'Run Node', function () { this.graph.invalidateNode(node, { source: true, propagate: true, reason: 'manual' }) }.bind(this))
    var activeExecution = node._activeExecutionContext || node._executionAbort || node._executionState === 'running' || node._executionState === 'aborting'
    if (activeExecution) this.addMenuItem(menu, 'Abort', function () {
      if (typeof node.abortExecution === 'function') node.abortExecution()
      else if (this.graph && typeof this.graph.abortSolution === 'function') this.graph.abortSolution()
      this.setDirty()
    }.bind(this))
    this.addMenuItem(menu, node.flags && node.flags.collapsed ? 'Expand' : 'Collapse', function () {
      node.flags = node.flags || {}
      node.flags.collapsed = !node.flags.collapsed
      this.graph.commitHistory('collapse-node', node)
      this.setDirty()
    }.bind(this))
    this.addMenuItem(menu, node.flags && node.flags.pinned ? 'Unpin' : 'Pin', function () {
      node.flags = node.flags || {}
      node.flags.pinned = !node.flags.pinned
      this.graph.commitHistory('pin-node', node)
      this.setDirty()
    }.bind(this))
    this.addMenuItem(menu, 'Copy', function () { this.selectNode(node); this.copySelection() }.bind(this))
    this.addMenuItem(menu, 'Duplicate', function () { this.selectNode(node); this.duplicateSelection() }.bind(this))
    if (!node.parameterType) this.addMenuItem(menu, 'Rename…', function () {
      var name = global.prompt('Node name', node.title || '')
      if (name == null) return
      node.title = String(name) || node.title
      this.graph.commitHistory('rename-node', node)
      this.setDirty()
    }.bind(this))
    if (node.parameterType) {
      var Cast = paramCast()
      var parameterLabel = Cast ? Cast.label(node.parameterType) : String(node.parameterType)
      this.addMenuSeparator(menu)
      this.addMenuHeading(menu, 'Parameter')
      this.addMenuItem(menu, 'Rename…', function () {
        var name = global.prompt('Parameter name (blank shows the type name)', node.properties.name || '')
        if (name == null) return
        if (typeof node.setName === 'function') node.setName(name)
        else {
          node.properties.name = String(name)
          this.graph.commitHistory('parameter-name', node)
        }
        this.setDirty()
      }.bind(this))
      // Geometry parameters read their value off the scene or draw it directly.
      // There is no text form for them, so the value dialogs are not offered.
      var nodePick = this.parameterPickOptions(node.parameterType, {
        nodeId: node.id,
        apply: function (values, scope) {
          var value = values.length === 1 && (!scope || scope.mode !== 'tree') ? values[0] : values
          node.setValue(value)
          if (this.graph) this.graph.commitHistory('parameter-value', node)
        }.bind(this)
      })
      var nodeTyped = !Cast || typeof Cast.canType !== 'function' || Cast.canType(node.parameterType)
      if (nodePick && !nodeTyped) {
        if (nodePick.canPick) this.addMenuItem(menu, 'Pick from Scene', function () { this.runParameterPick(nodePick, 'pick') }.bind(this))
        if (nodePick.canDraw) this.addMenuItem(menu, 'Draw ' + parameterLabel, function () { this.runParameterPick(nodePick, 'draw') }.bind(this))
      } else {
        this.addMenuItem(menu, 'Set ' + parameterLabel + '…', function () { this.openParameterNodeDialog(node, 'single') }.bind(this))
        this.addMenuItem(menu, 'Set Multiple ' + (Cast ? Cast.pluralLabel(node.parameterType) : parameterLabel) + '…', function () { this.openParameterNodeDialog(node, 'list') }.bind(this))
        this.addMenuItem(menu, 'Manage ' + parameterLabel + ' Collection…', function () { this.openParameterNodeDialog(node, 'tree') }.bind(this))
        if (nodePick && (nodePick.canPick || nodePick.canDraw)) {
          if (nodePick.canPick) this.addMenuItem(menu, 'Pick from Scene', function () { this.runParameterPick(nodePick, 'pick') }.bind(this))
          if (nodePick.canDraw) this.addMenuItem(menu, 'Draw ' + parameterLabel, function () { this.runParameterPick(nodePick, 'draw') }.bind(this))
        }
      }
      if (Cast && Cast.isGeometry(node.parameterType) && node.outputs[0]) {
        this.addMenuItem(menu, 'Add to Scene', function () { node.outputs[0].addToScene() })
      }
      var clearParameter = this.addMenuItem(menu, 'Clear Values', function () {
        node.setValue(null)
        this.graph.commitHistory('parameter-value', node)
        this.setDirty()
      }.bind(this))
      clearParameter.disabled = node.properties.value == null
      // The parameter types are listed directly: no extra submenu level.
      this.addMenuSeparator(menu)
      this.addMenuHeading(menu, 'Parameter type')
      var keys = PandaUI.ParameterNodes && PandaUI.ParameterNodes.keys || []
      keys.forEach(function (key) {
        var item = this.addMenuItem(menu, (key === node.parameterType ? '● ' : '') + PandaUI.ParameterNodes.label(key), function () {
          node.applyParameterType(key)
          this.setDirty()
        }.bind(this))
        item.disabled = key === node.parameterType
      }, this)
    }
    if (node.type === 'param/cast') {
      var conversionCast = paramCast()
      var conversionKeys = PandaUI.ParameterNodes && PandaUI.ParameterNodes.keys || []
      this.addMenuSeparator(menu)
      this.addMenuHeading(menu, 'Convert from')
      conversionKeys.forEach(function (key) {
        if (key === 'generic') return
        var item = this.addMenuItem(menu, (key === node.properties.fromType ? '● ' : '') + conversionCast.label(key), function () {
          node.properties.fromType = key
          node.onConfigure()
          this.graph.invalidateNode(node, { source: true, propagate: true, reason: 'cast-conversion' })
          this.graph.commitHistory('cast-conversion', node)
          this.setDirty()
        }.bind(this))
        item.disabled = key === node.properties.fromType
      }, this)
      this.addMenuHeading(menu, 'Convert to')
      conversionKeys.forEach(function (key) {
        if (key === 'generic') return
        var item = this.addMenuItem(menu, (key === node.properties.toType ? '● ' : '') + conversionCast.label(key), function () {
          node.properties.toType = key
          node.onConfigure()
          this.graph.invalidateNode(node, { source: true, propagate: true, reason: 'cast-conversion' })
          this.graph.commitHistory('cast-conversion', node)
          this.setDirty()
        }.bind(this))
        item.disabled = key === node.properties.toType || !conversionCast.canCast(node.properties.fromType, key)
      }, this)
    }
    this.addMenuSeparator(menu)
    // Per-port disconnect items are listed inline instead of behind a submenu.
    if (node.inputs.length) {
      this.addMenuHeading(menu, 'Disconnect input')
      var anyInputLinked = false
      node.inputs.forEach(function (port, index) {
        var count = node.getInputLinks(index).length
        if (count) anyInputLinked = true
        var item = this.addMenuItem(menu, (index + 1) + '. ' + (port.label || port.name) + ' (' + count + ')', function () { node.disconnectInput(index) }.bind(this))
        item.disabled = count === 0
      }, this)
      var allInputs = this.addMenuItem(menu, 'All inputs', function () { this.disconnectNodeInputs(node) }.bind(this))
      allInputs.disabled = !anyInputLinked
    }
    if (node.outputs.length) {
      this.addMenuHeading(menu, 'Disconnect output')
      var anyOutputLinked = false
      node.outputs.forEach(function (port, index) {
        var count = (port.links || []).length
        if (count) anyOutputLinked = true
        var item = this.addMenuItem(menu, (index + 1) + '. ' + (port.label || port.name) + ' (' + count + ')', function () { node.disconnectOutput(index) }.bind(this))
        item.disabled = count === 0
      }, this)
      var allOutputs = this.addMenuItem(menu, 'All outputs', function () { this.disconnectNodeOutputs(node) }.bind(this))
      allOutputs.disabled = !anyOutputLinked
    }
    this.addMenuItem(menu, 'Bring to Front', function () { this.moveNodeInRenderOrder(node, true) }.bind(this))
    this.addMenuItem(menu, 'Send to Back', function () { this.moveNodeInRenderOrder(node, false) }.bind(this))
    this.addMenuSeparator(menu)
    // Runtime messages are shown in the menu itself rather than a submenu.
    this.addMenuHeading(menu, 'Runtime information')
    var messages = node._runtimeMessages || {}
    var sections = [
      { title: 'Request Error', values: node._executionError ? [node._executionError] : [] },
      { title: 'Errors', values: messages.errors || [] },
      { title: 'Warnings', values: messages.warnings || [] },
      { title: 'Remarks', values: messages.remarks || [] }
    ]
    var runtimeText = sections.filter(function (section) { return section.values.length }).map(function (section) {
      return section.title + ': ' + section.values.map(String).join('; ')
    }).join('\n')
    this.addMenuNote(menu, 'State: ' + (node._executionState || 'idle') + (runtimeText ? '\n' + runtimeText : '\nNo runtime messages.'))
    ;(typeof node.getExtraMenuOptions === 'function' ? node.getExtraMenuOptions(this) || [] : []).forEach(function (option) { this.addMenuItem(menu, option.content || option.label || 'Action', function () { if (option.callback) option.callback(node, option, null, menu, this) }) }, this)
  }
  GraphCanvas.prototype.showPortMenu = function (x, y, hit) {
    var node = hit.node
    var ports = hit.input ? node.inputs : node.outputs
    var port = ports[hit.index]
    if (!port) return
    var Cast = paramCast()
    var menu = this.createMenu(x, y)
    menu.dataset.portDirection = hit.input ? 'input' : 'output'
    menu.dataset.portIndex = String(hit.index)
    var typeLabel = Cast ? Cast.label(port.type) : String(port.type || 'Any')
    this.addMenuHeading(menu, (hit.input ? 'Input' : 'Output') + ' · ' + (port.name || ('Port ' + (hit.index + 1))))
    var notes = ['Type: ' + typeLabel]
    if (hit.input) {
      var sourceType = this.inputSourceType(node, hit.index)
      if (sourceType != null) notes.push('Wire: ' + (Cast ? (Cast.describe(sourceType, port.type) || 'Same type') : String(sourceType)))
      if (port.persistentData !== undefined) notes.push('Stored: ' + (Cast ? Cast.format(port.persistentData, port.type) : String(port.persistentData)))
    }
    this.addMenuNote(menu, notes.join('\n'))
    this.addMenuSeparator(menu)
    if (hit.input) {
      // A geometry value only exists in the scene, so it gets scene actions
      // instead of value dialogs that could only store a string.
      var portPick = this.parameterPickOptions(port.type, {
        nodeId: node.id,
        apply: function (values, scope) {
          var value = values.length === 1 && (!scope || scope.mode !== 'tree') ? values[0] : values
          this.setInputPersistentData(node, hit.index, value)
        }.bind(this)
      })
      var portTyped = !Cast || typeof Cast.canType !== 'function' || Cast.canType(port.type)
      if (portPick && !portTyped) {
        if (portPick.canPick) this.addMenuItem(menu, 'Pick from Scene', function () { this.runParameterPick(portPick, 'pick') }.bind(this))
        if (portPick.canDraw) this.addMenuItem(menu, 'Draw ' + typeLabel, function () { this.runParameterPick(portPick, 'draw') }.bind(this))
      } else {
        this.addMenuItem(menu, 'Set ' + typeLabel + '…', function () { this.openInputValueDialog(node, hit.index, 'single') }.bind(this))
        this.addMenuItem(menu, 'Set Multiple ' + (Cast ? Cast.pluralLabel(port.type) : typeLabel) + '…', function () { this.openInputValueDialog(node, hit.index, 'list') }.bind(this))
        this.addMenuItem(menu, 'Manage ' + typeLabel + ' Collection…', function () { this.openInputValueDialog(node, hit.index, 'tree') }.bind(this))
      }
      var clear = this.addMenuItem(menu, 'Clear Values', function () { this.setInputPersistentData(node, hit.index, undefined) }.bind(this))
      clear.disabled = port.persistentData === undefined
      var Tree = paramTree()
      if (Tree) {
        this.addMenuSeparator(menu)
        this.addMenuHeading(menu, 'Data tree')
        this.addMenuItem(menu, 'Data Access…', function () { this.showDataAccessMenu(x, y, node, hit.index) }.bind(this))
        this.addMenuItem(menu, 'Tree Operation…', function () { this.showTreeOpMenu(x, y, node, hit.index) }.bind(this))
        var treeNote = Tree.describe({ op: port.treeOp, access: port.dataAccess })
        if (treeNote) this.addMenuNote(menu, treeNote)
      }
      this.addMenuSeparator(menu)
      this.addMenuItem(menu, 'Extract Parameter', function () { this.createParameterFromPort(node, hit.index, true) }.bind(this))
      this.addMenuSeparator(menu)
    } else {
      this.addMenuItem(menu, 'Create Parameter', function () { this.createParameterFromPort(node, hit.index, false) }.bind(this))
      this.addMenuSeparator(menu)
    }
    var addToggle = function (label, key) {
      var item = this.addMenuItem(menu, label, function () {
        port.previewAttributes[key] = port.previewAttributes[key] === false
        port.refreshPreviewVisibility()
        this.graph.commitHistory('port-preview-visibility', node)
        this.setDirty()
      }.bind(this))
      item.setAttribute('role', 'menuitemcheckbox')
      item.setAttribute('aria-checked', String(port.previewAttributes[key] !== false))
      var checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = port.previewAttributes[key] !== false
      checkbox.tabIndex = -1
      checkbox.style.cssText = 'pointer-events:none;margin-right:8px;'
      item.prepend(checkbox)
    }.bind(this)
    addToggle('Show Preview', 'visible')
    addToggle('Preview Mesh', 'meshVisible')
    addToggle('Preview Edges / Points', 'wireVisible')
    this.addMenuItem(menu, 'Zoom', function () { port.zoomPreview() })
    if (!hit.input || (Cast && Cast.isGeometry(port.type))) this.addMenuItem(menu, 'Add to Scene', function () { port.addToScene() })
    this.addMenuSeparator(menu)
    var disconnect = this.addMenuItem(menu, 'Disconnect', function () {
      if (hit.input) node.disconnectInput(hit.index)
      else node.disconnectOutput(hit.index)
    })
    disconnect.disabled = hit.input ? !node.getInputLinks(hit.index).length : !(port.links && port.links.length)
    // No link into the node menu: a port's declared type belongs to its node, so
    // there is nothing type-related to change from here. Node-level actions stay
    // on the node body's own context menu.
  }
  GraphCanvas.prototype.setInputDataOption = function (node, index, options) {
    var port = node && node.inputs && node.inputs[index]
    if (!port || port.direction !== 'input') return false
    if (options && Object.prototype.hasOwnProperty.call(options, 'access')) port.setDataAccess(options.access)
    if (options && Object.prototype.hasOwnProperty.call(options, 'op')) port.setTreeOp(options.op)
    if (this.graph) {
      this.graph.commitHistory('input-data-tree', node)
      this.graph.invalidateNode(node, { source: true, propagate: true, reason: 'input-data-tree' })
    }
    this.setDirty()
    return true
  }
  GraphCanvas.prototype.showDataAccessMenu = function (x, y, node, index) {
    var Tree = paramTree()
    var port = node && node.inputs && node.inputs[index]
    if (!Tree || !port) return
    var menu = this.createMenu(x, y)
    this.addMenuItem(menu, '< Back', function () { this.showPortMenu(x, y, { node: node, input: true, index: index }) }.bind(this))
    this.addMenuHeading(menu, 'Data access')
    Tree.accesses.forEach(function (access) {
      var item = this.addMenuItem(menu, (access === (port.dataAccess || '') ? '● ' : '') + Tree.accessLabel(access), function () {
        this.setInputDataOption(node, index, { access: access })
      }.bind(this))
      item.disabled = access === (port.dataAccess || '')
    }, this)
    this.addMenuNote(menu, 'Item keeps one value, List a flat list, Tree the branch paths. The value is unchanged until applied.')
  }
  GraphCanvas.prototype.showTreeOpMenu = function (x, y, node, index) {
    var Tree = paramTree()
    var port = node && node.inputs && node.inputs[index]
    if (!Tree || !port) return
    var menu = this.createMenu(x, y)
    this.addMenuItem(menu, '< Back', function () { this.showPortMenu(x, y, { node: node, input: true, index: index }) }.bind(this))
    this.addMenuHeading(menu, 'Tree operation')
    Tree.ops.forEach(function (op) {
      var item = this.addMenuItem(menu, (op === (port.treeOp || '') ? '● ' : '') + Tree.opLabel(op), function () {
        this.setInputDataOption(node, index, { op: op })
      }.bind(this))
      item.disabled = op === (port.treeOp || '')
    }, this)
    this.addMenuNote(menu, 'Flatten merges branches, Graft gives every item its own branch, Simplify removes shared indices.')
  }
  GraphCanvas.prototype.setInputPersistentData = function (node, index, value) {
    var port = node && node.inputs && node.inputs[index]
    if (!port || port.direction !== 'input') return false
    var Cast = paramCast()
    if (value === undefined) port.clearPersistentData()
    else port.setPersistentData(Cast ? Cast.cloneValue(value) : value)
    if (this.graph) {
      this.graph.commitHistory('input-persistent-data', node)
      this.graph.invalidateNode(node, { source: true, propagate: true, reason: 'input-persistent-data' })
    }
    this.setDirty()
    return true
  }
  // Starts a scene pick or draw session from a menu entry and applies the result.
  GraphCanvas.prototype.runParameterPick = function (options, mode) {
    if (!options) return null
    return Promise.resolve()
      .then(function () { return options.request(mode) })
      .then(function (result) {
        if (!result || result.cancelled || !result.values || !result.values.length) return null
        options.onPicked(result.values, { mode: mode })
        return result.values
      })
      .catch(function (failure) {
        if (options.onError) options.onError(failure)
        return null
      })
  }
  // Describes the scene-pick capability for a parameter type, so a value dialog
  // can offer "Pick from Scene" / "Draw …" only when the host can serve it.
  GraphCanvas.prototype.parameterPickOptions = function (type, options) {
    var Pick = PandaUI.ParamPick || global.PandaUIParamPick
    if (!Pick || !Pick.available()) return null
    options = options || {}
    return {
      canPick: Pick.canPick(type),
      canDraw: Pick.canDraw(type),
      request: function (mode) { return Pick.request({ type: type, mode: mode, nodeId: options.nodeId }) },
      onPicked: function (values, scope) {
        if (typeof options.apply === 'function') options.apply(values, scope)
        this.setDirty()
      }.bind(this),
      onError: function (failure) {
        this.flashConnectionRefusal ? this.flashConnectionRefusal(failure && failure.message) : null
        if (global.console) global.console.warn('Parameter pick failed:', failure && failure.message)
      }.bind(this)
    }
  }
  GraphCanvas.prototype.openInputValueDialog = function (node, index, mode) {
    var port = node && node.inputs && node.inputs[index]
    var Dialog = PandaUI.ParamDataDialog || global.PandaUIParamDataDialog
    if (!port || !Dialog) return null
    var Cast = paramCast()
    var current = port.persistentData
    if (mode === 'single' && current !== undefined) {
      if (Array.isArray(current)) current = current[0]
      else if (Cast && Cast.isTree(current)) current = current.datas && current.datas[0]
    } else if (mode === 'list' && current !== undefined && !Array.isArray(current)) current = [current]
    // Unset inputs start from the type's built-in default, like a Grasshopper parameter.
    if (current === undefined && Cast) current = Cast.defaultValue(port.type)
    var typeLabel = Cast ? Cast.label(port.type) : String(port.type || 'Value')
    var title = mode === 'single' ? 'Set ' + typeLabel : mode === 'list' ? 'Set Multiple ' + (Cast ? Cast.pluralLabel(port.type) : typeLabel) : 'Manage ' + typeLabel + ' Collection'
    return Dialog.open({
      title: title,
      type: port.type,
      value: current,
      mode: mode,
      color: this.portTypeColor(port.type),
      persistent: current !== undefined,
      hint: 'Stored on "' + (port.name || 'input') + '" and used while this input is disconnected.',
      pick: this.parameterPickOptions(port.type, {
        nodeId: node && node.id,
        apply: function (values, scope) {
          // A single pick sets the value; several become a list, like Grasshopper.
          var value = values.length === 1 ? values[0] : values
          if (scope && scope.mode === 'tree') value = values
          this.setInputPersistentData(node, index, value)
        }.bind(this)
      }),
      onCommit: function (value) { this.setInputPersistentData(node, index, value) }.bind(this),
      onClear: function () { this.setInputPersistentData(node, index, undefined) }.bind(this)
    })
  }
  GraphCanvas.prototype.openParameterNodeDialog = function (node, mode) {
    var Dialog = PandaUI.ParamDataDialog || global.PandaUIParamDataDialog
    if (!node || !Dialog) return null
    var Cast = paramCast()
    var current = node.properties.value
    if (mode === 'single' && current !== undefined) {
      if (Array.isArray(current)) current = current[0]
      else if (Cast && Cast.isTree(current)) current = current.datas && current.datas[0]
    } else if (mode === 'list' && current !== undefined && !Array.isArray(current)) current = [current]
    var typeLabel = Cast ? Cast.label(node.parameterType) : String(node.parameterType || 'Value')
    return Dialog.open({
      title: mode === 'single' ? 'Set ' + typeLabel : mode === 'list' ? 'Set Multiple ' + (Cast ? Cast.pluralLabel(node.parameterType) : typeLabel) : 'Manage ' + typeLabel + ' Collection',
      type: node.parameterType,
      value: current,
      mode: mode,
      color: this.portTypeColor(node.parameterType),
      persistent: node.properties.value !== undefined,
      hint: 'Stored on this parameter node and output to the graph.',
      pick: this.parameterPickOptions(node.parameterType, {
        nodeId: node && node.id,
        apply: function (values, scope) {
          // A single pick sets the value; several become a list, like Grasshopper.
          var value = values.length === 1 && (!scope || scope.mode !== 'tree') ? values[0] : values
          node.setValue(value)
          if (this.graph) this.graph.commitHistory('parameter-value', node)
        }.bind(this)
      }),
      onCommit: function (value) {
        node.setValue(value)
        if (this.graph) this.graph.commitHistory('parameter-value', node)
      }.bind(this),
      onClear: function () {
        node.setValue(null)
        if (this.graph) this.graph.commitHistory('parameter-value', node)
      }.bind(this)
    })
  }
  GraphCanvas.prototype.createParameterFromPort = function (node, index, isInput) {
    var ports = isInput ? node.inputs : node.outputs
    var port = ports && ports[index]
    if (!port) return null
    var Cast = paramCast()
    var value = port.persistentData
    if (value === undefined) value = isInput ? node.getInputData(index) : port._data
    var key = Cast ? Cast.nodeKey(port.type) : 'generic'
    var parameterTypes = PandaUI.ParameterNodes && PandaUI.ParameterNodes.keys || []
    var type = 'param/' + (parameterTypes.indexOf(key) === -1 ? 'generic' : key)
    if (!PandaUI.nodeTypes[type]) return null
    var created = PandaUI.createNode(type)
    if (!created) return null
    created.properties.value = value === undefined ? Cast ? Cast.defaultValue(key) : null : (Cast ? Cast.cloneValue(value) : value)
    // The stored input value is copied, not moved: undoing the extraction must
    // leave the original parameter intact.
    var root = this
    this.graph.batchChanges(function () {
      var x = isInput
        ? node.pos[0] - Math.max(200, created.size[0]) - 32
        : node.pos[0] + this.nodeDisplayWidth(node) + 40
      var y = node.pos[1] + (isInput ? 34 + index * 22 - 28 : 0)
      created.pos = [x, y]
      this.graph.add(created, { silent: true })
      if (isInput) this.graph.connect(created, 0, node, index, { silent: true })
      else this.graph.connect(node, index, created, 0, { silent: true })
    }.bind(this), { label: isInput ? 'extract-parameter' : 'create-parameter' })
    root.selectNode(created)
    return created
  }
  GraphCanvas.prototype.showGroupMenu = function (x, y, group) {
    var menu = this.createMenu(x, y)
    this.addMenuItem(menu, 'Rename', function () {
      var title = global.prompt('Group name', group.title)
      if (title == null) return
      group.title = String(title) || 'Group'
      this.graph.commitHistory('rename-group', group)
      this.setDirty()
    }.bind(this))
    this.addMenuItem(menu, 'Select Nodes', function () {
      this.clearSelection()
      this.updateGroupNodes(group).forEach(function (node) { this.selectNode(node, true) }, this)
    }.bind(this))
    this.addMenuItem(menu, 'Fit View', function () { this.fitView(this.updateGroupNodes(group)) }.bind(this))
    this.addMenuItem(menu, 'Delete Group', function () { this.graph.removeGroup(group); if (this.selected_group === group) this.selected_group = null }.bind(this))
  }
  GraphCanvas.prototype.showLinkMenu = function (x, y, link) {
    var source = this.graph.getNodeById(link.origin_id)
    var target = this.graph.getNodeById(link.target_id)
    var output = source && source.outputs[link.origin_slot]
    var input = target && target.inputs[link.target_slot]
    var menu = this.createMenu(x, y)
    this.addMenuHeading(menu, 'Connection')
    this.addMenuNote(menu, (source ? source.title || source.type : '?') + ' · ' + (output ? output.name : '?') + '\n→ ' + (target ? target.title || target.type : '?') + ' · ' + (input ? input.name : '?'))
    var Cast = paramCast()
    if (output && input) {
      var conversion = Cast ? Cast.describe(output.type, input.type) : ''
      this.addMenuNote(menu, 'Conversion: ' + (conversion || 'Same type'))
    }
    this.addMenuSeparator(menu)
    var insert = this.addMenuItem(menu, 'Insert Cast Node', function () { this.insertCastNode(link) }.bind(this))
    insert.disabled = !(output && input) || (Cast ? !Cast.canCast(output.type, input.type) : false) || !PandaUI.nodeTypes['param/cast']
    this.addMenuItem(menu, 'Delete Connection', function () { this.graph.removeLink(link.id) }.bind(this))
  }
  GraphCanvas.prototype.insertCastNode = function (link) {
    var source = this.graph.getNodeById(link.origin_id)
    var target = this.graph.getNodeById(link.target_id)
    var output = source && source.outputs[link.origin_slot]
    var input = target && target.inputs[link.target_slot]
    if (!source || !target || !output || !input) return null
    var node = PandaUI.createNode('param/cast')
    if (!node) return null
    var Cast = paramCast()
    node.properties.fromType = Cast ? Cast.parse(output.type).key : 'generic'
    node.properties.toType = Cast ? Cast.parse(input.type).key : 'generic'
    if (node.inputs[0]) node.inputs[0].type = node.properties.fromType
    if (node.outputs[0]) node.outputs[0].type = node.properties.toType
    var start = this.slotPosition(source, false, link.origin_slot)
    var end = this.slotPosition(target, true, link.target_slot)
    node.pos = [Math.min(start[0], end[0]) + Math.max(30, Math.abs(end[0] - start[0]) * 0.35), (start[1] + end[1]) / 2 - 28]
    this.graph.batchChanges(function () {
      this.graph.removeLink(link.id, { silent: true })
      this.graph.add(node, { silent: true })
      this.graph.connect(source, link.origin_slot, node, 0, { silent: true })
      this.graph.connect(node, 0, target, link.target_slot, { silent: true })
    }.bind(this), { label: 'insert-cast' })
    this.selectNode(node)
    return node
  }
  GraphCanvas.prototype.availableNodeTypes = function (includeHidden) {
    return Object.keys(PandaUI.nodeTypes).sort().filter(function (type) {
      var constructor = PandaUI.nodeTypes[type]
      if (!constructor || constructor.pandauiPluginEnabled === false) return false
      if (includeHidden === true) return true
      var definition = constructor.pandauiDefinition || {}
      var exposure = String(definition.exposure || constructor.exposure || '').toLowerCase()
      return exposure !== 'hidden' && exposure.indexOf('hidden') === -1
    })
  }
  // Presentation paths only. Registered type strings remain serialization keys.
  var nodeMenuRoots = ['Panels', 'Parameters', 'Data', 'Math', 'Geometry', 'Transform', 'Display', 'Render', 'Robotics', 'Scripting', 'AI', 'Extensions']
  var nodeMenuAliases = {
    panels: ['Panels'], params: ['Parameters'], parameters: ['Parameters'], param: ['Parameters'],
    input: ['Parameters', 'Input'], widget: ['Parameters', 'Input'],
    basic: ['Data', 'Basic'], convert: ['Data', 'Conversion'], list: ['Data', 'Lists'],
    sets: ['Data', 'Sets'], string: ['Data', 'Text'], pandaui: ['Data', 'Trees'], data: ['Data'],
    math: ['Math'], maths: ['Math'], math3d: ['Math', '3D'], logic: ['Math', 'Logic'],
    annotations: ['Geometry', 'Annotation'], geometry: ['Geometry', 'Utilities'], curve: ['Geometry', 'Curve'], surface: ['Geometry', 'Surfaces'],
    mesh: ['Geometry', 'Meshes'], vector: ['Geometry', 'Vectors'], intersect: ['Geometry', 'Intersection'],
    mnurbs: ['Geometry', 'PNurbs'], transform: ['Transform'], display: ['Display'], render: ['Render'],
    robot: ['Robotics'], robotics: ['Robotics'], roboarm: ['Robotics', 'RoboArm'], 'kuka|prc': ['Robotics', 'RoboArm'],
    wb: ['Geometry', 'Meshes', 'WeaverBird'], graph: ['Scripting', 'Graph'], events: ['Scripting', 'Events'],
    mantis: ['Scripting', 'Mantis'], scripting: ['Scripting'], ai: ['AI'], extensions: ['Extensions']
  }
  var wasmMenuAliases = {
    nodecurvec: ['Geometry', 'Curve'], nodepointc: ['Geometry', 'Points'],
    nodemeshc: ['Geometry', 'Meshes'], nodesurfacec: ['Geometry', 'Surfaces'],
    nodesurfacesubc: ['Geometry', 'SurfaceSub'],
    nodemathc: ['Math'], nodexformc: ['Transform'], nodetrianglec: ['Geometry', 'Triangulation'],
    kukanodec: ['Robotics', 'RoboArm']
  }
  var nodeMenuAcronyms = Object.assign(Object.create(null), { ai: 'AI', ui: 'UI', uv: 'UV', rgb: 'RGB', rgba: 'RGBA', xyz: 'XYZ', xy: 'XY', xz: 'XZ', yz: 'YZ', '3d': '3D', '2d': '2D', subd: 'PNurbs', pnurbs: 'PNurbs', nurbs: 'NURBS', wasm: 'WASM' })
  function nodeCategoryLabel (value) {
    if (nodeMenuAcronyms[String(value).toLowerCase()]) return nodeMenuAcronyms[String(value).toLowerCase()]
    return String(value).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().split(/\s+/).map(function (word) {
      return nodeMenuAcronyms[word.toLowerCase()] || word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    }).join(' ')
  }
  GraphCanvas.prototype.nodeMenuPath = function (type) {
    var parts = String(type).split('/')
    parts.pop() // Node name/GUID is not a category.
    var sourceCategory = String(parts.shift() || '')
    var first = sourceCategory.toLowerCase()
    var prefix
    if (first === 'wasm') {
      var packageName = parts.shift() || 'Other'
      if (packageName.toLowerCase() === 'nodexformc' && /^(pnurbs|subd)$/i.test(parts[0])) {
        return ['Geometry', 'PNurbs'].concat(parts.slice(1).filter(Boolean).map(nodeCategoryLabel))
      }
      prefix = Object.prototype.hasOwnProperty.call(wasmMenuAliases, packageName.toLowerCase()) ? wasmMenuAliases[packageName.toLowerCase()] : null
      prefix = prefix || ['Extensions', nodeCategoryLabel(packageName)]
    } else if (first === 'nodec') {
      // Current NodeC/Edit nodes are control-point tools; keep future modules visible.
      if (String(parts[0]).toLowerCase() === 'edit') { parts.shift(); prefix = ['Geometry', 'Control Points'] }
      else prefix = ['Geometry', 'NodeC']
    } else {
      prefix = Object.prototype.hasOwnProperty.call(nodeMenuAliases, first) ? nodeMenuAliases[first] : ['Extensions', nodeCategoryLabel(sourceCategory || 'Other')]
    }
    return prefix.concat(parts.filter(Boolean).map(nodeCategoryLabel))
  }
  GraphCanvas.originalCommandNames = {
    'WASM/NodeXformC/PNurbs/a574d42f-b2c6-5190-888b-db6ced4e5ee2': 'tsknife',
    'WASM/NodeXformC/PNurbs/b1b26a5c-719b-4337-8780-d7baafa4ad06': 'tsquadball',
    'WASM/NodeXformC/PNurbs/e3b34a19-76db-4c46-815d-0d46bc32d855': 'tsmakeuniform'
  }
  GraphCanvas.prototype.nodeMenuLabel = function (type) {
    var ctor = PandaUI.nodeTypes[type]
    var definition = ctor && ctor.pandauiDefinition || {}
    var label = ctor && ctor.title || type.split('/').pop()
    if (definition.execution === 'wasm-package' && definition.metadata && definition.metadata.frontendImplementation && ['placeholder', 'unavailable'].includes(definition.metadata.frontendImplementation.status)) label += ' \u00b7 Unavailable'
    return label
  }
  GraphCanvas.prototype.addNodeAt = function (type, graphPoint, connection) {
    var node = PandaUI.createNode(type)
    if (!node) return null
    node.pos = graphPoint.slice()
    this.graph.add(node)
    if (connection && connection.node) {
      if (connection.direction === 'input') {
        var outputIndex = node.outputs.findIndex(function (output) {
          return PandaUI.isValidConnection(output && output.type, connection.type)
        })
        if (outputIndex >= 0) this.graph.connect(node, outputIndex, connection.node, connection.index, { append: true })
      } else {
        var inputIndex = node.inputs.findIndex(function (input) {
          return PandaUI.isValidConnection(connection.type, input && input.type)
        })
        if (inputIndex >= 0) this.graph.connect(connection.node, connection.index, node, inputIndex)
      }
    }
    return node
  }
  GraphCanvas.prototype.showAddNodeMenu = function (x, y, graphPoint, categoryPath, connection) {
    categoryPath = categoryPath || []
    var menu = this.createMenu(x, y)
    menu.classList.add('pandaui-node-menu--add')
    this.scheduleMenuFit(menu)
    var title = document.createElement('div')
    title.className = 'pandaui-node-menu__title'
    var Cast = paramCast()
    var connectionLabel = connection && connection.type
      ? (Cast ? Cast.label(connection.type) : String(connection.type))
      : ''
    title.textContent = categoryPath.length
      ? 'Add Node / ' + categoryPath.join(' / ')
      : (connection ? 'Add Node to ' + connectionLabel + ' Connection' : 'Add Node')
    menu.appendChild(title)

    var list = document.createElement('div')
    list.className = 'pandaui-node-menu__list'
    menu.appendChild(list)

    // A dangling wire opens a FLAT list of node types, never a folder tree.
    //
    // Two reasons. The candidate set is already small - a Curve wire narrows the catalogue
    // from 96 types to 27 - so a category level would cost a click to reach a handful of
    // entries. And a wire implies one question: which node takes this value? Making the
    // user walk Geometry > Curves to answer it is the long way round.
    //
    // The category is still visible as a dim suffix on each row, so the entries keep their
    // context without becoming folders. Browsing without a wire keeps the category tree,
    // which is right there: the whole catalogue would be an unusable flat list.
    if (connection) {
      var offered = this.connectionNodeTypes(connection)
      // Search field above the candidate list.
      //
      // The rows are ranked by match quality (see connectionNodeTypes) rather than sorted
      // alphabetically, and each label carries a dim "Category / Sub" suffix, so finding one
      // entry by eye means reading the whole list. A wire is also drawn while the menu is open,
      // which keeps the pointer busy. Typing narrows the list instead.
      //
      // Only shown when there is something to search: an empty list already explains itself
      // with the note below, and a search box over nothing would just be another dead control.
      var search = null
      if (offered.length) {
        search = document.createElement('input')
        search.type = 'search'
        search.className = 'pandaui-node-menu__search'
        search.placeholder = 'Search ' + offered.length + ' node' + (offered.length === 1 ? '' : 's')
        search.setAttribute('aria-label', 'Search nodes that accept this connection')
        search.autocomplete = 'off'
        menu.insertBefore(search, list)
      }

      // connectionNodeTypes() already ranked the entries (matching parameter node first,
      // then exact port matches); re-sorting would throw that away, so filtering preserves
      // the incoming order.
      var renderConnectionList = function (query) {
        var needle = String(query == null ? '' : query).trim().toLowerCase()
        var matches = offered.filter(function (type) {
          if (!needle) return true
          var nodeType = PandaUI.nodeTypes[type] || {}
          return GraphCanvas.originalCommandNames?.[type]?.includes(needle) || type.toLowerCase().indexOf(needle) >= 0 ||
            String(nodeType.title || '').toLowerCase().indexOf(needle) >= 0 ||
            String(nodeType.desc || '').toLowerCase().indexOf(needle) >= 0 ||
            this.nodeMenuPath(type).join(' / ').toLowerCase().indexOf(needle) >= 0
        }, this)
        list.innerHTML = ''
        if (!matches.length) {
          // "Nothing fits" is a real answer rather than a blank panel, so say which side the
          // wire needs instead of showing an empty menu.
          if (!offered.length) {
            this.addMenuNote(list, 'No node accepts ' + connectionLabel + ' on its ' +
              (connection.direction === 'input' ? 'output' : 'input') + '.')
          } else {
            this.addMenuNote(list, 'No matching node. ' + offered.length + ' accept ' + connectionLabel + '.')
          }
          return matches
        }
        matches.forEach(function (type) {
          var path = this.nodeMenuPath(type).join(' / ')
          var label = this.nodeMenuLabel(type) + (path ? '  \u00b7  ' + path : '')
          var nodeItem = this.addMenuItem(list, label, function () {
            this.addNodeAt(type, graphPoint, connection)
          }.bind(this))
          nodeItem.title = (PandaUI.nodeTypes[type].desc || '') + '\n' + type
          this.styleNodeMenuItem(nodeItem, this.nodeMenuPath(type)[0])
        }, this)
        return matches
      }.bind(this)

      renderConnectionList('')
      if (search) {
        search.addEventListener('input', function () { renderConnectionList(search.value) })
        // Enter takes the top match and Escape dismisses: a search box implies both, and without
        // them the pointer would have to leave the field to act on the result.
        search.addEventListener('keydown', function (event) {
          if (event.key === 'Enter') {
            event.preventDefault()
            var matches = renderConnectionList(search.value)
            if (matches.length) {
              this.closeMenu()
              this.addNodeAt(matches[0], graphPoint, connection)
            }
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            this.closeMenu()
          }
        }.bind(this))
        setTimeout(function () { search.focus() }, 0)
      }
      return
    }

    if (categoryPath.length) {
      this.addMenuItem(list, '\u2190 Back', function () {
        this.showAddNodeMenu(x, y, graphPoint, categoryPath.slice(0, -1), connection)
      }.bind(this))
    } else {
      if (Object.keys(this.selected_nodes).length > 1) this.addMenuItem(list, 'Group Selected Nodes', function () { this.groupSelection() }.bind(this))
      this.addMenuItem(list, '\uff0b Group', function () { this.addGroupAt(graphPoint) }.bind(this))
      if (GraphCanvas.clipboard && GraphCanvas.clipboard.nodes && GraphCanvas.clipboard.nodes.length) this.addMenuItem(list, 'Paste', function () { this.pasteSelection(graphPoint) }.bind(this))
    }

    var candidateTypes = this.availableNodeTypes()
    var categories = new Set()
    var directTypes = []
    candidateTypes.forEach(function (type) {
      var parts = this.nodeMenuPath(type)
      var matches = categoryPath.every(function (part, index) { return parts[index] === part })
      if (!matches) return
      if (parts.length > categoryPath.length) categories.add(parts[categoryPath.length])
      else directTypes.push(type)
    }, this)

    if (!categories.size && !directTypes.length) {
      this.addMenuNote(list, 'No nodes are registered here.')
    }

    Array.from(categories).sort(function (left, right) {
      if (!categoryPath.length) return nodeMenuRoots.indexOf(left) - nodeMenuRoots.indexOf(right)
      return left.localeCompare(right)
    }).forEach(function (category) {
      var categoryItem = this.addMenuItem(list, category + ' \u203a', function () {
        this.showAddNodeMenu(x, y, graphPoint, categoryPath.concat(category), connection)
      }.bind(this))
      this.styleNodeMenuItem(categoryItem, categoryPath.concat(category)[0])
    }, this)

    directTypes.sort(function (left, right) {
      return this.nodeMenuLabel(left).localeCompare(this.nodeMenuLabel(right)) || left.localeCompare(right)
    }.bind(this)).forEach(function (type) {
      var nodeItem = this.addMenuItem(list, this.nodeMenuLabel(type), function () {
        this.addNodeAt(type, graphPoint, connection)
      }.bind(this))
      nodeItem.title = (PandaUI.nodeTypes[type].desc || '') + '\n' + type
      this.styleNodeMenuItem(nodeItem, this.nodeMenuPath(type)[0])
    }, this)
  }
  GraphCanvas.prototype.showNodeChooser = function (x, y, graphPoint) {
    var menu = this.createMenu(x, y)
    menu.classList.add('pandaui-node-menu--search')
    var search = document.createElement('input'); search.type = 'search'; search.placeholder = 'Search nodes'; menu.appendChild(search)
    var list = document.createElement('div'); list.className = 'pandaui-node-menu__list'; menu.appendChild(list)
    var render = function () {
      list.innerHTML = ''
      var query = search.value.trim().toLowerCase()
      this.availableNodeTypes(true).filter(function (type) {
        var ctor = PandaUI.nodeTypes[type]
        return !query || GraphCanvas.originalCommandNames[type]?.includes(query) || type.toLowerCase().includes(query) || String(ctor.title || '').toLowerCase().includes(query) || this.nodeMenuPath(type).join(' / ').toLowerCase().includes(query)
      }, this).slice(0, 120).forEach(function (type) {
        var item = this.addMenuItem(list, this.nodeMenuLabel(type) + '  ·  ' + this.nodeMenuPath(type).join(' / '), function () { this.addNodeAt(type, graphPoint) }.bind(this))
        item.title = type
        this.styleNodeMenuItem(item, this.nodeMenuPath(type)[0])
      }, this)
    }.bind(this)
    search.addEventListener('input', render); render(); this.scheduleMenuFit(menu); setTimeout(function () { search.focus() }, 0)
  }

  function Editor (container) {
    this.container = typeof container === 'string' ? document.querySelector(container) : container
    this.graph = new GraphDocument()
    this.graphcanvas = new GraphCanvas(this.container, this.graph)
    this.graph.commitHistory('initial')
  }

  PandaUI.GraphCanvas = GraphCanvas
  PandaUI.Editor = Editor
  global.PandaUIGraphCanvas = GraphCanvas
})(typeof window !== 'undefined' ? window : globalThis)



