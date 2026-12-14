// Transport and lifetime adapter. Components execute their registered C++
// SolveInstance implementations compiled into NodeC.wasm.
(function (root) {
  const finite = values => Array.isArray(values) && values.every(Number.isFinite)
  function transform (module, curve, matrix) {
    if (!finite(matrix) || matrix.length !== 16) throw new Error('Expected a finite column-major placement matrix.')
    const native = new module.Transform(1)
    try {
      for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) native['m' + row + col] = matrix[col * 4 + row]
      if (!curve.transform(native)) throw new Error('Curve placement transform failed.')
    } finally { native.delete() }
  }
  function makeCurve (module, value) {
    if (value?.kind === 'structRef') value = value.data
    let curve
    try {
      const data = value?.data
      if (value?.__geo === 'panda.line' && finite(data) && data.length === 6) curve = new module.LineCurve(data.slice(0, 3), data.slice(3))
      else if (value?.__geo === 'panda.polyline' && Array.isArray(data) && data.length >= 2 && data.every(p => finite(p) && p.length === 3)) curve = new module.PolylineCurve(data)
      else if (value?.__geo === 'panda.circle' && finite(data) && data.length === 10 && data[9] > 0) {
        const circle = new module.Circle(data[9])
        try { curve = module.ArcCurve.createFromCircle(circle) } finally { circle.delete() }
        const x = data.slice(3, 6), y = data.slice(6, 9)
        const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]
        transform(module, curve, [...x, 0, ...y, 0, ...z, 0, ...data.slice(0, 3), 1])
      } else if (value?.__geo === 'panda.curve' && typeof data?.data === 'string') curve = module.CommonObject.decode(data)
      else throw new Error('Expected a curve primitive or encoded NodeC curve; resolve scene references before execution.')
      if (!(curve instanceof module.Curve) || !curve.isValid) throw new Error('Input is not a valid curve.')
      if (value.pickTransform) transform(module, curve, value.pickTransform)
      return curve
    } catch (error) { curve?.delete(); throw error }
  }
  function execute (module, payload) {
    if (payload.version === 1 && ['kuka.solve', 'native.solve'].includes(payload.operation)) return executeKuka(module, payload)
    // Existing Length package versions use the full registered component too.
    if (payload.version === 1 && payload.operation === 'curve.length' && typeof module.nodecSolveNative === 'function') {
      return executeKuka(module, { ...payload, operation: 'native.solve', nodeId: 'c75b62fa-0a33-4da7-a5bd-03fd0068fd93' })
    }
    if (payload.version !== 1 || payload.operation !== 'curve.length') throw new Error('Unsupported compiled node operation.')
    if (typeof module.nodecSolveCurveLength !== 'function') throw new Error('NodeC runtime is outdated. Reload the page.')
    const input = payload.inputs?.[0]
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Curve input must be a data tree.')
    const tree = {}, errors = [], paths = new Set()
    let count = 0
    for (const [key, tuple] of Object.entries(input)) {
      if (!/^path\d+$/.test(key) || !Array.isArray(tuple) || !/^\{\d+(;\d+)*\}$/.test(tuple[0]) || !Array.isArray(tuple[1]) || paths.has(tuple[0])) throw new Error('Invalid curve data tree branch.')
      paths.add(tuple[0])
      const values = tuple[1].map((value, index) => {
        let curve
        count++
        try {
          curve = makeCurve(module, value)
          const length = module.nodecSolveCurveLength(curve)
          if (!Number.isFinite(length) || length < 0) throw new Error('Invalid curve length result.')
          return length
        } catch (error) {
          errors.push(tuple[0] + '[' + index + ']: ' + (error.message || String(error)))
          return null
        } finally { curve?.delete() }
      })
      tree[key] = [tuple[0], values]
    }
    return { status: 'completed', outputs: [tree], runtimeMessages: { errors, warnings: count ? [] : ['Curve input is empty.'], remarks: [] } }
  }
  function executeKuka (module, payload) {
    const solver = payload.geometryIds ? module.nodecSolveResident : payload.operation === 'native.solve' ? module.nodecSolveNative : module.nodecSolveKuka
    if (typeof solver !== 'function') throw new Error('NodeC runtime is outdated. Reload the page to load the compiled solver.')
    const rootRecipe = { nodeId: payload.nodeId, inputs: payload.inputs, settings: payload.settings, context: payload.context }
    const recipes = [], ids = new Map(), visiting = new Set()
    function geometry (value, nodeId) {
      if (value?.kind === 'structRef') value = value.data
      if (typeof value === 'number' && !Number.isFinite(value)) return { __geo: 'panda.number', data: String(value) }
      if (value?.__kuka) {
        const ref = value.__kuka
        if (ref.version !== 1 || !ref.recipe) throw new Error('Invalid KUKA value. Recompute its source node.')
        return { __kuka: { ref: add(ref.recipe), port: ref.port, path: ref.path, index: ref.index } }
      }
      if (!value?.__geo) return value
      const kind = String(value.__geo).replace(/^rhino\./, 'panda.')
      if (payload.geometryIds && Number.isInteger(value.__archiveSlot)) {
        const { __archiveSlot, ...packet } = value
        const id = payload.geometryIds[__archiveSlot]
        if (!id) throw new Error('Invalid geometry slot.')
        return { ...packet, data: null, __resident: id }
      }
      if (kind === 'panda.sceneMesh') {
        const { positions, indices } = value.data || {}
        if (!finite(positions) || positions.length % 3 || !Array.isArray(indices) || indices.length % 3 || indices.some(index => !Number.isInteger(index) || index < 0 || index >= positions.length / 3)) throw new Error('Invalid 3D scene mesh.')
        const mesh = new module.Mesh(), vertices = mesh.vertices(), faces = mesh.faces()
        try {
          for (let i = 0; i < positions.length; i += 3) vertices.add(positions[i], positions[i + 1], positions[i + 2])
          for (let i = 0; i < indices.length; i += 3) faces.addTriFace(indices[i], indices[i + 1], indices[i + 2])
          return { __geo: 'panda.mesh', data: mesh.encode() }
        } finally { vertices.delete(); faces.delete(); mesh.delete() }
      }
      if (kind === 'panda.sceneWires') {
        const segments = value.data?.segments
        if (!Array.isArray(segments) || segments.some(segment => !finite(segment) || segment.length !== 6)) throw new Error('Invalid 3D scene curves.')
        const curves = new module.PolyCurve()
        try {
          for (const segment of segments) {
            const curve = new module.LineCurve(segment.slice(0, 3), segment.slice(3))
            try { if (!curves.appendSegment(curve)) throw new Error('Unable to read a 3D scene curve segment.') } finally { curve.delete() }
          }
          curves.setUserString('PandaUI.Make2D.SceneWires', 'true')
          return { __geo: 'panda.curve', data: curves.encode() }
        } finally { curves.delete() }
      }
      if (kind === 'panda.circle') {
        // Native Geometry/Generic ports must receive the original Circle goo:
        // Area has a source Circle shortcut before any curve conversion.
        if (payload.operation === 'native.solve') return { ...value, __geo: kind }
        const curve = makeCurve(module, { ...value, __geo: kind })
        try { return { __geo: 'panda.curve', data: curve.encode() } } finally { curve.delete() }
      }
      if (['panda.geometry', 'panda.pnurbs', 'panda.subd', 'panda.mesh', 'panda.curve', 'panda.surface', 'panda.brep'].includes(kind) && value.data?.data) {
        const archive = kind === 'panda.surface' && payload.operation === 'native.solve' && value.trimmedFace ? value.trimmedFace : value.data
        const object = module.CommonObject.decode(archive)
        try {
          if (!object) throw new Error('Unable to decode KUKA input geometry.')
          if (module.Extrusion && object instanceof module.Extrusion && nodeId === '96e40f6b-ba46-4102-bf15-ebf90471f4a0') {
            const brep = object.toBrep(true)
            try {
              if (!brep) throw new Error('Unable to convert the extrusion to a Brep.')
              if (value.pickTransform) transform(module, brep, value.pickTransform)
              return { __geo: 'panda.brep', data: brep.encode() }
            } finally { brep?.delete() }
          }
          if (value.pickTransform) transform(module, object, value.pickTransform)
          if (module.Point && object instanceof module.Point && payload.operation === 'native.solve') return { __geo: 'panda.point', data: object.location }
          if (kind === 'panda.pnurbs' && module.NurbsSurface && object instanceof module.NurbsSurface &&
              object.getUserString('PandaUI.PNurbs.Cage')) {
            return { __geo: 'panda.pnurbs', data: object.encode() }
          }
          const type = object instanceof module.Mesh ? 'panda.mesh' : object instanceof module.Curve ? 'panda.curve' :
            payload.operation === 'native.solve' && object instanceof module.Surface ? 'panda.surface' :
              payload.operation === 'native.solve' && object instanceof module.Brep ? 'panda.brep' : null
          if (!type && nodeId === '96e40f6b-ba46-4102-bf15-ebf90471f4a0') {
            const name = ['PointCloud', 'TextDot', 'SubD', 'Light', 'AnnotationBase'].find(name => typeof module[name] === 'function' && object instanceof module[name]) || 'Geometry'
            return { __geo: 'panda.unsupportedGeometry', data: name }
          }
          const PNurbs = module.PNurbs || module.SubD
          const isPNurbs = PNurbs && object instanceof PNurbs
          if (payload.operation === 'native.solve' && (isPNurbs || (module.PointCloud && object instanceof module.PointCloud))) {
            return { __geo: isPNurbs ? 'panda.pnurbs' : 'panda.geometry', data: value.pickTransform ? object.encode() : archive }
          }
          if (!type) throw new Error('KUKA expects a mesh or curve. Convert Breps to meshes before connecting geometry inputs.')
          // The native archive omits a partial vertex-color array. Preserve it
          // separately so indexed source behavior survives Worker transport.
          const packet = { __geo: type, data: object.encode() }
          if (type === 'panda.mesh') for (const key of ['vertexColors', 'vertexNormals', 'faceNormals', 'textureCoordinates', 'ngons']) {
            if (Object.prototype.hasOwnProperty.call(value, key)) packet[key] = value[key]
          }
          return packet
        } finally { object?.delete() }
      }
      return { ...value, __geo: kind }
    }
    function add (recipe) {
      if (visiting.has(recipe)) throw new Error('Cyclic KUKA value dependency.')
      if (ids.has(recipe)) return ids.get(recipe)
      if (recipes.length >= 10000 || visiting.size >= 128) throw new Error('KUKA dependency graph is too large or too deep.')
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(recipe.nodeId) || !Array.isArray(recipe.inputs)) throw new Error('Invalid KUKA solver recipe.')
      const index = recipes.length
      ids.set(recipe, index); recipes.push(null); visiting.add(recipe)
      const inputs = recipe.inputs.map(tree => {
        if (tree == null) return null
        const result = {}, paths = new Set()
        for (const [key, tuple] of Object.entries(tree)) {
          if (!/^path\d+$/.test(key) || !Array.isArray(tuple) || !/^\{\d+(;\d+)*\}$/.test(tuple[0]) || !Array.isArray(tuple[1]) || paths.has(tuple[0])) throw new Error('Invalid KUKA input branch.')
          paths.add(tuple[0]); result[key] = [tuple[0], tuple[1].map(value => geometry(value, recipe.nodeId))]
        }
        return result
      })
      if (inputs.length === 2 && ['fb6bc9e0-96f4-458f-940f-016c33b9be08', 'b9a2dcf8-9edb-42d2-b0f9-fd4ffb87ae85'].includes(recipe.nodeId)) inputs.push(null)
      // Saved three-port Offset Brep nodes use sharp corners.
      if (recipe.nodeId.toLowerCase() === 'ac8b53ac-d338-40e9-8ee5-29bf3c2a2c43' && inputs.length === 3)
        inputs.push({ path0: ['{0}', [true]] })
      // Older PNurbs Plane recipes predate the tangent-grip and symmetry inputs.
      if (recipe.nodeId.toLowerCase() === 'f2bdcaf0-13f5-4f3c-a0df-1d8dc9b7e042' && inputs.length >= 4)
        while (inputs.length < 7) inputs.push(null)
      if (recipe.nodeId.toLowerCase() === '8d8f6a31-5fb0-4f04-9f54-6c2f3f4d7a11' && [7,8].includes(inputs.length))
        while (inputs.length < 9) inputs.push(null)
      if (recipe.nodeId.toLowerCase() === '889f268e-d32f-43c3-a12e-b92f9c5341a7' && inputs.length >= 2)
        while (inputs.length < 9) inputs.push(null)
      recipes[index] = { nodeId: recipe.nodeId, inputs, settings: recipe.settings, context: recipe.context }
      visiting.delete(recipe)
      return index
    }
    add(rootRecipe)
    const result = JSON.parse(solver(JSON.stringify(recipes, (key, value) => typeof value === 'number' && !Number.isFinite(value) ? { __geo: 'panda.number', data: String(value) } : value)))
    if (result.status === 'resource-required') throw Object.assign(new Error('KUKA mesh resources must be loaded before solving.'), { code: 'KUKA_RESOURCE_REQUIRED', resources: result.resources })
    if (result.status !== 'completed') throw new Error(result.message || 'KUKA SolveInstance failed.')
    if (payload.operation === 'kuka.solve') {
      // The linked simulation library can still return its historical display name.
      for (const messages of Object.values(result.runtimeMessages || {})) {
        for (let i = 0; i < messages.length; i++) messages[i] = messages[i].replace(/KUKA\s*\|\s*prc/gi, 'RoboArm')
      }
    }
    for (const tree of result.outputs) for (const tuple of Object.values(tree)) for (let index = 0; index < tuple[1].length; index++) {
      const restoreNumbers = value => {
        if (value?.__geo === 'panda.number') {
          if (!['NaN', 'Infinity', '-Infinity'].includes(value.data)) throw new Error('Invalid native number result.')
          return Number(value.data)
        }
        if (value && typeof value === 'object') for (const key of Object.keys(value)) value[key] = restoreNumbers(value[key])
        return value
      }
      const value = restoreNumbers(tuple[1][index])
      tuple[1][index] = value
      if (value?.__kuka) value.__kuka = { ...value.__kuka, version: 1, recipe: rootRecipe }
    }
    return result
  }
  const sessions = new WeakMap()
  async function executeAsync (module, payload, options = {}) {
    if (!Array.isArray(payload.geometry)) return executeWithResources(module, payload, options)
    let session = sessions.get(module)
    if (!session) {
      const bytes = new Uint32Array(4)
      root.crypto.getRandomValues(bytes)
      session = { id: Array.from(bytes).join('-') }
      sessions.set(module, session)
    }
    clearTimeout(session.timer)
    try {
      const live = ref => ref?.[0] === session.id && module.nodecHasGeometry(ref[1])
      const missing = []
      payload.geometry.forEach(({ archive, ref }, i) => { if (!archive && !live(ref)) missing.push(i) })
      if (missing.length) return { status: 'geometry-missing', missing }
      const ids = []
      for (const { archive, placement, extrusionToBrep, attributes, ref } of payload.geometry) {
        if (live(ref)) ids.push(ref[1])
        else {
          const tagged = attributes && JSON.stringify(attributes, (key, v) =>
            typeof v === 'number' && !Number.isFinite(v) ? { __geo: 'panda.number', data: String(v) } : v)
          const id = module.nodecRetainArchive(archive, placement || null, tagged || null, !!extrusionToBrep)
          if (typeof id === 'string') throw new Error(id)
          if (!id) throw new Error('Unable to decode archived node geometry.')
          ids.push(id)
        }
      }
      const result = await executeWithResources(module, { ...payload, geometryIds: ids }, options)
      return { ...result, geometrySession: session.id, geometryIds: ids }
    } finally {
      module.nodecTrimGeometry(false)
      session.timer = setTimeout(() => module.nodecTrimGeometry(true), 120000)
      session.timer.unref?.()
    }
  }
  async function executeWithResources (module, payload, options) {
    const requested = new Set()
    for (;;) {
      try { return execute(module, payload) } catch (error) {
        if (error.code !== 'KUKA_RESOURCE_REQUIRED') throw error
        if (!Array.isArray(error.resources) || !error.resources.length) throw new Error('Invalid KUKA resource request.')
        for (const name of error.resources) {
          if (!/^[a-zA-Z0-9_]{1,100}$/.test(name) || requested.has(name) || requested.size >= 64) throw new Error('Unable to resolve KUKA mesh resource: ' + name)
          requested.add(name)
          // Model payloads stay outside the public runtime package. No geometry
          // backend is used: the browser fetches static assets on demand.
          const url = '/editor/plugins/data/kuka-resources/' + name + '.json'
          const response = await (options.fetchResource || root.fetch.bind(root))(url, { cache: 'no-cache', signal: options.signal })
          if (!response.ok) throw new Error('KUKA mesh resource ' + name + ' could not be loaded (HTTP ' + response.status + '). Expected ' + url)
          if (Number(response.headers?.get?.('content-length')) > 8 * 1024 * 1024) throw new Error('KUKA mesh resource exceeds 8 MiB: ' + name)
          const text = await response.text()
          if (text.length > 8 * 1024 * 1024) throw new Error('KUKA mesh resource exceeds 8 MiB: ' + name)
          if (typeof module.nodecSetKukaMeshResource !== 'function') throw new Error('NodeC runtime is outdated. Reload the page.')
          try { module.nodecSetKukaMeshResource(name, text) } catch (failure) { throw new Error('Invalid KUKA mesh resource ' + name + ': ' + (failure.message || String(failure))) }
        }
      }
    }
  }
  root.PandaUIPackageExecution = { execute, executeAsync }
})(typeof self === 'undefined' ? globalThis : self)
