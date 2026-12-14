(function (PandaUI, global) {
  'use strict'
  var nodes = new Set(), sequence = 0
  function send (node, command, options) {
    node._requestId = String(node.id) + ':' + (++sequence)
    node._status.value = 'Working…'
    node.setDirtyCanvas(true, true)
    global.parent.postMessage({ type: 'pandaui-mnurbs-command', nodeId: String(node.id), requestId: node._requestId,
      command: command, weight: node.properties.weight, copy: node.properties.result !== 'Replace', mode: node.properties.mode === 'Mesh' ? 'mesh' : 'smooth', scope: node.properties.scope === 'All PNurbs' ? 'all' : 'selected', ...options }, global.location.origin)
  }
  function PNurbsDisplay () {
    this.properties = { mode: 'Smooth', scope: 'Selected' }
    this.addWidget('combo', 'Display', 'Smooth', 'mode', { values: ['Smooth', 'Mesh'] })
    this.addWidget('combo', 'Scope', 'Selected', 'scope', { values: ['Selected', 'All PNurbs'] })
    this.addWidget('button', 'Apply display', '', function () { send(this, 'display') }.bind(this))
    this.addWidget('button', 'Flip selected', '', () => send(this, 'flip'))
    this._status = this.addWidget('label', 'Status', 'Select a PNurbs, then apply')
    this.size = [300, 185]
  }
  PNurbsDisplay.prototype.onConfigure = function () {
    if (this.properties.scope === 'All SubD') this.properties.scope = 'All PNurbs'
    if (this.title === 'SubD Display') this.title = 'PNurbs Display'
    this.type = 'MNurbs/PNurbs Display'
  }
  PNurbsDisplay.title = 'PNurbs Display'
  PNurbsDisplay.desc = 'Smooth limit-surface display or original control mesh. Geometry remains PNurbs.'
  function ControlPoints () {
    this.properties = { weight: 1 }
    this.addWidget('button', 'Control points on', '', function () { send(this, 'points-on') }.bind(this))
    this.addWidget('button', 'Control points off', '', function () { send(this, 'points-off') }.bind(this))
    this.addWidget('button', 'Pick two vertices', '', () => send(this, 'insert-vertices-on'))
    this.addWidget('button', 'Connect vertices', '', () => send(this, 'insert-point-simple'))
    this.addWidget('button', 'Remove symmetry', '', () => send(this, 'remove-symmetry'))
    this.addWidget('button', 'Pick weight grips', '', () => send(this, 'weights-on'))
    this.addWidget('number', 'Weight', 1, 'weight', { precision: 4 })
    this.addWidget('button', 'Apply weight', '', () => send(this, 'set-weight'))
    this._status = this.addWidget('label', 'Status', 'Select a curve, surface or PNurbs')
    this.size = [300, 298]
  }
  ControlPoints.title = 'Control Points'
  ControlPoints.desc = 'Edit the selected geometry using control points and Gumball. Ctrl+Z to undo.'
  function addExtrusionWidgets (node, mode) {
    node.properties.extrusionSegments = 1
    node.properties.extrusionPlane = 'Surface'
    node.addWidget('number', 'Extrusion segments', 1, 'extrusionSegments', { min: 1, max: 1024, precision: 0, step: 1 })
    node.addWidget('combo', 'Pick points on', 'Surface', 'extrusionPlane', { values: ['Surface', 'XY', 'XZ', 'YZ'] })
    node.addWidget('button', 'Extrude by two points', '', () => send(node, 'extrude', {
      selection: mode, segments: node.properties.extrusionSegments, plane: node.properties.extrusionPlane
    }))
    node.properties.pathSegments = 4
    node.addWidget('number', 'Path segments', 4, 'pathSegments', { min: 1, max: 1024, precision: 0, step: 1 })
    node.addWidget('button', 'Extrude along curve', '', () => send(node, 'extrude-along-curve', {
      selection: mode, segments: node.properties.pathSegments
    }))
  }
  function addBridgeWidgets (node, mode) {
    node.properties.bridgeSegments = 1
    node.addWidget('button', 'Set first bridge group', '', () => send(node, 'bridge-first', { selection: mode }))
    node.addWidget('number', 'Bridge segments', 1, 'bridgeSegments', { min: 1, max: 1024, precision: 0, step: 1 })
    node.addWidget('button', 'Bridge to selection', '', () => send(node, 'bridge-apply', {
      selection: mode, segments: node.properties.bridgeSegments
    }))
  }
  function PNurbsEdgeEdit () {
    this.properties = { amount: 0, units: 'Fraction', roundness: 0, layout: 'Show saved edges' }
    this.addWidget('button', 'Extract control polygon', '', () => send(this, 'extract-control-polygon'))
    for (const [label, command] of [['Pick edges', 'edges-on'], ['Select loop', 'loop'], ['Select ring', 'ring'],
      ['Crease', 'crease'], ['Remove creases', 'uncrease'], ['Unweld edges', 'unweld'], ['Delete edges', 'delete-edges'], ['Fill hole', 'fill-hole']]) {
      this.addWidget('button', label, '', () => send(this, command))
    }
    this.addWidget('combo', 'Slide units', 'Fraction', 'units', { values: ['Fraction', 'Model units'] })
    this.properties.insertPosition = 0.5
    this.addWidget('number', 'Insert position', 0.5, 'insertPosition', { min: 0.000001, max: 0.999999, precision: 6 })
    this.addWidget('button', 'Insert point exact', '', () => send(this, 'insert-point-exact', { position: this.properties.insertPosition }))
    this.addWidget('button', 'Insert edge exact', '', () => send(this, 'insert-edge-exact', { position: this.properties.insertPosition, selection: 'edges' }))
    this.addWidget('button', 'Insert edge simple', '', () => send(this, 'insert-edge-simple', { selection: 'edges' }))
    this.addWidget('number', 'Slide amount', 0, 'amount', { precision: 4 })
    this.addWidget('number', 'Roundness', 0, 'roundness', { min: 0, max: 1, precision: 3 })
    this.addWidget('button', 'Slide edges', '', () => send(this, 'slide', {
      amount: this.properties.amount, percentage: this.properties.units === 'Fraction', roundness: this.properties.roundness
    }))
    const layouts = ['Show saved edges', 'Use picked edges', 'Clear layout', 'Default extension']
    this.addWidget('combo', 'Surface layout', layouts[0], 'layout', { values: layouts })
    this.addWidget('button', 'Apply layout', '', () => send(this, 'surface-layout', {
      action: layouts.indexOf(this.properties.layout || layouts[0])
    }))
    this.addWidget('button', 'Discover axial symmetry', '', () => send(this, 'discover-axial'))
    const graphEdges = ['Show saved edges', 'Use picked edges', 'Clear edges']
    this.properties.curvatureEdges = graphEdges[0]
    this.addWidget('combo', 'Curvature graph edges', graphEdges[0], 'curvatureEdges', { values: graphEdges })
    this.addWidget('button', 'Apply graph edges', '', () => send(this, 'curvature-graph-edges', {
      action: graphEdges.indexOf(this.properties.curvatureEdges)
    }))
    addExtrusionWidgets(this, 'edges')
    addBridgeWidgets(this, 'edges')
    this.properties.bevelDistance = 1
    this.properties.bevelSegments = 1
    this.addWidget('number', 'Bevel distance', 1, 'bevelDistance', { min: 0, precision: 4 })
    this.addWidget('number', 'Bevel segments', 1, 'bevelSegments', { min: 1, max: 1024, precision: 0, step: 1 })
    this.addWidget('button', 'Bevel edges', '', () => send(this, 'bevel', {
      distance: this.properties.bevelDistance, segments: this.properties.bevelSegments
    }))
    this.addWidget('button', 'Finish', '', () => send(this, 'points-off'))
    this._status = this.addWidget('label', 'Status', 'Select a PNurbs object')
    this.size = [300, 925]
  }
  PNurbsEdgeEdit.title = 'PNurbs Edge Edit'
  PNurbsEdgeEdit.desc = 'Pick control-net edges to edit creases. Shift-click toggles individual edges.'
  function PNurbsFaceEdit () {
    this.properties = {}
    this.addWidget('button', 'Pick faces', '', () => send(this, 'faces-on'))
    this.addWidget('button', 'Duplicate faces', '', () => send(this, 'duplicate-faces'))
    this.addWidget('button', 'Delete faces', '', () => send(this, 'delete-faces'))
    this.addWidget('button', 'Subdivide simple', '', () => send(this, 'subdivide-simple'))
    this.addWidget('button', 'Subdivide exact', '', () => send(this, 'subdivide-exact'))
    this.properties.insertPosition = 0.5
    this.addWidget('number', 'Insert position', 0.5, 'insertPosition', { min: 0.000001, max: 0.999999, precision: 6 })
    this.addWidget('button', 'Insert edge exact', '', () => send(this, 'insert-edge-exact', { position: this.properties.insertPosition, selection: 'faces' }))
    this.addWidget('button', 'Insert edge simple', '', () => send(this, 'insert-edge-simple', { selection: 'faces' }))
    addExtrusionWidgets(this, 'faces')
    addBridgeWidgets(this, 'faces')
    this.addWidget('button', 'Finish', '', () => send(this, 'points-off'))
    this._status = this.addWidget('label', 'Status', 'Select a PNurbs object')
    this.size = [300, 483]
  }
  PNurbsFaceEdit.title = 'PNurbs Face Edit'
  PNurbsFaceEdit.desc = 'Pick, duplicate or subdivide control faces. Shift-click toggles individual faces.'
  function PNurbsConvert () {
    this.properties = { result: 'Copy', divisions: 4, useTolerance: false, tolerance: 0 }
    this.addWidget('combo', 'Result', 'Copy', 'result', { values: ['Copy', 'Replace'] })
    this.addWidget('button', 'Convert selected', '', () => send(this, 'convert-nurbs'))
    this.addWidget('number', 'Mesh divisions per face', 4, 'divisions', { min: 1, max: 64, precision: 0, step: 1 })
    this.addWidget('toggle', 'Use mesh tolerance', false, 'useTolerance')
    this.addWidget('number', 'Tolerance (0 = document)', 0, 'tolerance', { min: 0, precision: 6 })
    this.addWidget('button', 'Create mesh copies', '', () => send(this, 'mesh-pnurbs', {
      divisions: this.properties.divisions, useTolerance: this.properties.useTolerance, tolerance: this.properties.tolerance
    }))
    this._status = this.addWidget('label', 'Status', 'Select PNurbs objects')
    this.size = [300, 235]
  }
  PNurbsConvert.title = 'Convert selected PNurbs'
  function PNurbsThicken () {
    const treatments = ['Smooth walls', 'Creased walls', 'Separate sheets']
    this.properties = { thickness: 1, boundary: treatments[1] }
    this.addWidget('number', 'Thickness', 1, 'thickness', { precision: 4 })
    this.addWidget('combo', 'Boundary', treatments[1], 'boundary', { values: treatments })
    this.addWidget('button', 'Thicken selected', '', () => send(this, 'thicken', {
      thickness: this.properties.thickness, treatment: treatments.indexOf(this.properties.boundary)
    }))
    this._status = this.addWidget('label', 'Status', 'Select one PNurbs object')
    this.size = [300, 155]
  }
  PNurbsThicken.title = 'Thicken selected PNurbs'
  function ExtrudeLines () {
    this.properties = { plane: 'XY' }
    this.addWidget('combo', 'Pick plane', 'XY', 'plane', { values: ['XY', 'XZ', 'YZ', 'Surface'] })
    this.addWidget('button', 'Extrude selected curves', '', () => send(this, 'extrude-lines', { plane: this.properties.plane }))
    this._status = this.addWidget('label', 'Status', 'Select profile curves')
    this.size = [300, 125]
  }
  ExtrudeLines.title = 'Extrude selected curves'
  function networkWidgets (command, button, prompt) {
    this.properties = { maxSides: 4 }
    this.addWidget('number', 'Maximum face sides', 4, 'maxSides', { min: 3, max: 64, precision: 0, step: 10 })
    this.addWidget('button', button, '', () => send(this, command, { maxSides: this.properties.maxSides }))
    this._status = this.addWidget('label', 'Status', prompt)
    this.size = [310, 125]
  }
  function FromLines () { networkWidgets.call(this, 'from-lines', 'Build from selected lines', 'Select straight curves or a line network') }
  FromLines.title = 'PNurbs from selected lines'
  function SkinCurves () { networkWidgets.call(this, 'skin-curves', 'Skin selected curves', 'Select endpoint-connected curves') }
  SkinCurves.title = 'Skin selected curves'
  function LoftCurves () {
    this.addWidget('button', 'Loft selected curves', '', () => send(this, 'loft-curves'))
    this._status = this.addWidget('label', 'Status', 'Select curves in loft order')
    this.size = [300, 95]
  }
  LoftCurves.title = 'Loft selected curves'
  function PipeCurves () {
    this.properties = { radius: 1 }
    this.addWidget('number', 'Radius', 1, 'radius', { precision: 4 })
    this.addWidget('button', 'Pipe selected curves', '', () => send(this, 'pipe-curves', { radius: this.properties.radius }))
    this._status = this.addWidget('label', 'Status', 'Select pipe centerlines')
    this.size = [300, 125]
  }
  PipeCurves.title = 'Pipe selected curves'
  function FlattenGrips () {
    this.addInput('Plane', 'plane')
    this.properties = { projection: 'Fit and project' }
    this.addWidget('combo', 'Mode', 'Fit and project', 'projection', { values: ['Fit and project', 'Project'] })
    this.addWidget('button', 'Pick grips', '', () => send(this, 'flatten-on'))
    this.addWidget('button', 'Apply', '', () => {
      let plane = null
      if (this.properties.projection === 'Project') {
        plane = [0,0,0,1,0,0,0,1,0]
        if (this.inputs[0].link != null || this.inputs[0].links?.length) {
          const value = global.PandaUIKernel.DataTree.from(this.getInputData(0)).first()
          plane = value?.data || value
          if (!Array.isArray(plane) || ![9,12].includes(plane.length) || !plane.every(Number.isFinite)) {
            this._status.value = 'Connect a valid projection plane.'
            this.setDirtyCanvas(true, true)
            return
          }
          plane = plane.slice(0,9)
        }
      }
      send(this, 'flatten', { plane })
    })
    this.addWidget('button', 'Finish', '', () => send(this, 'points-off'))
    this._status = this.addWidget('label', 'Status', 'Select PNurbs objects, then pick grips')
    this.size = [300, 210]
  }
  FlattenGrips.title = 'Flatten selected PNurbs grips'
  FlattenGrips.desc = 'Project selected grips together in world coordinates. Project uses the connected plane or World XY.'
  function PullGrips () {
    this.properties = { pullType:'Control points' }
    this.addWidget('combo','Mode','Control points','pullType',{ values:['Control points','Surface points'] })
    this.addWidget('button','Pick grips','',() => send(this,'pull-on'))
    this.addWidget('button','Pick targets','',() => send(this,'pull-targets'))
    this.addWidget('button','Apply','',() => send(this,'pull',{ surfacePoints:this.properties.pullType === 'Surface points' }))
    this.addWidget('button','Finish','',() => send(this,'points-off'))
    this._status = this.addWidget('label','Status','Pick grips, then apply or pick targets')
    this.size = [315,235]
  }
  PullGrips.title = 'Pull selected PNurbs grips'
  PullGrips.desc = 'Move vertices to the closest target. Apply without picking targets to search visible geometry.'
  function WeldVertices () {
    this.properties = { weldMode: 'Manual', weldTarget: 'Midpoint', tolerance: 0, keepCreases: false, removeLamina: true, keepSubdivisionCreases: false }
    this.addWidget('button', 'Pick vertices', '', () => send(this, 'weld-on'))
    this.addWidget('combo', 'Mode', 'Manual', 'weldMode', { values: ['Manual', 'Coincident'] })
    this.addWidget('combo', 'Pair target', 'Midpoint', 'weldTarget', { values: ['Midpoint', 'Last pick'] })
    this.addWidget('number', 'Tolerance (0 = document)', 0, 'tolerance', { min: 0, precision: 6 })
    this.addWidget('toggle', 'Keep creases', false, 'keepCreases')
    this.addWidget('toggle', 'Remove lamina faces', true, 'removeLamina')
    this.addWidget('toggle', 'Keep subdivision creases', false, 'keepSubdivisionCreases')
    this.addWidget('button', 'Weld', '', () => send(this, 'weld-vertices', {
      coincident: this.properties.weldMode === 'Coincident', lastTarget: this.properties.weldTarget === 'Last pick',
      tolerance: this.properties.tolerance, keepCreases: this.properties.keepCreases, removeLamina: this.properties.removeLamina !== false,
      keepSubdivisionCreases: this.properties.keepSubdivisionCreases === true
    }))
    this.addWidget('button', 'Finish', '', () => send(this, 'points-off'))
    this._status = this.addWidget('label', 'Status', 'Select PNurbs cages and pick vertices')
    this.size = [315, 325]
  }
  WeldVertices.title = 'Weld PNurbs vertices'
  function MergeEdges () {
    this.properties = { midpoint: true, creases: true }
    this.addWidget('button', 'Pick first chain', '', () => send(this, 'merge-on'))
    this.addWidget('button', 'Set first and pick second', '', () => send(this, 'merge-first'))
    this.addWidget('toggle', 'Move to midpoint', true, 'midpoint')
    this.addWidget('toggle', 'Insert creases', true, 'creases')
    this.addWidget('button', 'Merge', '', () => send(this, 'merge-apply', {
      midpoint: this.properties.midpoint, creases: this.properties.creases
    }))
    this.addWidget('button', 'Finish', '', () => send(this, 'points-off'))
    this._status = this.addWidget('label', 'Status', 'Select one or two PNurbs cages in order')
    this.size = [320, 235]
  }
  MergeEdges.title = 'Merge PNurbs edges'
  WeldVertices.desc = 'Pick a corner or consecutive boundary anchors on each patch to weld a control cage. Select both complete boundaries for a welded surface. Keep creases retains tangent grips.'
  function PNurbsObjectSets () {
    this.properties = { setName: '', center: false }
    this.addWidget('text', 'Set name', '', 'setName')
    this.addWidget('toggle', 'Center on load', false, 'center')
    for (const action of ['Save', 'Load', 'Add', 'Clear', 'List']) {
      this.addWidget('button', action, '', () => send(this, 'object-set', {
        action, name: this.properties.setName, center: this.properties.center
      }))
    }
    this._status = this.addWidget('label', 'Status', 'Select PNurbs objects')
    this.size = [300, 228]
  }
  PNurbsObjectSets.title = 'PNurbs Selection Sets'
  PNurbsObjectSets.desc = 'Save selected objects and picked cage edges, faces or control points in the local document.'
  ;[PNurbsObjectSets, PNurbsDisplay, ControlPoints, PNurbsEdgeEdit, PNurbsFaceEdit, PNurbsConvert, PNurbsThicken, ExtrudeLines, FromLines, SkinCurves, LoftCurves, PipeCurves, FlattenGrips, PullGrips, WeldVertices, MergeEdges].forEach(function (type) {
    type.prototype.onAdded = function () { nodes.add(this) }
    type.prototype.onRemoved = function () { nodes.delete(this); this._requestId = null }
  })
  PandaUI.registerNode('MNurbs/PNurbs Display', PNurbsDisplay)
  PandaUI.registerNode('MNurbs/PNurbs Selection Sets', PNurbsObjectSets)
  Object.defineProperty(PandaUI.nodeTypes, 'MNurbs/PNurbs Object Selection Sets', { value: PNurbsObjectSets, configurable: true })
  Object.defineProperty(PandaUI.nodeTypes, 'MNurbs/SubD Display', { value: PNurbsDisplay, configurable: true })
  PandaUI.registerNode('MNurbs/Control Points', ControlPoints)
  PandaUI.registerNode('MNurbs/Weld PNurbs vertices', WeldVertices)
  PandaUI.registerNode('MNurbs/Merge PNurbs edges', MergeEdges)
  PandaUI.registerNode('MNurbs/PNurbs Edge Edit', PNurbsEdgeEdit)
  PandaUI.registerNode('MNurbs/PNurbs Face Edit', PNurbsFaceEdit)
  PandaUI.registerNode('MNurbs/Convert selected PNurbs', PNurbsConvert)
  PandaUI.registerNode('MNurbs/Thicken selected PNurbs', PNurbsThicken)
  PandaUI.registerNode('MNurbs/Extrude selected curves', ExtrudeLines)
  PandaUI.registerNode('MNurbs/PNurbs from selected lines', FromLines)
  PandaUI.registerNode('MNurbs/Skin selected curves', SkinCurves)
  PandaUI.registerNode('MNurbs/Loft selected curves', LoftCurves)
  PandaUI.registerNode('MNurbs/Pipe selected curves', PipeCurves)
  PandaUI.registerNode('MNurbs/Flatten selected PNurbs grips', FlattenGrips)
  PandaUI.registerNode('MNurbs/Pull selected PNurbs grips', PullGrips)
  global.addEventListener('message', function (event) {
    if (event.source !== global.parent || event.origin !== global.location.origin || event.data?.type !== 'pandaui-mnurbs-status') return
    nodes.forEach(function (node) {
      if (String(node.id) !== event.data.nodeId || node._requestId !== event.data.requestId) return
      node._status.value = event.data.error || event.data.status
      node.setDirtyCanvas(true, true)
    })
  })
})(PandaUI, window)

