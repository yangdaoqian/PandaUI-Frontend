(function (root, factory) {
  var api = factory(root)
  if (typeof module === 'object' && module.exports) module.exports = api
  root.PandaUIKernel = root.PandaUIKernel || {}
  root.PandaUIKernel.ParamCast = api
})(typeof window !== 'undefined' ? window : globalThis, function (global) {
  'use strict'

  // Type keys are presentation neutral: GH/CLR spellings are folded onto the
  // short keys used by port colors and the node catalog.
  var aliases = Object.assign(Object.create(null), {
    float: 'number',
    double: 'number',
    decimal: 'number',
    numeric: 'number',
    single: 'number',
    int: 'integer',
    int16: 'integer',
    int32: 'integer',
    int64: 'integer',
    long: 'integer',
    short: 'integer',
    bool: 'boolean',
    text: 'string',
    str: 'string',
    char: 'string',
    vec2: 'vector',
    vec3: 'vector',
    vec4: 'vector',
    vector3d: 'vector',
    vec: 'vector',
    point3d: 'point',
    pt: 'point',
    nurbscurve: 'curve',
    polycurve: 'curve',
    polyline: 'curve',
    curvebase: 'curve',
    arc: 'curve',
    arccurve: 'curve',
    linecurve: 'line',
    nurbssurface: 'surface',
    surfacebase: 'surface',
    polysurface: 'brep',
    brepbase: 'brep',
    meshbase: 'mesh',
    subd: 'pnurbs',
    pnurbs: 'pnurbs',
    geometrybase: 'geometry',
    matrix: 'transform',
    matrix4: 'transform',
    mat3: 'transform',
    mat4: 'transform',
    xform: 'transform',
    three_transform: 'transform',
    colour: 'color',
    rgb: 'color',
    rgba: 'color',
    object: 'generic',
    any: 'generic',
    dynamic: 'generic',
    list: 'array',
    // Node-library spellings that are not Grasshopper primitive names.
    ihinterval: 'interval',
    gh_interval: 'interval',
    interval2d: 'interval2d',
    domain2: 'interval2d',
    domain2d: 'interval2d',
    quaternion: 'quat',
    displaybuffermarker: 'generic',
    sceneobject: 'scene_object',
    clipping_plane: 'clippingplane',
    action: 'event',
    trigger: 'event',
    // Shape spellings a plugin or a saved document may use.
    rect: 'rectangle',
    rect3d: 'rectangle',
    rectangle3d: 'rectangle',
    pline: 'curve',
    polyline: 'curve',
    point3d: 'point',
    'point3d>point': 'point'
  })

  var geometryKeys = Object.assign(Object.create(null), {
    point: true, line: true, circle: true, rectangle: true, curve: true, surface: true, brep: true, mesh: true, pnurbs: true, geometry: true
  })

  // Grasshopper-like geometry family conversions. They are pass-through casts:
  // the payload keeps its identity and only its declared parameter type changes.
  var geometryAllowed = Object.assign(Object.create(null), {
    'line>curve': true,
    'circle>curve': true,
    'rectangle>curve': true,
    'curve>geometry': true,
    'line>geometry': true,
    'circle>geometry': true,
    'rectangle>geometry': true,
    'surface>brep': true,
    'brep>surface': true,
    'brep>geometry': true,
    'surface>geometry': true,
    'mesh>geometry': true,
    'pnurbs>geometry': true,
    'point>geometry': true,
    'plane>geometry': true,
    'vector>geometry': true,
    'geometry>geometry': true
  })
  var annotationTypes = { annotation: 'Annotation', textentity: 'Text Entity', textdot: 'Dot', lineardimension: 'Linear Dimension', leader: 'Leader', hatch: 'Hatch' }
  Object.keys(annotationTypes).forEach(function (key) {
    geometryKeys[key] = true
    geometryAllowed[key + '>geometry'] = true
    geometryAllowed[key + '>annotation'] = true
  })

  // Quick casts build a new value of the target kind from the source value, the
  // way Grasshopper lets a Point drive a Plane or the reverse. They are the
  // "connect anything reasonable" conveniences, not exact conversions.
  var quickCasts = Object.assign(Object.create(null), {
    'surface>interval2d': surfaceDomain,
    'brep>interval2d': surfaceDomain,
    'point>plane': function (value) {
      var p = pointCoordinates(value)
      return p == null ? undefined : planePacket(p[0], p[1], p[2])
    },
    'plane>point': function (value) {
      var d = geometryData(value)
      if (d == null || d.length < 3) return undefined
      return { __geo: 'panda.point', data: [Number(d[0]), Number(d[1]), Number(d[2])] }
    },
    'vector>plane': function (value) {
      var v = pointCoordinates(value)
      if (v == null) return undefined
      return planePacket(0, 0, 0, v[0], v[1], v[2])
    },
    'plane>vector': function (value) {
      var d = geometryData(value)
      if (d == null || d.length < 9) return undefined
      // Plane normal = x-axis cross y-axis.
      var x = [Number(d[3]), Number(d[4]), Number(d[5])]
      var y = [Number(d[6]), Number(d[7]), Number(d[8])]
      return {
        __geo: 'panda.vector',
        data: [
          x[1] * y[2] - x[2] * y[1],
          x[2] * y[0] - x[0] * y[2],
          x[0] * y[1] - x[1] * y[0]
        ]
      }
    },
    'line>point': function (value) {
      var d = geometryData(value)
      if (d == null || d.length < 6) return undefined
      return {
        __geo: 'panda.point',
        data: [
          (Number(d[0]) + Number(d[3])) / 2,
          (Number(d[1]) + Number(d[4])) / 2,
          (Number(d[2]) + Number(d[5])) / 2
        ]
      }
    }
  })

  var surfaceDomains = new WeakMap()
  function surfaceDomain (value) {
    var archive = value && (value.trimmedFace || value.data)
    if (!archive || typeof archive.data !== 'string') return undefined
    var domain = surfaceDomains.get(archive)
    if (!domain) {
      var read = global.parent && global.parent.PandaUIReadSurfaceDomain
      if (!read) return undefined
      domain = read(archive)
      if (!domain) return undefined
      surfaceDomains.set(archive, domain)
    }
    return { __geo: 'panda.interval2d', data: domain.slice() }
  }

  function geometryData (value) {
    if (value == null || typeof value !== 'object') return null
    var data = value.data
    if (Array.isArray(data) || ArrayBuffer.isView(data)) return data
    return null
  }

  function planePacket (ox, oy, oz, xAxis, yAxis, zAxis) {
    var x = xAxis == null ? [1, 0, 0] : [xAxis[0], xAxis[1], xAxis[2]]
    var y = yAxis == null ? [0, 1, 0] : [yAxis[0], yAxis[1], yAxis[2]]
    if (zAxis != null) y = [zAxis[0], zAxis[1], zAxis[2]]
    return { __geo: 'panda.plane', data: [ox, oy, oz, x[0], x[1], x[2], y[0], y[1], y[2]] }
  }

  // Wire-format default data for a declared type. A component that declares a
  // Point, Plane, Integer or Number input starts with usable data, so placing it
  // on the canvas already computes instead of reporting missing data.
  // Numbers use 1, not 0: a radius, count or length of 0 collapses most
  // primitives to nothing, which reads as "no result". A Number *parameter node*
  // still stores 0 (see defaultValue).
  var nativeDefaults = Object.assign(Object.create(null), {
    number: function () { return 1 },
    integer: function () { return 1 },
    boolean: function () { return false },
    string: function () { return '' },
    color: function () { return '#ffffff' },
    point: function () { return { __geo: 'panda.point', data: [0, 0, 0] } },
    vector: function () { return { __geo: 'panda.vector', data: [1, 0, 0] } },
    plane: function () { return planePacket(0, 0, 0) },
    line: function () { return { __geo: 'panda.line', data: [0, 0, 0, 1, 0, 0] } },
    circle: function () { return { __geo: 'panda.circle', data: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1] } },
    transform: function () { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }
  })

  var labels = Object.assign(Object.create(null), {
    generic: 'Any',
    number: 'Number',
    integer: 'Integer',
    boolean: 'Boolean',
    string: 'Text',
    vector: 'Vector',
    point: 'Point',
    plane: 'Plane',
    line: 'Line',
    circle: 'Circle',
    curve: 'Curve',
    surface: 'Surface',
    brep: 'Brep',
    mesh: 'Mesh',
    pnurbs: 'PNurbs',
    geometry: 'Geometry',
    transform: 'Transform',
    color: 'Colour',
    event: 'Event',
    array: 'List',
    table: 'Table',
    interval: 'Interval',
    interval2d: 'Domain²',
    rectangle: 'Rectangle',
    box: 'Box',
    group: 'Group',
    quat: 'Quaternion',
    path: 'Path',
    material: 'Material',
    texture: 'Texture',
    field: 'Field',
    location: 'Location',
    time: 'Time',
    guid: 'Guid',
    clippingplane: 'Clipping Plane',
    scene_object: 'Scene Object'
  })

  Object.assign(labels, annotationTypes)
  var plurals = Object.assign(Object.create(null), {
    annotation: 'Annotations', textentity: 'Text Entities', textdot: 'Dots', lineardimension: 'Linear Dimensions', leader: 'Leaders', hatch: 'Hatches',
    generic: 'Any',
    number: 'Numbers',
    integer: 'Integers',
    boolean: 'Booleans',
    string: 'Texts',
    vector: 'Vectors',
    point: 'Points',
    plane: 'Planes',
    line: 'Lines',
    circle: 'Circles',
    curve: 'Curves',
    surface: 'Surfaces',
    brep: 'Breps',
    mesh: 'Meshes',
    pnurbs: 'PNurbs',
    geometry: 'Geometry',
    transform: 'Transforms',
    color: 'Colours',
    event: 'Events',
    array: 'Lists',
    table: 'Tables',
    interval: 'Intervals',
    interval2d: 'Intervals 2D',
    rectangle: 'Rectangles',
    box: 'Boxes',
    group: 'Groups',
    quat: 'Quaternions',
    path: 'Paths',
    material: 'Materials',
    texture: 'Textures',
    field: 'Fields',
    location: 'Locations',
    time: 'Times',
    guid: 'Guids',
    clippingplane: 'Clipping Planes',
    scene_object: 'Scene Objects'
  })

  function normalizeKey (value) {
    var text = String(value == null ? '' : value).toLowerCase().trim()
    if (!text) return 'generic'
    if (text === '*' || text === 'any') return 'generic'
    text = text.split('.').pop().replace(/²/g, '2')
    text = text.replace(/^(?:gh_|param_|ghparam_)/, '').replace(/[^a-z0-9_]/g, '')
    return aliases[text] || text
  }

  function isListText (text) {
    return /^\[[\s\S]*\]$/.test(text) || /\[\]$/.test(text)
  }

  // Types whose value only exists as scene geometry: they cannot be typed, and a
  // dialog holding a text field for them would accept (and store) nonsense.
  var pickOnlyKeys = Object.assign(Object.create(null), {
    line: true, circle: true, rectangle: true, curve: true,
    surface: true, brep: true, mesh: true, pnurbs: true, geometry: true
  })

  // Whether a type has a real text form, so a value dialog is meaningful for it.
  function canType (type) {
    var parsed = parse(type)
    if (parsed.list) return true
    return !pickOnlyKeys[parsed.key]
  }
  Object.assign(pickOnlyKeys, annotationTypes)

  function isPickOnly (type) { return !!pickOnlyKeys[parse(type).key] }

  var genericParse = { key: 'generic', accepted: ['generic'], list: false, raw: 'Any' }
  var parseCache = typeof Map === 'function' ? new Map() : null
  if (!parseCache) parseCache = { get: function () { return null }, set: function () {}, clear: function () {}, size: 0 }

  function parse (type) {
    if (type === -1) return { key: 'event', accepted: ['event'], list: false, raw: 'Event' }
    if (type == null || type === 0 || type === '' || type === '*') return genericParse
    var text = String(type).trim()
    if (!text || text === '*') return genericParse
    var cached = parseCache.get(text)
    if (cached) return cached
    var list = false
    var working = text
    while (isListText(working)) {
      list = true
      if (/^\[[\s\S]*\]$/.test(working)) working = working.slice(1, -1)
      else working = working.replace(/\[\]$/, '')
      working = working.trim()
    }
    var keys = []
    working.split(',').forEach(function (part) {
      var key = normalizeKey(part)
      if (key && keys.indexOf(key) === -1) keys.push(key)
    })
    if (!keys.length) keys.push('generic')
    var result = { key: keys[0], accepted: keys, list: list, raw: working }
    if (parseCache.size >= 512) parseCache.clear()
    parseCache.set(text, result)
    return result
  }

  function isGeneric (parsed) { return parsed.accepted.length === 1 && parsed.accepted[0] === 'generic' }

  function isTree (value) {
    var DataTree = global.PandaUIKernel && global.PandaUIKernel.DataTree
    if (DataTree && typeof DataTree.isTreeData === 'function' && DataTree.isTreeData(value)) return true
    return !!(value && typeof value === 'object' && Array.isArray(value.datas) && Array.isArray(value.path))
  }

  function isCoordinateArray (value) {
    if (!Array.isArray(value) && !(ArrayBuffer.isView(value) && !(value instanceof DataView))) return false
    if (value.length < 2 || value.length > 4) return false
    for (var index = 0; index < value.length; index++) if (!Number.isFinite(Number(value[index]))) return false
    return true
  }

  function coordinates (value) {
    if (isCoordinateArray(value)) {
      return [Number(value[0]), Number(value[1]), Number(value[2] == null ? 0 : value[2])]
    }
    if (value && typeof value === 'object' && !value.__geo && !value._isDualData && !value.kind &&
      ['x', 'y', 'z'].every(function (key) { return Number.isFinite(Number(value[key])) })) {
      return [Number(value.x), Number(value.y), Number(value.z)]
    }
    return null
  }

  // Quick casts accept either a raw coordinate array or a geometry packet that
  // carries its numbers in `data`.
  function pointCoordinates (value) {
    if (value && typeof value === 'object' && value.__geo !== undefined) {
      var payload = value.data
      if (!isCoordinateArray(payload)) return null
      return [Number(payload[0]), Number(payload[1]), Number(payload[2] == null ? 0 : payload[2])]
    }
    return coordinates(value)
  }

  function toNumber (value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
    if (typeof value === 'boolean') return value ? 1 : 0
    if (typeof value === 'string') {
      var text = value.trim()
      if (!text) return undefined
      var number = Number(text)
      return Number.isFinite(number) ? number : undefined
    }
    if (value instanceof Date) return value.getTime()
    return undefined
  }

  function toInteger (value) {
    var number = toNumber(value)
    return number == null ? undefined : Math.round(number)
  }

  function toBoolean (value) {
    if (typeof value === 'boolean') return value
    if (typeof value === 'number') return Number.isFinite(value) ? value !== 0 : undefined
    if (typeof value === 'string') {
      var text = value.trim().toLowerCase()
      if (!text) return false
      if (['true', '1', 'yes', 'on', 'y'].indexOf(text) !== -1) return true
      if (['false', '0', 'no', 'off', 'n'].indexOf(text) !== -1) return false
      var number = toNumber(text)
      return number == null ? undefined : number !== 0
    }
    return undefined
  }

  function toStringValue (value) {
    if (value == null) return undefined
    if (typeof value === 'string') return value
    if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)))
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    var position = coordinates(value)
    if (position) return position.join(',')
    if (value.__geo) return String(value.__geo).replace(/^(?:panda|rhino)\./, '')
    return undefined
  }

  var scalarCasts = Object.assign(Object.create(null), {
    'number>integer': toInteger,
    'number>boolean': toBoolean,
    'number>string': toStringValue,
    'integer>number': toNumber,
    'integer>boolean': toBoolean,
    'integer>string': toStringValue,
    'boolean>number': toNumber,
    'boolean>integer': toInteger,
    'boolean>string': toStringValue,
    'string>number': toNumber,
    'string>integer': toInteger,
    'string>boolean': toBoolean,
    'point>vector': function (value) { return coordinates(value) },
    'vector>point': function (value) { return coordinates(value) },
    'array>table': function (value) { return value },
    'table>array': function (value) { return value },
    'color>string': toStringValue,
    'color>number': function (value) {
      if (typeof value !== 'string') return undefined
      return /^#[0-9a-f]{6}$/i.test(value.trim()) ? parseInt(value.trim().slice(1), 16) : undefined
    }
  })

  // Types outside the parameter vocabulary belong to plugins. They keep their
  // historical pass-through behaviour instead of being declared incompatible.
  function isKnownKey (key) { return !!labels[key] }

  // A generic port declares no type; Grasshopper still resolves conversions from
  // the runtime value. Inferring the key keeps untyped nodes useful.
  function inferKey (value) {
    if (value == null) return 'generic'
    if (typeof value === 'number') return 'number'
    if (typeof value === 'boolean') return 'boolean'
    if (typeof value === 'string') return 'string'
    if (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView))) return coordinates(value) ? 'point' : 'array'
    if (value.modelAnnotation) {
      var kind = { Distance: 'lineardimension', Text: 'textentity', TextDot: 'textdot', Leader: 'leader', Hatch: 'hatch' }[value.modelAnnotation.kind]
      if (kind) return kind
    }
    if (value.__geo) return normalizeKey(value.__geo)
    if (value._isDualData) return normalizeKey(value.geometryType || (value.display && value.display.type) || 'geometry')
    if (value.kind === 'geometryRef') return normalizeKey(value.geometryType || 'geometry')
    return 'generic'
  }

  function canScalarCast (fromKey, toKey) {
    if (fromKey === toKey) return true
    if (fromKey === 'generic' || toKey === 'generic') return true
    if (!isKnownKey(fromKey) || !isKnownKey(toKey)) return true
    if (scalarCasts[fromKey + '>' + toKey]) return true
    if (geometryAllowed[fromKey + '>' + toKey]) return true
    // Quick casts: Point <-> Plane, Plane <-> Vector, Line -> Point.
    if (quickCasts[fromKey + '>' + toKey]) return true
    return false
  }

  function canCast (fromType, toType) {
    var from = parse(fromType)
    var to = parse(toType)
    if (isGeneric(from) || isGeneric(to)) return true
    return from.accepted.some(function (left) {
      return to.accepted.some(function (right) { return canScalarCast(left, right) })
    })
  }

  function compatible (fromType, toType) { return canCast(fromType, toType) }

  function chooseTarget (from, to) {
    // A comma separated port declares alternatives; prefer an exact match, then
    // the first alternative the source can be converted into.
    if (to.accepted.indexOf(from.key) !== -1) return from.key
    for (var index = 0; index < to.accepted.length; index++) {
      if (canScalarCast(from.key, to.accepted[index])) return to.accepted[index]
    }
    return null
  }

  function castScalar (value, fromKey, toKey) {
    if (value === undefined) return undefined
    if (value === null) return null
    if (fromKey === toKey) return value
    if (toKey === 'generic') return value
    if (fromKey === 'generic') return value
    // Unknown plugin types pass through unchanged.
    if (!isKnownKey(fromKey) || !isKnownKey(toKey)) return value
    if (geometryAllowed[fromKey + '>' + toKey]) return value
    if (value && typeof value === 'object' && (value.__geo || value._isDualData || value.kind === 'geometryRef')) {
      // Quick casts construct a real value of the target kind (Point -> Plane,
      // Plane -> Point/Vector, Line -> Point). Everything else geometric is
      // pass-through only; the backend owns exact geometry conversion.
      var quick = quickCasts[fromKey + '>' + toKey]
      if (quick) {
        if (value._isDualData && value.display && value.display.treeData) {
          var firstQuick = firstTreeValue(value.display.treeData)
          return quick(firstQuick === undefined ? value : firstQuick)
        }
        return quick(value)
      }
      return geometryAllowed[fromKey + '>' + toKey] ? value : undefined
    }
    var cast = scalarCasts[fromKey + '>' + toKey]
    return cast ? cast(value) : undefined
  }

  // Geometry packets keep their payload in `data`; a dual-data preview nests the
  // raw values in display.treeData. Both must be readable for quick casts.
  function firstTreeValue (tree) {
    if (tree == null) return undefined
    if (Array.isArray(tree.datas)) return tree.datas.length ? tree.datas[0] : undefined
    var keys = Object.keys(tree).filter(function (key) { return /^path\d+$/.test(key) }).sort(function (left, right) {
      return Number(left.slice(4)) - Number(right.slice(4))
    })
    for (var index = 0; index < keys.length; index++) {
      var tuple = tree[keys[index]]
      if (Array.isArray(tuple) && Array.isArray(tuple[1]) && tuple[1].length) return tuple[1][0]
    }
    return undefined
  }

  function castList (value, from, to) {
    if (value === undefined || value === null) return []
    var sourceKey = from.key
    var targetKey = to.key
    var items = Array.isArray(value) ? value : (value && value._branches instanceof Map ? [] : [value])
    var result = []
    items.forEach(function (item) {
      if (Array.isArray(item) && targetKey !== 'point' && targetKey !== 'vector') {
        item.forEach(function (child) {
          var casted = castScalar(child, sourceKey, targetKey)
          if (casted !== undefined) result.push(casted)
        })
        return
      }
      var casted = castScalar(item, sourceKey, targetKey)
      if (casted !== undefined) result.push(casted)
    })
    return result
  }

  // Trees are converted leaf by leaf, keeping branch paths and previews.
  function castTreeValues (value, from, to) {
    var DataTree = global.PandaUIKernel && global.PandaUIKernel.DataTree
    if (!DataTree) return value
    var legacy = DataTree.from(value).toLegacy()
    legacy.datas = legacy.datas.map(function (item) {
      var casted = castScalar(item, from.key, to.key)
      return casted
    })
    return legacy
  }

  function castValue (value, fromType, toType) {
    if (value === undefined) return undefined
    var from = parse(fromType)
    var to = parse(toType)
    if (isGeneric(to)) return value
    if (from.key === 'point' && to.key === 'plane' && value && value._isDualData && value.display) {
      var points = value.display.treeData
      if (points && Array.isArray(points.datas) && points.datas.length !== 1) {
        return castTreeValues(points, from, to)
      }
    }
    if (to.key === 'interval2d' && value && value._isDualData && value.display && value.display.treeData) {
      value = value.display.treeData
    }
    if (to.key === 'interval2d' && isTree(value)) {
      var tree = global.PandaUIKernel.DataTree.from(value).toLegacy()
      tree.datas = tree.datas.map(function (item) {
        return castScalar(item, isGeneric(from) ? inferKey(item) : from.key, to.key)
      })
      tree.previews = []
      return tree
    }
    if (isGeneric(from)) {
      var inferred = inferKey(value)
      // A 2..4 number array may be a point/list; the target decides which reading applies.
      if ((inferred === 'point' || inferred === 'vector' || inferred === 'array') && to.key !== 'point' && to.key !== 'vector' && !to.list && Array.isArray(value)) {
        var firstValue = value.find(function (item) { return item != null })
        inferred = firstValue === undefined ? 'generic' : inferKey(firstValue)
      }
      if (inferred === 'generic') return value
      from = { key: inferred, accepted: [inferred], list: false, raw: inferred }
    }
    var targetKey = chooseTarget(from, to)
    // Each tree leaf uses the same accepted alternative as a scalar on this port.
    if (isTree(value)) return castTreeValues(value, from, { key: targetKey || to.key })
    if (targetKey == null) return undefined
    var scalarTarget = { key: targetKey, accepted: [targetKey], list: to.list }
    if (to.list) return castList(value, from, scalarTarget)
    if (Array.isArray(value) && (targetKey !== 'point' && targetKey !== 'vector')) {
      return value.map(function (item) { return castScalar(item, from.key, targetKey) })
    }
    return castScalar(value, from.key, targetKey)
  }

  function coerce (value, fromType, toType) {
    if (value === undefined) return undefined
    var from = parse(fromType)
    var to = parse(toType)
    if (isGeneric(from) && isGeneric(to)) return value
    if (isGeneric(to) && !to.list) return value
    if (from.list === to.list && from.accepted.length === 1 && to.accepted.length === 1 && from.key === to.key) return value
    return castValue(value, fromType, toType)
  }

  function cloneValue (value) {
    if (value === undefined) return undefined
    if (value === null || typeof value !== 'object') return value
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return Array.prototype.slice.call(value)
    if (typeof global.structuredClone === 'function') {
      try { return global.structuredClone(value) } catch (_) {}
    }
    try { return JSON.parse(JSON.stringify(value)) } catch (_) { return value }
  }

  function formatNumber (value) {
    if (!Number.isFinite(value)) return String(value)
    if (Number.isInteger(value)) return String(value)
    var text = value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
    return text === '-0' ? '0' : text
  }

  function formatScalar (value) {
    if (value === undefined) return 'No data'
    if (value === null) return 'Null'
    if (typeof value === 'number') return formatNumber(value)
    if (typeof value === 'boolean') return value ? 'True' : 'False'
    if (typeof value === 'string') return value.length > 120 ? value.slice(0, 117) + '…' : value
    if (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView))) {
      var position = coordinates(value)
      if (position && value.length <= 4) return '(' + position.map(formatNumber).join(', ') + ')'
      return 'List · ' + value.length + ' items'
    }
    if (value.__geo || value._isDualData) {
      var type = value.geometryType || value.__geo || (value.display && value.display.type) || 'Geometry'
      var key = String(type).replace(/^(?:panda|rhino)\./, '')
      // A rectangle packet carries its u/v extents, which say more than the word.
      if (key === 'rectangle' && Array.isArray(value.data) && value.data.length >= 13) {
        var uSpan = Math.abs(value.data[10] - value.data[9])
        var vSpan = Math.abs(value.data[12] - value.data[11])
        return 'Rectangle ' + formatNumber(uSpan) + ' × ' + formatNumber(vSpan)
      }
      return key
    }
    if (value || typeof value === 'object') {
      if (value.kind === 'paramRef') return 'Backend parameter'
      try { return JSON.stringify(value).slice(0, 120) } catch (_) { return 'Object' }
    }
    return String(value)
  }

  function format (value, type, options) {
    options = options || {}
    if (value === undefined) return 'No data'
    if (value === null) return 'Null'
    if (isTree(value)) {
      var datas = Array.isArray(value.datas) ? value.datas : []
      var paths = Array.isArray(value.path) ? value.path : []
      var branches = paths.filter(function (path, index) { return paths.indexOf(path) === index }).length
      if (options.detail) {
        var lines = []
        datas.slice(0, options.limit || 8).forEach(function (item, index) { lines.push(String(paths[index] || '{0}') + '  ' + formatScalar(item)) })
        if (datas.length > (options.limit || 8)) lines.push('… ' + (datas.length - (options.limit || 8)) + ' more')
        return lines.join('\n')
      }
      return datas.length + ' items · ' + branches + (branches === 1 ? ' branch' : ' branches')
    }
    if (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView))) {
      var parsed = parse(type)
      if (parsed.list) {
        return value.map(function (item) { return formatScalar(item) }).join(', ')
      }
      var position = coordinates(value)
      if (position && parsed.key !== 'generic' && (parsed.key === 'point' || parsed.key === 'vector')) {
        return '(' + position.map(formatNumber).join(', ') + ')'
      }
      return value.map(function (item) { return formatScalar(item) }).join(', ')
    }
    return formatScalar(value)
  }

  function label (type) {
    var parsed = parse(type)
    if (parsed.list) return 'List of ' + (labels[parsed.key] || parsed.key)
    if (parsed.accepted.length > 1) {
      return parsed.accepted.map(function (key) { return labels[key] || key }).join(' / ')
    }
    return labels[parsed.key] || parsed.key.charAt(0).toUpperCase() + parsed.key.slice(1)
  }

  function pluralLabel (type) {
    var parsed = parse(type)
    return plurals[parsed.key] || ((labels[parsed.key] || parsed.key) + 's')
  }

  function describe (fromType, toType) {
    var from = parse(fromType)
    var to = parse(toType)
    if (from.key === to.key && from.list === to.list && from.accepted.length === 1) return ''
    if (!canCast(fromType, toType)) return 'No conversion'
    if (isGeneric(from) || isGeneric(to)) return 'Any'
    return label(fromType) + ' → ' + label(toType)
  }

  function defaultValue (type) {
    var parsed = parse(type)
    if (parsed.list) return []
    switch (parsed.key) {
      case 'number': return 0
      case 'integer': return 0
      case 'boolean': return false
      case 'string': return ''
      case 'point':
      case 'vector': return [0, 0, 0]
      case 'plane': return 'XY'
      case 'color': return '#ffffff'
      case 'transform': return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
      case 'event': return undefined
      default: return null
    }
  }

  // Default data for a component port, in the wire format a NodeC solver reads.
  // Unlike defaultValue() this returns a real geometry packet, so a freshly
  // placed WASM node has usable Point/Plane/Integer data and computes at once.
  // Types without a meaningful default (Surface, Brep, Mesh, Curve, ...) return
  // undefined so the port keeps its "nothing connected" state instead of
  // pretending an empty value was supplied.
  function defaultPortData (type) {
    var parsed = parse(type)
    if (parsed.list) return []
    var build = nativeDefaults[parsed.key]
    return build ? build() : undefined
  }

  function parseText (text, type) {
    var parsed = parse(type)
    var raw = text == null ? '' : String(text)
    var trimmed = raw.trim()
    if (!trimmed.length) return { ok: true, value: parsed.key === 'string' ? '' : undefined }
    if (parsed.key === 'string') return { ok: true, value: raw }
    if (parsed.key === 'boolean') {
      var boolean = toBoolean(trimmed)
      return boolean === undefined ? { ok: false, error: 'Expected true or false.' } : { ok: true, value: boolean }
    }
    if (parsed.key === 'number' || parsed.key === 'integer') {
      var number = toNumber(trimmed.replace(/,/g, ''))
      if (number == null) return { ok: false, error: 'Expected a number.' }
      return { ok: true, value: parsed.key === 'integer' ? Math.round(number) : number }
    }
    if (parsed.key === 'point' || parsed.key === 'vector') {
      var parts = trimmed.replace(/[()[\]]/g, ' ').split(/[\s,;]+/).filter(Boolean)
      if (parts.length < 2 || parts.length > 4) return { ok: false, error: 'Expected 2 to 4 numbers, e.g. 1, 2, 0.' }
      var values = parts.map(function (part) { return Number(part) })
      if (values.some(function (value) { return !Number.isFinite(value) })) return { ok: false, error: 'Coordinates must be numbers.' }
      while (values.length < 3) values.push(0)
      return { ok: true, value: values.slice(0, 3) }
    }
    if (parsed.key === 'color') {
      if (!/^#?[0-9a-f]{6}$/i.test(trimmed)) return { ok: false, error: 'Expected a colour such as #3366cc.' }
      return { ok: true, value: (trimmed[0] === '#' ? trimmed : '#' + trimmed).toLowerCase() }
    }
    if (parsed.key === 'plane') {
      var plane = trimmed.toUpperCase().replace(/\s+/g, '')
      if (['XY', 'XZ', 'YZ'].indexOf(plane) === -1) return { ok: false, error: 'Expected XY, XZ or YZ.' }
      return { ok: true, value: plane }
    }
    if (parsed.key === 'transform') {
      var numbers = trimmed.replace(/[()[\]]/g, ' ').split(/[\s,;]+/).filter(Boolean).map(Number)
      if (numbers.length !== 16 || numbers.some(function (value) { return !Number.isFinite(value) })) {
        return { ok: false, error: 'Expected 16 numbers for a 4x4 transform.' }
      }
      return { ok: true, value: numbers }
    }
    // A geometry reference has no textual form: typing one would store the raw
    // string as if it were geometry, so refuse instead of accepting anything.
    if (pickOnlyKeys[parsed.key]) {
      return { ok: false, error: label(parsed.key) + ' values come from the scene. Use Pick or Draw.' }
    }
    return { ok: true, value: trimmed }
  }


  function parseTreeText (text, type) {
    var lines = String(text == null ? '' : text).split(/\r?\n/)
    var path = []
    var datas = []
    var previews = []
    var errors = []
    lines.forEach(function (line, index) {
      var trimmed = line.trim()
      if (!trimmed) return
      var branch = '{0}'
      var valueText = trimmed
      var match = trimmed.match(/^(\{[^}]*\})\s*[=:;\t ]\s*(.*)$/)
      if (match) {
        try {
          var Path = global.PandaUIKernel && global.PandaUIKernel.Path
          branch = Path ? Path.parse(match[1]).toString() : match[1]
        } catch (error) {
          errors.push('Line ' + (index + 1) + ': ' + (error.message || 'Invalid path'))
          return
        }
        valueText = match[2]
      }
      var result = parseText(valueText, type)
      if (!result.ok) {
        errors.push('Line ' + (index + 1) + ': ' + result.error)
        return
      }
      if (result.value === undefined) return
      path.push(branch)
      datas.push(result.value)
      previews.push(null)
    })
    if (errors.length) return { ok: false, error: errors.slice(0, 4).join('\n') }
    return { ok: true, value: { path: path, datas: datas, previews: previews } }
  }

  function parseListText (text, type) {
    var rest = parse(type)
    var lines = String(text == null ? '' : text).split(/[\r\n]+/).map(function (line) { return line.trim() }).filter(function (line) { return line.length })
    var values = []
    for (var index = 0; index < lines.length; index++) {
      var result = parseText(lines[index], type)
      if (!result.ok) return { ok: false, error: 'Line ' + (index + 1) + ': ' + result.error }
      if (result.value !== undefined) values.push(result.value)
    }
    if (rest.key === 'string' && lines.length === 1) return { ok: true, value: lines }
    return { ok: true, value: values }
  }

  function nodeKey (type) {
    var parsed = parse(type)
    return labels[parsed.key] ? parsed.key : 'generic'
  }

  return {
    aliases: aliases,
    labels: labels,
    parse: parse,
    normalizeKey: normalizeKey,
    isGeneric: function (type) { return isGeneric(parse(type)) },
    isGeometry: function (type) { return parse(type).accepted.some(key => geometryKeys[key] || key === 'box') },
    isTree: isTree,
    canCast: canCast,
    compatible: compatible,
    coerce: coerce,
    cast: castValue,
    castScalar: function (value, fromType, toType) {
      var from = parse(fromType)
      var to = parse(toType)
      var target = chooseTarget(from, to)
      return target == null ? undefined : castScalar(value, from.key, target)
    },
    describe: describe,
    label: label,
    pluralLabel: pluralLabel,
    isKnown: function (type) { return isKnownKey(parse(type).key) },
    nodeKey: nodeKey,
    defaultValue: defaultValue,
    defaultPortData: defaultPortData,
    canType: canType,
    isPickOnly: isPickOnly,
    quickCast: function (value, fromType, toType) {
      var from = parse(fromType)
      var to = parse(toType)
      var quick = quickCasts[from.key + '>' + to.key]
      return quick ? quick(value) : undefined
    },
    hasQuickCast: function (fromType, toType) {
      return !!quickCasts[parse(fromType).key + '>' + parse(toType).key]
    },
    format: format,
    cloneValue: cloneValue,
    parseText: parseText,
    parseListText: parseListText,
    parseTreeText: parseTreeText
  }
})
