(function (global) {
  'use strict'
  var PandaUI = global.PandaUI
  if (!PandaUI) throw new Error('PandaUI runtime is not loaded.')
  var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
  if (!Cast) throw new Error('PandaUIKernel.ParamCast is not loaded.')

  var definitions = [
    ['number', 'Number'],
    ['integer', 'Integer'],
    ['boolean', 'Boolean'],
    ['string', 'Text'],
    ['point', 'Point'],
    ['vector', 'Vector'],
    ['plane', 'Plane'],
    ['line', 'Line'],
    ['circle', 'Circle'],
    ['rectangle', 'Rectangle'],
    ['curve', 'Curve'],
    ['surface', 'Surface'],
    ['interval2d', 'Domain²'],
    ['brep', 'Brep'],
    ['mesh', 'Mesh'],
    ['pnurbs', 'PNurbs'],
    ['annotation', 'Annotation'],
    ['textentity', 'Text Entity'],
    ['textdot', 'Dot'],
    ['lineardimension', 'Linear Dimension'],
    ['leader', 'Leader'],
    ['hatch', 'Hatch'],
    ['geometry', 'Geometry'],
    ['color', 'Colour'],
    ['transform', 'Transform'],
    ['generic', 'Parameter']
  ]

  function typeLabel (key) { return Cast.label(key) }

  function syncParameter (node) {
    var key = Cast.parse((node.properties && node.properties.type) || node.parameterType).key
    node.parameterType = key
    node.properties.type = key
    if (node.outputs[0]) {
      node.outputs[0].type = key
      // The port keeps the type name so wires and tooltips stay explicit; the
      // node title carries the optional nickname.
      node.outputs[0].name = typeLabel(key)
    }
    // The single input follows the node's declared type, so a retargeted
    // parameter keeps accepting the value it now produces.
    if (node.inputs[0]) {
      node.inputs[0].type = key
      node.inputs[0].name = typeLabel(key)
    }
    if (node.properties.value === undefined) node.properties.value = Cast.defaultValue(key)
    node.title = node.properties.name ? String(node.properties.name) : typeLabel(key)
    if (typeof node.ensurePortLabelWidth === 'function') node.ensurePortLabelWidth()
    return key
  }

  function createParameterNode (key, title) {
    // A parameter node has exactly ONE input port: it either holds a stored value
    // or passes one wired value through, and it outputs that single value —
    // the same one-in/one-out shape as a Grasshopper parameter. A second input
    // could never be read, because the node has only one output slot, so surplus
    // ports found on load are dropped rather than left silently inert.
    function parameterKey (node) {
      return node.parameterType || (node.properties && node.properties.type) || key
    }
    function ensureInput (node) {
      while (node.inputs.length > 1) node.removeInput(node.inputs.length - 1)
      if (node.inputs.length) return false
      var type = parameterKey(node)
      node.addInput(typeLabel(type), type)
      return true
    }
    function ParameterNode () {
      this.properties = { type: key, value: Cast.defaultValue(key), name: '' }
      this.parameterType = key
      ensureInput(this)
      this.addOutput(typeLabel(key), key)
      this.size = [176, 56]
    }
    ParameterNode.title = title || typeLabel(key)
    ParameterNode.desc = 'Stores persistent ' + typeLabel(key) + ' data and outputs it without a computation. Its single input passes a wired value through instead. Right-click to set values.'
    ParameterNode.pandauiDefinition = { isParam: true, parameterType: key, category: 'Parameters', exposure: 'visible' }
    ParameterNode.parameterType = key
    ParameterNode.ensureInput = ensureInput
    ParameterNode.prototype.getTitle = function () {
      return this.properties.name ? String(this.properties.name) : typeLabel(this.parameterType || this.properties.type)
    }
    // Older documents saved parameter nodes without an input, or with extra
    // inputs from an earlier build; restore the one-input shape.
    ParameterNode.prototype.onConfigure = function () { ensureInput(this); syncParameter(this); this.computeSize() }
    ParameterNode.prototype.applyParameterType = function (type) {
      this.properties.type = Cast.parse(type).key
      syncParameter(this)
      if (this.properties.value === undefined || this.properties.value === null) this.properties.value = Cast.defaultValue(this.properties.type)
      if (this.graph) {
        this.graph.invalidateNode(this, { source: true, propagate: true, reason: 'parameter-type' })
        this.graph.commitHistory('parameter-type', this)
      }
      this.setDirtyCanvas(true, true)
      return this
    }
    ParameterNode.prototype.setName = function (name) {
      this.properties.name = name == null ? '' : String(name)
      this.title = this.properties.name || typeLabel(this.parameterType || this.properties.type)
      if (this.graph) this.graph.commitHistory('parameter-name', this)
      this.setDirtyCanvas(true, true)
      return this
    }
    ParameterNode.prototype.setValue = function (value) {
      this.properties.value = value
      if (this.graph) this.graph.invalidateNode(this, { source: true, propagate: true, reason: 'parameter-value' })
      this.setDirtyCanvas(true, true)
      return this
    }
    ParameterNode.prototype.clearValue = function () { return this.setValue(null) }
    // A wired input passes straight through; otherwise the stored value is used.
    ParameterNode.prototype.onExecute = function () {
      var input = this.inputs[0]
      var value = input && (this.isInputConnected(0) || input.persistentData !== undefined)
        ? this.getInputData(0) : this.properties.value
      if (['annotation', 'textentity', 'textdot', 'lineardimension', 'leader', 'hatch'].includes(parameterKey(this)) && value != null && global.PandaUIBuildNativeNodeOutput) {
        value = global.PandaUIBuildNativeNodeOutput(this, 0, value)
        var spec = value.raw && value.raw.modelAnnotation
        if (spec) value.display.color = value.display.edgesColor = spec.color
      } else if (['point', 'vector', 'plane', 'line', 'circle', 'rectangle', 'curve', 'surface', 'brep', 'mesh', 'pnurbs', 'geometry'].indexOf(parameterKey(this)) !== -1 && value != null && !value._isDualData && global.PandaUIBuildNativeNodeOutput) {
        value = global.PandaUIBuildNativeNodeOutput(this, 0, value)
      }
      this.setOutputData(0, value)
    }
    ParameterNode.prototype.getValueText = function () {
      var value = this.inputs.length && this.isInputConnected(0) ? this.getInputData(0) : this.properties.value
      return Cast.format(value, this.parameterType || this.properties.type)
    }
    ParameterNode.prototype.onDrawForeground = function (context) {
      if (!context || (this.flags && this.flags.collapsed)) return
      var connected = this.inputs.length > 0 && this.isInputConnected(0)
      var value = connected ? this.getInputData(0) : this.properties.value
      var text = Cast.format(value, this.parameterType || this.properties.type, { detail: false })
      if (text === 'No data' || text === 'Null' || text === '') text = '—'
      context.save()
      context.font = '11px Arial, sans-serif'
      context.textAlign = 'left'
      context.textBaseline = 'middle'
      if (connected) context.fillStyle = '#7fc4ef'
      context.fillText(text, 10, 16, Math.max(1, this.size[0] - 20))
      context.restore()
    }
    ParameterNode.prototype.getTooltipInfo = function () {
      return {
        title: this.getTitle(),
        description: ParameterNode.desc,
        rows: [
          { label: 'Type', value: typeLabel(this.parameterType || this.properties.type) },
          { label: 'Stored', value: Cast.format(this.properties.value, this.parameterType || this.properties.type) }
        ]
      }
    }
    return ParameterNode
  }

  function CastNode () {
    this.properties = { fromType: 'number', toType: 'string', value: null }
    this.addInput('Input', 'number')
    this.addOutput('Output', 'string')
    this.size = [176, 62]
  }
  CastNode.title = 'Cast'
  CastNode.desc = 'Converts data between parameter types, e.g. Number to Text. Conversion happens even without this node; use it to make the conversion explicit.'
  CastNode.pandauiDefinition = { category: 'Parameters', exposure: 'visible', isConversion: true }
  CastNode.prototype.onConfigure = function () {
    var from = Cast.parse(this.properties.fromType)
    var to = Cast.parse(this.properties.toType)
    this.properties.fromType = from.key
    this.properties.toType = to.key
    if (this.inputs[0]) this.inputs[0].type = from.key
    if (this.outputs[0]) this.outputs[0].type = to.key
    this.computeSize()
  }
  CastNode.prototype.applyConversion = function (fromType, toType) {
    this.properties.fromType = Cast.parse(fromType).key
    this.properties.toType = Cast.parse(toType).key
    if (this.inputs[0]) this.inputs[0].type = this.properties.fromType
    if (this.outputs[0]) this.outputs[0].type = this.properties.toType
    if (this.graph) {
      this.graph.invalidateNode(this, { source: true, propagate: true, reason: 'cast-conversion' })
      this.graph.commitHistory('cast-conversion', this)
    }
    this.setDirtyCanvas(true, true)
    return this
  }
  CastNode.prototype.onExecute = function () {
    var value = this.getInputData(0)
    this.setOutputData(0, Cast.cast(value, this.properties.fromType, this.properties.toType))
  }
  CastNode.prototype.getConversionLabel = function () {
    return Cast.describe(this.properties.fromType, this.properties.toType)
  }
  CastNode.prototype.onDrawForeground = function (context) {
    if (!context || (this.flags && this.flags.collapsed)) return
    context.save()
    context.font = '11px Arial, sans-serif'
    context.textAlign = 'left'
    context.textBaseline = 'middle'
    context.fillText(this.getConversionLabel() || 'No conversion', 10, 52, Math.max(1, this.size[0] - 20))
    context.restore()
  }
  CastNode.prototype.getTooltipInfo = function () {
    return { description: CastNode.desc, rows: [{ label: 'Conversion', value: this.getConversionLabel() || 'No conversion' }] }
  }

  definitions.forEach(function (entry) {
    PandaUI.registerNode('param/' + entry[0], createParameterNode(entry[0], entry[1]), {
      isParam: true,
      parameterType: entry[0],
      category: 'Parameters',
      exposure: 'visible'
    })
  })
  PandaUI.registerNode('param/cast', CastNode, { category: 'Parameters', exposure: 'visible' })

  PandaUI.ParameterNodes = {
    definitions: definitions,
    keys: definitions.map(function (entry) { return entry[0] }),
    label: typeLabel,
    sync: syncParameter
  }
  global.PandaUIParameterNodes = PandaUI.ParameterNodes
})(typeof window !== 'undefined' ? window : globalThis)
