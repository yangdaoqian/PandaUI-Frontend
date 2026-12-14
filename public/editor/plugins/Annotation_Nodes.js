(function (PandaUI, global) {
  'use strict'

  var definitions = {
    Distance: ['Start', 'End'],
    Text: ['Insertion point'],
    Dot: [],
    Leader: ['Arrow tip', 'Text point'],
    Hatch: ['Corner A', 'Corner B']
  }
  var outputTypes = { Distance: 'lineardimension', Text: 'textentity', Dot: 'textdot', Leader: 'leader', Hatch: 'hatch' }
  function pointData (value) {
    var p = value && value.__geo === 'panda.point' ? value.data : value
    return Array.isArray(p) && p.length === 3 && p.every(Number.isFinite) ? p : null
  }
  var DataTree = global.PandaUIKernel.DataTree
  function inputItems (value, type) {
    value = DataTree.unwrap(value)
    if (value && value.dataTreeSummary) value = value.dataTreeSummary
    if (value && value.dataTree) value = value.dataTree
    if (DataTree.isTreeData(value)) return DataTree.from(value).toLegacy()
    if (value == null) return { datas: [], path: [] }
    var singlePoint = (type === 'point' || type === 'plane') && pointData(value)
    var items = Array.isArray(value) && !singlePoint ? value : [value]
    return { datas: items, path: items.map(() => '{0}') }
  }

  function annotationSpec (kind, pointNames, inputs, mergedPlane) {
    var points, plane
    if (mergedPlane) {
      var value = inputs.Plane
      if (pointData(value)) value = global.PandaUIKernel.ParamCast.cast({ __geo: 'panda.point', data: pointData(value) }, 'point', 'plane')
      var axes = value && value.data
      if (!axes || axes.length < 9) throw new Error('Supply a plane with an origin and two axes.')
      points = [Array.from(axes.slice(0, 3))]
      plane = { xAxis: Array.from(axes.slice(3, 6)), yAxis: Array.from(axes.slice(6, 9)) }
    } else {
      points = pointNames.map(name => pointData(inputs[name]))
      if (points.some(point => !point)) throw new Error('Supply the annotation definition points.')
      plane = String(inputs.Plane || '').trim().toUpperCase()
    }
    if (!/^#[0-9a-f]{6}$/i.test(inputs.Color)) throw new Error('Supply an RGB annotation color.')
    return { kind: kind === 'Dot' ? 'TextDot' : kind, plane, points, text: kind === 'Hatch' ? '' : String(inputs.Text ?? ''),
      height: kind === 'Hatch' ? 2.5 : Number(inputs.Height), color: inputs.Color }
  }

  Object.keys(definitions).forEach(function (kind) {
    var pointNames = definitions[kind]
    var planeInput = kind === 'Text' || kind === 'Dot'
    function Annotation () {
      if (planeInput) this.addInput('Plane', 'plane', { defaultData: true })
      else pointNames.forEach(name => this.addInput(name, 'point'))
      if (kind !== 'Hatch') {
        this.addInput('Text', 'string', { persistentData: kind === 'Distance' ? '<>' : '' })
        if (kind !== 'Dot') this.addInput('Height', 'number', { persistentData: 2.5 })
      }
      this.addInput('Color', 'color', { persistentData: '#ffb34d' })
      if (kind === 'Dot') this.addInput('Height', 'integer', { persistentData: 14 })
      if (!planeInput) this.addInput('Plane', 'string', { persistentData: 'XY' })
      this.addOutput(global.PandaUIKernel.ParamCast.label(outputTypes[kind]), outputTypes[kind])
      if (kind === 'Distance') this.addOutput('Length', 'number')
      this.size = [220, 180]
    }
    Annotation.title = kind
    Annotation.desc = kind === 'Dot' ? 'Create a screen-facing text dot at the plane origin. Height is in pixels.' : kind === 'Text' ? 'Place editable text at a plane origin, along its X and Y axes. A point uses world XY.' : 'Create a model-space ' + kind.toLowerCase() + ' annotation. Plane accepts XY, XZ or YZ.'
    Annotation.prototype.onConfigure = function () {
      this.outputs[0].type = outputTypes[kind]
      this.outputs[0].name = global.PandaUIKernel.ParamCast.label(outputTypes[kind])
    }
    Annotation.prototype.onExecute = async function () {
      this.setOutputData(0, null)
      if (kind === 'Distance') this.setOutputData(1, null)
      // Restore the common old shape after its saved wires have been attached.
      // A separately driven construction plane still needs the legacy slot.
      if (kind === 'Text' && this.inputs.length === 5 && !this.isInputConnected(4) &&
          this.getInputData(4) === 'XY' && !this.inputs[4].treeOp && !this.inputs[4].dataAccess) {
        this.removeInput(4)
        this.inputs[0].name = 'Plane'
        this.inputs[0].type = 'plane'
        this.inputs[0].label = undefined
        this.ensurePortLabelWidth()
      }
      var ports = this.inputs
      var values = ports.map((port, i) => inputItems(this.getInputData(i), port.type))
      if (values.some(input => !input.datas.length)) return
      // Zip in data-tree order. A short input repeats its last item. Use the
      // longest input's paths so mixing a flat list and grafted positions stays linear.
      var guide = values.reduce((a, b) => b.datas.length > a.datas.length ? b : a)
      var packets = new DataTree(), lengths = new DataTree()
      var merged = planeInput && ports[0].type === 'plane'
      var lastYield = performance.now()
      var context = this.getActiveExecutionContext()
      for (var index = 0; index < guide.datas.length; index++) {
        var inputs = {}
        ports.forEach((port, i) => {
          var items = values[i].datas
          var item = items[Math.min(index, items.length - 1)]
          inputs[port.name] = item && item.kind === 'structRef' ? item.data : item
        })
        var spec
        try {
          spec = annotationSpec(kind, pointNames, inputs, merged)
          packets.add(guide.path[index], await global.parent.PandaUIBuildAnnotation(spec))
        } catch (error) {
          throw new Error(kind + ' item ' + (index + 1) + ' at ' + guide.path[index] + ': ' + error.message)
        }
        if (kind === 'Distance') {
          var points = spec.points
          lengths.add(guide.path[index], Math.hypot(...points[1].map((v, i) => v - points[0][i])))
        }
        if (performance.now() - lastYield > 16) {
          await new Promise(resolve => setTimeout(resolve, 0))
          if (context && !context.isCurrent()) return
          lastYield = performance.now()
        }
      }
      var output = global.PandaUIBuildNativeNodeOutput(this, 0, packets)
      output.display.color = output.display.edgesColor = output.raw.modelAnnotation.color
      this.setOutputData(0, output)
      if (kind === 'Distance') this.setOutputData(1, guide.datas.length === 1 ? lengths.first() : lengths.toLegacy())
    }
    PandaUI.registerNode('Annotations/' + kind, Annotation)
  })

  var attributes = [
    ['Kind', 'string'], ['Plane', 'plane'], ['Text', 'string'], ['Color', 'color'],
    ['Height', 'number'], ['Start', 'point'], ['End', 'point'], ['Scale', 'number'], ['Font', 'string']
  ]
  function DeconstructAnnotation () {
    this.addInput('Annotation', 'annotation')
    attributes.forEach(port => this.addOutput(port[0], port[1]))
    this.size = [225, 220]
  }
  DeconstructAnnotation.title = 'Deconstruct Annotation'
  DeconstructAnnotation.desc = 'Read the construction plane, definition points and display properties of a model annotation. Dot height is in pixels.'
  DeconstructAnnotation.prototype.onExecute = function () {
    attributes.forEach((_, index) => this.setOutputData(index, null))
    var items = inputItems(this.getInputData(0), 'annotation')
    if (!items.datas.length) return
    var trees = attributes.map(() => new DataTree())
    items.datas.forEach((item, index) => {
      var spec = item && item.modelAnnotation
      if (!spec || !spec.points?.length) throw new Error('Missing annotation definition at ' + items.path[index] + '.')
      var origin = spec.points[0], end = spec.points[1]
      var axes = spec.plane
      var x = axes?.xAxis || (axes === 'YZ' ? [0, 1, 0] : [1, 0, 0])
      var y = axes?.yAxis || (axes === 'YZ' || axes === 'XZ' ? [0, 0, 1] : [0, 1, 0])
      var hasText = spec.kind !== 'Hatch'
      var values = [spec.kind, { __geo: 'panda.plane', data: origin.concat(x, y) },
        hasText ? spec.text : null, spec.color, hasText ? spec.height : null,
        { __geo: 'panda.point', data: origin }, end ? { __geo: 'panda.point', data: end } : null,
        hasText && spec.kind !== 'TextDot' ? spec.scale ?? 1 : null, hasText ? spec.fontFamily || 'Arial' : null]
      values.forEach((value, port) => trees[port].add(items.path[index], value))
    })
    trees.forEach((tree, port) => this.setOutputData(port, tree.toLegacy()))
  }
  PandaUI.registerNode('Annotations/Deconstruct Annotation', DeconstructAnnotation)
})(window.PandaUI, window)
