(function (root, factory) {
  var api = factory(root)
  if (typeof module === 'object' && module.exports) module.exports = api
  root.PandaUIKernel = root.PandaUIKernel || {}
  root.PandaUIKernel.Param = api.Param
})(typeof window !== 'undefined' ? window : globalThis, function (global) {
  function createPort (node, direction, index, name, type, options) {
    var port = Object.assign({
      owner: node,
      direction: direction,
      index: index,
      name: name || (direction === 'input' ? 'in' : 'out'),
      type: type == null ? 0 : type,
      rawValue: undefined,
      previewAttributes: { visible: direction === 'output', meshVisible: true, wireVisible: true }
    }, direction === 'input' ? { link: null, links: [], data: undefined } : { links: [], _data: undefined }, options || {})
    // A component can ask for Grasshopper-style "default data": the input starts
    // with a usable value for its declared type, so a freshly placed node
    // computes immediately. This is opt-in (`defaultData: true`) because backend
    // nodes own their defaults server-side and must keep "nothing connected".
    if (direction === 'input' && options != null && options.defaultData === true) {
      var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
      var fallback = Cast && typeof Cast.defaultPortData === 'function' ? Cast.defaultPortData(port.type) : undefined
      if (fallback !== undefined) {
        port.persistentData = fallback
        // Remember that this came from the type, not from the user, so the
        // tooltip reports it as a default rather than stored user data.
        port.autoDefault = true
      }
    }
    if (options != null && Object.prototype.hasOwnProperty.call(options, 'persistentData')) {
      port.persistentData = options.persistentData
      port.autoDefault = false
    }
    port.previewAttributes = Object.assign({ visible: direction === 'output', meshVisible: true, wireVisible: true }, port.previewAttributes)
    port.getPreviewAttributes = function () {
      var settings = this.owner.getNodeAttributes().previewSettings()
      return {
        visible: settings.visible !== false && this.previewAttributes.visible !== false,
        meshVisible: settings.meshVisible !== false && this.previewAttributes.meshVisible !== false,
        wireVisible: settings.wireVisible !== false && this.previewAttributes.wireVisible !== false
      }
    }
    port.setPreviewAttributes = function (attributes) { Object.assign(this.previewAttributes, attributes || {}); return this }
    port.dispatchPreview = function (action, role) {
      var attributes = this.getPreviewAttributes()
      return typeof global.PandaUIParamPreviewDispatcher === 'function'
        ? global.PandaUIParamPreviewDispatcher(this, { action: action, role: role, visible: attributes.visible && (role === 'mesh' ? attributes.meshVisible : role === 'wire' ? attributes.wireVisible : true), attributes: attributes })
        : null
    }
    port.drawPreviewMesh = function () { var settings = this.getPreviewAttributes(); return !settings.visible || !settings.meshVisible ? null : this.dispatchPreview('draw', 'mesh') }
    port.drawPreviewWire = function () { var settings = this.getPreviewAttributes(); return !settings.visible || !settings.wireVisible ? null : this.dispatchPreview('draw', 'wire') }
    port.setPreviewVisibility = function (visible) { this.previewAttributes.visible = visible !== false; return this.dispatchPreview('visibility', null) }
    port.setPreviewMeshVisible = function (visible) { this.previewAttributes.meshVisible = visible !== false; return this.dispatchPreview('visibility', 'mesh') }
    port.setPreviewWireVisible = function (visible) { this.previewAttributes.wireVisible = visible !== false; return this.dispatchPreview('visibility', 'wire') }
    port.clearPreview = function (role) { return this.dispatchPreview('clear', role || null) }
    port.zoomPreview = function () { return this.dispatchPreview('zoom', null) }
    port.addToScene = function () { return this.dispatchPreview('bake', null) }
    port.bakePreview = port.addToScene
    port.refreshPreviewVisibility = function () {
      this.dispatchPreview('visibility', null)
      this.drawPreviewMesh()
      this.drawPreviewWire()
      return this
    }
    return port
  }

  // Persistent data mirrors the Grasshopper parameter model: an input keeps a
  // value of its own that is used while it is disconnected, and a right-click
  // menu can replace or clear it without touching the owning node's properties.
  Param.prototype.hasPersistentData = function () { return this.persistentData !== undefined }
  Param.prototype.getPersistentData = function () { return this.persistentData }
  Param.prototype.isDefaultData = function () { return this.autoDefault === true && this.persistentData !== undefined }
  Param.prototype.setPersistentData = function (value) {
    this.persistentData = value === undefined ? undefined : value
    this.autoDefault = false
    return this
  }
  Param.prototype.clearPersistentData = function () {
    this.persistentData = undefined
    this.autoDefault = false
    return this
  }
  // Apply the type's default data. Used for new ports and for restore, so a
  // graph without a stored value still behaves like a freshly placed node.
  Param.prototype.setDefaultData = function () {
    var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
    if (!Cast || typeof Cast.defaultPortData !== 'function' || this.direction !== 'input') return this
    var fallback = Cast.defaultPortData(this.type)
    if (fallback === undefined) return this
    this.persistentData = fallback
    this.autoDefault = true
    return this
  }
  Param.prototype.castValue = function (value, fromType) {
    var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
    return Cast ? Cast.coerce(value, fromType, this.type) : value
  }
  Param.prototype.accepts = function (type) {
    var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
    return Cast ? Cast.compatible(type, this.type) : true
  }
  Param.prototype.describeConversion = function (type) {
    var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
    return Cast ? Cast.describe(type, this.type) : ''
  }
  // Grasshopper-style data-tree access and tree modifiers. Both default to
  // "leave the value alone", so existing graphs keep their exact behaviour.
  Param.prototype.getDataAccess = function () { return this.dataAccess || '' }
  Param.prototype.setDataAccess = function (access) {
    var Tree = global.PandaUIKernel && global.PandaUIKernel.ParamTree
    this.dataAccess = Tree ? Tree.normalizeAccess(access) : ''
    return this
  }
  Param.prototype.getTreeOp = function () { return this.treeOp || '' }
  Param.prototype.setTreeOp = function (op) {
    var Tree = global.PandaUIKernel && global.PandaUIKernel.ParamTree
    this.treeOp = Tree ? Tree.normalizeOp(op) : ''
    return this
  }
  Param.prototype.describeDataOptions = function () {
    var Tree = global.PandaUIKernel && global.PandaUIKernel.ParamTree
    return Tree ? Tree.describe({ op: this.treeOp, access: this.dataAccess }) : ''
  }
  Param.prototype.applyDataOptions = function (value) {
    var Tree = global.PandaUIKernel && global.PandaUIKernel.ParamTree
    if (!Tree || (!this.treeOp && !this.dataAccess)) return value
    return Tree.process(value, { op: this.treeOp, access: this.dataAccess })
  }

  // Named defaultForType: port attributes already carry a `defaultValue` field
  // supplied by the node catalog, and method/field collisions silently break it.
  Param.prototype.defaultForType = function () {
    var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
    return Cast ? Cast.defaultValue(this.type) : undefined
  }

  function Param (options) {
    options = options || {}
    var port = createPort(options.owner, options.direction === 'output' ? 'output' : 'input', options.index || 0, options.name, options.type, options.attributes)
    Object.setPrototypeOf(port, Param.prototype)
    return port
  }
  return { Param: Param }
})
