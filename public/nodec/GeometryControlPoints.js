(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.PandaUIControlPoints = api
})(typeof self !== 'undefined' ? self : globalThis, function () {
  function fail (code, message) { throw Object.assign(new Error(message), { code }) }
  const finite = n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e300
  const numbers = value => Array.isArray(value) || value instanceof Float64Array || value instanceof Float32Array

  // ToNurbs returns a separately owned native object, including for NURBS input.
  // Only an IsSurface Brep can be reconstructed without losing trim topology.
  function withNurbs (module, geometry, action, container = null) {
    if (geometry instanceof module.Brep) {
      const faces = geometry.faces()
      let face, surface
      try {
        if (faces.count !== 1) fail('MULTIFACE_BREP_UNSUPPORTED', 'Control point editing requires a single-face Brep; multiple faces cannot be safely reconstructed.')
        if (!geometry.isSurface) fail('TRIMMED_BREP_UNSUPPORTED', 'Trimmed Breps are unsupported: editing the underlying surface would discard trim topology.')
        face = faces.get(0)
        surface = face.duplicateSurface()
        if (!surface) fail('NURBS_CONVERSION_FAILED', 'Could not duplicate the untrimmed Brep surface.')
        return withNurbs(module, surface, action, { type: 'brep', orientationIsReversed: face.orientationIsReversed })
      } finally { surface?.delete(); face?.delete(); faces.delete() }
    }
    let native, kind
    if (geometry instanceof module.Curve) { kind = 'curve'; native = geometry.toNurbsCurve() }
    else if (geometry instanceof module.Surface && !(module.BrepFace && geometry instanceof module.BrepFace)) {
      kind = 'surface'
      native = geometry instanceof module.NurbsSurface ? geometry.duplicate() : geometry.toNurbsSurface()
    }
    else fail('INVALID_GEOMETRY_TYPE', 'Control points require a curve or an untrimmed surface, not a Brep, mesh or reference.')
    if (!native) fail('NURBS_CONVERSION_FAILED', 'Geometry has no NURBS representation.')
    try {
      if (!native.isValid) fail('INVALID_GEOMETRY', 'The NURBS representation is invalid.')
      return action(native, kind, container)
    } finally { native.delete() }
  }
  function knotValues (list) {
    try { return Float64Array.from({ length: list.count }, (_, i) => list.get(i)) } finally { list.delete() }
  }
  function snapshot (native, kind, container = null) {
    const surface = kind === 'surface'
    const points = native.points()
    try {
      const countU = surface ? points.countU : points.count
      const countV = surface ? points.countV : 1
      const count = countU * countV
      const degreeU = surface ? native.degree(0) : native.degree
      const degreeV = surface ? native.degree(1) : 0
      const knotsU = knotValues(surface ? native.knotsU() : native.knots())
      const knotsV = surface ? knotValues(native.knotsV()) : new Float64Array()
      const positions = new Float64Array(count * 3)
      const weights = new Float64Array(count)
      const greville = new Float64Array(count * 3)
      const average = (knots, index, degree) => {
        let value = 0
        for (let i = 0; i < degree; i++) value += knots[index + i] / degree
        return value
      }
      for (let u = 0; u < countU; u++) for (let v = 0; v < countV; v++) {
        const index = u * countV + v
        const cv = surface ? points.get(u, v) : points.get(u)
        const weight = cv[3]
        if (!finite(weight) || weight === 0) fail('INVALID_CONTROL_POINT', 'A control point has a zero or non-finite homogeneous weight.')
        weights[index] = weight
        for (let axis = 0; axis < 3; axis++) {
          const coordinate = cv[axis] / weight
          if (!finite(coordinate)) fail('INVALID_CONTROL_POINT', 'A control point has an invalid Cartesian coordinate.')
          positions[index * 3 + axis] = coordinate
        }
        greville[index * 3] = surface ? average(knotsU, u, degreeU) : native.grevilleParameter(u)
        if (surface) greville[index * 3 + 1] = average(knotsV, v, degreeV)
      }
      return {
        kind, positions, weights, count, countU, countV, degreeU, degreeV, knotsU, knotsV, greville,
        points: Array.from({ length: count }, (_, i) => Array.from(positions.subarray(i * 3, i * 3 + 3))),
        knots: surface ? { u: Array.from(knotsU), v: Array.from(knotsV) } : Array.from(knotsU),
        container: container?.type || kind,
        orientationIsReversed: container?.orientationIsReversed || false,
        rational: native.isRational,
        domainU: surface ? native.domain(0) : native.domain,
        domainV: surface ? native.domain(1) : null,
        closedU: surface ? native.isClosed(0) : native.isClosed,
        closedV: surface ? native.isClosed(1) : false,
        periodicU: surface ? native.isPeriodic(0) : native.isPeriodic,
        periodicV: surface ? native.isPeriodic(1) : false
      }
    } finally { points.delete() }
  }
  function pnurbsType (module) { return module.PNurbs || module.SubD }
  function isPNurbs (module, geometry) { const type = pnurbsType(module); return type && geometry instanceof type }
  function pnurbsSnapshot (module, geometry, includeFaces) {
    const readControlPoints = module.nodecPNurbsControlPoints || module.nodecSubDControlPoints
    const data = readControlPoints(geometry)
    if (includeFaces && !data.faces) {
      const indices = new Map(data.vertexIds.map((id, i) => [id, i]))
      const faces = geometry.faces()
      data.faces = []
      try {
        for (let i = 0; i < faces.count; i++) {
          const face = i ? faces.next() : faces.first()
          try {
            const vertices = face.vertices(), corners = [], edgeIds = []
            try {
              for (let j = 0; j < vertices.count; j++) {
                const v = vertices.get(j)
                try { corners.push(indices.get(v.id)) } finally { v.delete() }
                const edge = face.edge(j)
                try { edgeIds.push(edge.id) } finally { edge.delete() }
              }
            } finally { vertices.delete() }
            data.faces.push({ id: face.id, corners, edgeIds })
          } finally { face.delete() }
        }
      } finally { faces.delete() }
    }
    return { ...data, kind: 'pnurbs', container: 'pnurbs', editableWeights: !!data.weights, count: data.points.length, countU: data.points.length, countV: 1,
      positions: Float64Array.from(data.points.flat()), weights: data.weights ? Float64Array.from(data.weights) : new Float64Array(data.points.length).fill(1) }
  }
  // The native cubic records carry the five U and five V support knots.
  // Their order on a local cage can change after inserting a knot.
  function basisGripKeys (anchors, count, offsetForIndex) {
    const keys = [], seen = new Set(), ambiguous = new Set()
    for (let i = 0; i < count; i++) {
      const offset = offsetForIndex(i)
      const key = 'basis/' + anchors.subarray(offset, offset + 10).join(',')
      if (seen.has(key)) ambiguous.add(key)
      seen.add(key)
      keys.push(key)
    }
    return keys.map(key => ambiguous.has(key) ? null : key)
  }

  function cornerGripKeys (module, geometry, visit) {
    const owners = module.nodecPNurbsCornerGripOwners(geometry)
    if (!owners) fail('INVALID_GEOMETRY', 'Missing welded grip ownership.')
    const prefix = 'weld/' + owners.subarray(0, 4).join('/') + '/'
    const keys = []
    for (let i = 4; i < owners.length;) {
      const length = owners[i++]
      if (length < 3 || length > owners.length - i) fail('INVALID_GEOMETRY', 'Invalid welded grip ownership.')
      const record = owners.subarray(i, i + length)
      const key = prefix + record.join('/')
      keys.push(key)
      if (visit && record[0] < 2) {
        visit(record[0], record[1], key)
        for (let j = 3; j < length; j++) visit(1, record[j], key)
      }
      i += length
    }
    return keys
  }

  function ringSnapshot (module, geometry, includeGripKeys = false) {
    if (module.Mesh && geometry instanceof module.Mesh && geometry.getUserString('PandaUI.PNurbs.Cage') === 'corner-weld-v1') {
      const values = module.nodecPNurbsReadCornerWeld(geometry)
      if (!values?.length) fail('INVALID_GEOMETRY', 'The welded PNurbs control cage is missing.')
      const count = values.length / 4
      const points = Array.from({length:count}, (_,i) => Array.from(values.subarray(4*i,4*i+3)))
      const weights = Float64Array.from(points, (_,i) => values[4*i+3])
      let gripKeys
      if (includeGripKeys) {
        gripKeys = cornerGripKeys(module, geometry)
        if (gripKeys.length !== count) fail('INVALID_GEOMETRY', 'Welded grip count mismatch.')
      }
      return { kind:'surface', container:'pnurbs-corner-weld', points, positions:Float64Array.from(points.flat()),
        count, weights, edges:[], gripKeys, editableWeights:true }
    }
    if (!module.NurbsSurface || !(geometry instanceof module.NurbsSurface)) return null
    const tag = geometry.getUserString('PandaUI.PNurbs.Cage')
    if (tag === 'local-grips-v1') return localSnapshot(module, geometry, includeGripKeys)
    const data = module.nodecPNurbsReadRingCage?.(geometry)
    if (!data) return null
    const count = data.countU * data.countV
    if (data.cvIndices) {
      const supports = includeGripKeys && module.nodecPNurbsPeriodicGripSupports(geometry)
      const gripKeys = supports ? basisGripKeys(supports, count, i => 10*i) : undefined
      return { ...data, kind:'surface', container:'pnurbs-periodic-tensor', count, gripKeys,
        editableWeights:true, closedGripRows:geometry.isPeriodic(1), closedGripColumns:geometry.isPeriodic(0),
        points:Array.from({length:count},(_,i) => Array.from(data.positions.subarray(3*i,3*i+3))) }
    }
    // NodeC returns procedural grips in logical row/circumference order,
    // including individual grips that coincide at the poles after a flip.
    const gripKeys = includeGripKeys ? Array.from({length: count}, (_, index) =>
      ['ring', tag, data.countU, data.countV, Math.floor(index / data.countV), index % data.countV].join('/')) : undefined
    return { ...data, kind: 'surface', container: 'pnurbs-ring', count, gripKeys,
      editableWeights: tag === 'ring-grips-v2' || tag === 'torus-v1',
      closedGripRows: tag === 'torus-v1',
      points: Array.from({ length: count }, (_, i) => Array.from(data.positions.subarray(3*i, 3*i+3))),
      weights: data.weights || new Float64Array(count).fill(1) }
  }
  function localSnapshot (module, geometry, includeGripKeys) {
    const data = module.nodecPNurbsReadLocalCage(geometry)
    if (!data) fail('INVALID_GEOMETRY', 'The PNurbs local grip archive is missing.')
    const { anchors, faces } = data, count = anchors.length / 14
    const points = [], weights = new Float64Array(count), families = [new Map(), new Map()]
    const edges = []
    for (let i = 0; i < count; i++) {
      const at = 14*i
      points.push(Array.from(anchors.subarray(at,at+3)))
      weights[i] = anchors[at+3]
      for (let d = 0; d < 2; d++) {
        const k = at+4+d*5, t = anchors[k+2]
        const key = [t, anchors[k] === t, anchors[k+1] === t, anchors[k+3] === t, anchors[k+4] === t].join(',')
        const family = families[d].get(key) || []
        family.push(i)
        families[d].set(key,family)
      }
    }
    for (let d = 0; d < 2; d++) {
      const offset = 4+5*(1-d)
      const order = (a,b) => {
        for (let k=0; k<5; k++) {
          const diff = anchors[a*14+offset+k]-anchors[b*14+offset+k]
          if (diff) return diff
        }
        return 0
      }
      for (const family of families[d].values()) {
        family.sort(order)
        for (let i=1; i<family.length; i++) {
          const a = family[i-1], b = family[i], lo = anchors[a*14+offset+2], hi = anchors[b*14+offset+2]
          const fixed = anchors[a*14+6+d*5]
          for (let f=0; f<faces.length; f+=4) {
            const side = f+2*d, span = f+2*(1-d)
            if ((faces[side] === fixed || faces[side+1] === fixed) && faces[span] <= lo && hi <= faces[span+1]) {
              edges.push([a,b])
              break
            }
          }
        }
      }
    }
    const gripKeys = includeGripKeys ? basisGripKeys(anchors, count, i => 14*i+4) : undefined
    return { kind:'surface', container:'pnurbs-local', points, positions:Float64Array.from(points.flat()), count, weights, edges, gripKeys, editableWeights:true }
  }
  function read (module, geometry, includeFaces = false, includeEdges = false, includeGripKeys = false, editMode = false) {
    if (isPNurbs(module, geometry)) {
      const grips = pnurbsSnapshot(module, geometry, includeFaces)
      if (editMode) grips.creaseGrid = geometry.bandGripCreases()
      return grips
    }
    if (includeFaces || includeEdges || editMode) {
      const patch = geometry instanceof module.NurbsSurface
      const welded = geometry instanceof module.Mesh && geometry.getUserString('PandaUI.PNurbs.Cage') === 'corner-weld-v1'
      const editMesh = welded ? module.nodecPNurbsCornerEditTopology(geometry) : patch && editMode && module.nodecPNurbsReadEditTopology(geometry)
      const mesh = editMesh || (patch && (includeFaces || includeEdges) && module.nodecPNurbsReadControlFaces(geometry))
      if (mesh) {
        const { positions, sizes, indices } = mesh
        const edges = [], seen = new Map()
        let offset = 0
        const faces = Array.from(sizes, (n, i) => {
          const corners = Array.from(indices.subarray(offset, offset+n), id => editMesh ? mesh.primaryGrips[id] : id)
          offset += n
          const edgeIds = corners.map((a,j) => {
            const b = corners[(j+1)%n], key = Math.min(a,b) + ',' + Math.max(a,b)
            if (!seen.has(key)) { seen.set(key, edges.length); edges.push([a,b]) }
            return seen.get(key)
          })
          return { id:i+1, corners, edgeIds }
        })
        const topology = { edges, faces, edgeIds: edges.map((_, i) => i) }
        if (editMesh) {
          const grips = read(module, geometry, false, false, true)
          if (grips.count !== mesh.gripOwners.length || !grips.gripKeys) fail('INVALID_GEOMETRY', 'Invalid PNurbs grip ownership.')
          const creaseGrid = patch ? module.nodecPNurbsVertexCreaseGrid(geometry) : null
          return { ...grips, ...topology, creaseGrid, vertexIds: grips.gripKeys,
            gripOwner: Int32Array.from(mesh.gripOwners, owner => mesh.primaryGrips[owner]) }
        }
        const count = positions.length / 3
        const points = Array.from({ length: count }, (_, i) => Array.from(positions.subarray(3*i, 3*i+3)))
        return { kind:'surface', container:'pnurbs-faces', count, points, positions, ...topology }
      }
    }
    const ring = ringSnapshot(module, geometry, includeGripKeys || editMode)
    if ((includeEdges || includeFaces || editMode) && ring?.container === 'pnurbs-ring') {
      const { ids } = module.nodecPNurbsExtractControlEdges(geometry)
      const rows = ring.controlRows.length, cols = ring.countV
      const axialSpans = ring.closedGripRows ? rows : rows-1
      const gripIndex = (row,col) => ring.controlRows[row]*cols+col
      ring.edgeIds = ids
      ring.edges = Array.from(ids, id => {
        if (id < rows*cols) {
          const col = id%cols
          const row = Math.floor(id/cols)
          return [gripIndex(row,col), gripIndex(row,(col+1)%cols)]
        }
        const offset = id-rows*cols, row = offset%axialSpans, col = Math.floor(offset/axialSpans)
        return [gripIndex(row,col), gripIndex((row+1)%rows,col)]
      })
      if (editMode) {
        ring.vertexIds = ring.gripKeys
        // A one-span band with one tangent has rows [0,2] at either end.
        const lastOnly = geometry.getUserString('PandaUI.PNurbs.BandEnds.v1') === 'last'
        ring.gripOwner = Int32Array.from({ length:ring.count }, (_,i) => {
          const row = Math.floor(i/cols)
          if (!lastOnly && ring.controlRows[1] === 2 && row === 1) return i-cols
          if (ring.controlRows[rows-2] === ring.countU-3 && row === ring.countU-2) return i+cols
          return i
        })
      }
      if (includeFaces) {
        const visibleEdges = new Set(ids)
        const flipped = geometry.getUserString('PandaUI.PNurbs.Flipped') === '1'
        ring.faces = []
        for (let row=0;row<axialSpans;row++) for (let col=0;col<cols;col++) {
          const nextCol=(col+1)%cols, nextRow=(row+1)%rows
          const corners=[gripIndex(row,col),gripIndex(row,nextCol),gripIndex(nextRow,nextCol),gripIndex(nextRow,col)]
          const edges=[row*cols+col,rows*cols+nextCol*axialSpans+row,nextRow*cols+col,rows*cols+col*axialSpans+row]
          if (flipped) {
            [corners[1],corners[3]] = [corners[3],corners[1]]
            edges.reverse()
          }
          ring.faces.push({ id:row*cols+col+1, corners, edgeIds:edges.filter(id=>visibleEdges.has(id)) })
        }
      }
    }
    if (ring) return ring
    const data = withNurbs(module, geometry, snapshot)
    if (includeGripKeys && geometry instanceof module.NurbsSurface && geometry.getUserString('PandaUI.PNurbs.Cage') === 'tensor-grips-v1') {
      const cubic = module.nodecPNurbsFromNurbsSurface(geometry)
      if (cubic && cubic.countU === data.countU && cubic.countV === data.countV)
        data.gripKeys = basisGripKeys(cubic.anchors, data.count, i => 14*((i % data.countV) * data.countU + Math.floor(i / data.countV))+4)
    }
    return data
  }
  function setCage (module, geometry, payload, before) {
    if (payload.updates !== undefined) {
      if (['positions', 'indices', 'weights'].some(key => payload[key] !== undefined) || !Array.isArray(payload.updates) || payload.updates.some(u => !u || !Array.isArray(u.point) || u.point.length !== 3)) fail('INVALID_ARGUMENT', 'Use updates with index and XYZ point.')
      payload = { indices: payload.updates.map(u => u.index), positions: payload.updates.flatMap(u => u.point), weights: payload.updates.map(u => u.weight === undefined ? before.weights[u.index] : u.weight) }
    }
    const indices = payload.indices === undefined ? before.points.map((_, i) => i) : payload.indices
    if ((!Array.isArray(indices) && !(indices instanceof Uint32Array)) || !indices.length || new Set(indices).size !== indices.length || Array.from(indices).some(i => !Number.isSafeInteger(i) || i < 0 || i >= before.count)) fail('INVALID_ARGUMENT', 'Invalid PNurbs control point indices.')
    if (!numbers(payload.positions) || payload.positions.length !== indices.length * 3 || !Array.from(payload.positions).every(finite)) fail('INVALID_ARGUMENT', 'Invalid PNurbs control point positions.')
    const subdivision = before.container === 'pnurbs' || before.container === 'subd'
    const fixedWeights = subdivision && !before.editableWeights
    if (payload.weights !== undefined && (!numbers(payload.weights) || payload.weights.length !== indices.length || Array.from(payload.weights).some((w,i) => !finite(w) || w <= 0 || (fixedWeights && w !== before.weights[indices[i]])))) fail('INVALID_ARGUMENT', 'Use positive PNurbs grip weights and preserve the existing weights on this cage.')
    let edited
    if (subdivision && before.editableWeights) {
      edited = module.nodecPNurbsEditAdaptiveGrips(geometry, indices, payload.positions, payload.weights)
    } else if (subdivision) {
      edited = (module.nodecPNurbsSetControlPoints || module.nodecSubDSetControlPoints)(geometry, Array.from(indices, i => before.vertexIds[i]), Array.from(payload.positions))
    } else if (before.container === 'pnurbs-corner-weld') {
      edited = module.nodecPNurbsEditCornerWeld(geometry, indices, payload.positions, payload.weights)
    } else {
      const edit = before.container === 'pnurbs-local' ? module.nodecPNurbsEditLocalGrips : module.nodecPNurbsEditRingGrips
      edited = edit(geometry, indices, payload.positions, payload.weights)
    }
    if (!edited) fail('CONTROL_POINT_EDIT_FAILED', 'The PNurbs control cage could not be updated.')
    try { return { geometry: edited.encode(), controlPoints: read(module, edited) } } finally { edited.delete() }
  }
  function set (module, geometry, payload) {
    const cage = isPNurbs(module, geometry) ? pnurbsSnapshot(module, geometry) : ringSnapshot(module, geometry)
    if (cage) return setCage(module, geometry, payload, cage)
    return withNurbs(module, geometry, (native, kind, container) => {
      const before = snapshot(native, kind, container)
      let explicitWeights
      if (payload.updates !== undefined) {
        if (['positions', 'indices', 'weights'].some(key => payload[key] !== undefined)) fail('INVALID_ARGUMENT', 'Use updates or positions/indices/weights, not both.')
        if (!Array.isArray(payload.updates) || !payload.updates.length || payload.updates.some(update => !update || !Array.isArray(update.point) || update.point.length !== 3)) fail('INVALID_ARGUMENT', 'updates must contain {index, point:[x,y,z], weight?} entries.')
        explicitWeights = payload.updates.map(update => update.weight !== undefined)
        payload = {
          indices: payload.updates.map(update => update.index),
          positions: payload.updates.flatMap(update => update.point),
          weights: payload.updates.map(update => update.weight === undefined ? before.weights[update.index] : update.weight)
        }
      }
      const { positions, weights } = payload
      const indices = payload.indices === undefined ? Array.from({ length: before.count }, (_, i) => i) : payload.indices
      if ((!Array.isArray(indices) && !(indices instanceof Uint32Array)) || !indices.length ||
          indices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= before.count) || new Set(indices).size !== indices.length) {
        fail('INVALID_ARGUMENT', 'indices must contain unique in-range control point indices.')
      }
      if (!numbers(positions) || positions.length !== indices.length * 3 || !Array.from(positions).every(finite)) {
        fail('INVALID_ARGUMENT', 'positions must contain one finite Cartesian XYZ triple per selected control point.')
      }
      if (weights !== undefined && (!numbers(weights) || weights.length !== indices.length || !Array.from(weights).every((w, i) => finite(w) && (explicitWeights?.[i] === false ? w !== 0 : w > 0)))) {
        fail('INVALID_ARGUMENT', 'weights must contain one positive finite weight per selected control point.')
      }
      if (!container && kind === 'surface' && module.nodecPNurbsHasPlaneSymmetry?.(native)) {
        const edited = module.nodecPNurbsEditSymmetricPlaneGrips(native, indices, positions, weights)
        if (!edited) fail('CONTROL_POINT_EDIT_FAILED', 'Could not apply the symmetric plane grip edit.')
        try { return { geometry: edited.encode(), controlPoints: snapshot(edited, kind, container) } }
        finally { edited.delete() }
      }
      // Validate all products before touching the private copy. Unselected CVs
      // are never rewritten, avoiding dehomogenize/rehomogenize roundoff there.
      const cvs = Array.from(indices, (index, i) => {
        const weight = weights === undefined ? before.weights[index] : weights[i]
        const cv = [positions[i * 3] * weight, positions[i * 3 + 1] * weight, positions[i * 3 + 2] * weight, weight]
        if (!cv.every(finite)) fail('INVALID_ARGUMENT', 'Weighted control point coordinates overflow the supported range.')
        return cv
      })
      const points = native.points()
      try {
        const uniqueU = before.countU - (before.periodicU ? before.degreeU : 0)
        const uniqueV = before.countV - (before.periodicV ? before.degreeV : 0)
        const periodicKey = index => (Math.floor(index / before.countV) % uniqueU) * uniqueV + (index % before.countV) % uniqueV
        const get = index => kind === 'surface' ? points.get(Math.floor(index / before.countV), index % before.countV) : points.get(index)
        const parent = Array.from({ length: uniqueU * uniqueV }, (_, i) => i)
        const root = key => { while (parent[key] !== key) { parent[key] = parent[parent[key]]; key = parent[key] } return key }
        const key = index => root(periodicKey(index))
        function linkClosedBoundary (a, b) {
          const first = get(a), last = get(b)
          if (!last.every((value, axis) => value === first[axis])) fail('CLOSED_EDIT_UNSUPPORTED', 'The closed geometry does not have identical homogeneous boundary CVs; geometry was not changed.')
          parent[key(b)] = key(a)
        }
        // Only native closed boundaries are linked. Equal interior CVs and
        // coincident points on otherwise open curves remain independent.
        if (before.closedU && !before.periodicU) for (let v = 0; v < before.countV; v++) linkClosedBoundary(v, (before.countU - 1) * before.countV + v)
        if (before.closedV && !before.periodicV) for (let u = 0; u < before.countU; u++) linkClosedBoundary(u * before.countV, u * before.countV + before.countV - 1)
        const groups = new Map()
        for (let index = 0; index < before.count; index++) {
          const groupKey = key(index)
          if (!groups.has(groupKey)) groups.set(groupKey, [])
          const group = groups.get(groupKey)
          if (group.length) {
            const first = get(group[0]), current = get(index)
            if (!current.every((value, axis) => value === first[axis])) fail('PERIODIC_EDIT_UNSUPPORTED', 'The periodic surface/curve has an unsupported seam CV pattern; geometry was not changed.')
          }
          group.push(index)
        }
        const edits = new Map()
        indices.forEach((index, i) => {
          const groupKey = key(index), previous = edits.get(groupKey)
          if (previous && !previous.every((value, axis) => value === cvs[i][axis])) fail('INVALID_ARGUMENT', 'Conflicting edits target equivalent closed or periodic seam control points.')
          edits.set(groupKey, cvs[i])
        })
        if (!native.isRational && cvs.some(cv => cv[3] !== 1) && !points.makeRational()) fail('CONTROL_POINT_EDIT_FAILED', 'Could not make the NURBS representation rational.')
        edits.forEach((cv, groupKey) => groups.get(groupKey).forEach(index => {
          // Embind setters return void; validity and readback check success.
          if (kind === 'surface') points.set(Math.floor(index / before.countV), index % before.countV, cv)
          else points.set(index, cv)
        }))
      } finally { points.delete() }
      if (!native.isValid) fail('CONTROL_POINT_EDIT_FAILED', 'The edit would create invalid NURBS geometry.')
      const controlPoints = snapshot(native, kind, container)
      if ((before.periodicU && !controlPoints.periodicU) || (before.periodicV && !controlPoints.periodicV)) fail('CONTROL_POINT_EDIT_FAILED', 'The edit would break a periodic seam; geometry was not changed.')
      if ((before.closedU && !controlPoints.closedU) || (before.closedV && !controlPoints.closedV)) fail('CONTROL_POINT_EDIT_FAILED', 'The edit would open a closed seam; geometry was not changed.')
      if (container?.type === 'brep') {
        const brep = module.Brep.createFromSurface(native)
        if (!brep) fail('CONTROL_POINT_EDIT_FAILED', 'Could not reconstruct the untrimmed Brep.')
        try {
          if (container.orientationIsReversed) brep.flip()
          if (!brep.isValid) fail('CONTROL_POINT_EDIT_FAILED', 'The reconstructed Brep is invalid.')
          return { geometry: brep.encode(), controlPoints }
        } finally { brep.delete() }
      }
      return { geometry: native.encode(), controlPoints }
    })
  }
  function execute (module, operation, payload = {}) {
    if (!['geometry.controlPoints', 'geometry.setControlPoints'].includes(operation)) fail('UNSUPPORTED_OPERATION', 'Unknown control point operation: ' + operation)
    if (!payload.geometry || typeof payload.geometry.data !== 'string' || !payload.geometry.data.length) fail('INVALID_GEOMETRY', 'An encoded NodeC geometry archive is required.')
    let geometry
    try { geometry = module.CommonObject.decode(payload.geometry) } catch (_) { fail('INVALID_GEOMETRY', 'The geometry archive could not be decoded.') }
    if (!geometry) fail('INVALID_GEOMETRY', 'The geometry archive could not be decoded.')
    try { return operation === 'geometry.controlPoints' ? read(module, geometry, payload.includeFaces, payload.includeEdges, payload.includeGripKeys, payload.editMode) : set(module, geometry, payload) } finally { geometry.delete() }
  }
  return { read, set, controlPoints: read, setControlPoints: set, execute, cornerGripKeys }
})
