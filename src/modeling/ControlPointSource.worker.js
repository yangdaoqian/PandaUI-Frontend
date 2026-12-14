/* global FileReaderSync, importScripts */
import { MathUtils } from 'three'
import { meshBrepForDisplay, validateDisplayPreview } from '../../public/nodec/BrepDisplayMeshing'
import { execute as executeControlPoints, read as readControlPoints, cornerGripKeys } from '../../public/nodec/GeometryControlPoints'
import { meshQualityOptions } from '../import/MeshQuality'
import { isPNurbsPatch } from '../import/DisplayRecord'
import releaseTable from '../import/releaseTable'
import collectTransferables from '../import/collectTransferables'

const fail = (code, message) => { throw Object.assign(new Error(message), { code }) }

function polygonWeldSets (sources, records, count) {
  const pieces = Array.from({ length: count }, () => ({ objects: new Set(), components: new Map() }))
  const mappings = sources.map(() => ({ points: new Map(), edges: new Map(), faces: new Map() }))
  const owners = sources.map(() => new Set())
  const kinds = ['points', 'edges', 'faces']
  for (let i = 0; i < records.length; i += 5) {
    const source = records[i], piece = records[i + 3]
    mappings[source][kinds[records[i + 1]]].set(records[i + 2], { piece, id: records[i + 4] })
    owners[source].add(piece)
  }
  sources.forEach((source, index) => {
    const mapping = mappings[index]
    for (const piece of owners[index]) for (const name of source.objectSets) pieces[piece].objects.add(name)
    for (const set of source.componentSets) for (const member of set.members) {
      const target = mapping[member.kind]?.get(member.id)
      const vertices = (member.vertices || []).map(id => mapping.points.get(id)?.id)
      // When two adjacent controls weld, their face boundary loses one corner.
      const boundary = vertices.filter((v, i) => vertices.length === 1 || v !== vertices[(i + vertices.length - 1) % vertices.length])
      const survives = target && boundary.length && !vertices.includes(undefined)
      const piece = pieces[target?.piece ?? owners[index].values().next().value ?? 0]
      const id = survives ? target.id : 'removed/' + index + '/' + member.id
      if (!piece.components.has(set.name)) piece.components.set(set.name, new Map())
      piece.components.get(set.name).set(member.kind + '/' + id, { kind: member.kind, id, vertices: survives ? boundary : [] })
    }
  })
  return pieces.map(piece => ({
    objects: [...piece.objects],
    components: Array.from(piece.components, ([name, members]) => ({ name, members: [...members.values()] }))
  }))
}

// File3dm tables hide Embind's delete() with delete(id). Always release both
// the record and the table wrapper; otherwise a scan retains the entire file.
export function readGeometrySource (module, file, sourceGeometryId, syncReader = new FileReaderSync()) {
  if (!file || !/\.3dm$/i.test(file.name || '') || !Number.isSafeInteger(file.size) || file.size <= 0) fail('INVALID_SOURCE_FILE', 'Control point editing requires the original local .3dm file.')
  if (!sourceGeometryId) fail('MISSING_SOURCE_ID', 'The selected placement has no source geometry ID.')
  let cache, cacheStart = 0, reader, metadata, table
  const readAt = (offset, target) => {
    let copied = 0
    while (copied < target.length && offset < file.size) {
      if (!cache || offset < cacheStart || offset >= cacheStart + cache.length) {
        cacheStart = offset
        cache = new Uint8Array(syncReader.readAsArrayBuffer(file.slice(offset, Math.min(file.size, offset + 1024 * 1024))))
      }
      const count = Math.min(target.length - copied, cache.length - (offset - cacheStart))
      if (!count) break
      target.set(cache.subarray(offset - cacheStart, offset - cacheStart + count), copied)
      offset += count; copied += count
    }
    return copied
  }
  try {
    reader = new module.NodeCDocumentReader(file.size, readAt)
    const header = reader.header()
    metadata = module.File3dm.fromByteArray(header)
    if (!metadata) fail('INVALID_SOURCE_FILE', 'Unable to read the model metadata.')
    table = metadata.objects()
    let record
    while ((record = reader.next())) {
      let id, object, geometry, attributes
      try {
        id = module.nodecAppendObject(metadata, record)
        if (String(id).toLowerCase() !== String(sourceGeometryId).toLowerCase()) continue
        object = table.findId(id)
        geometry = object?.geometry(); attributes = object?.attributes()
        if (!geometry || !attributes) fail('INVALID_SOURCE_GEOMETRY', 'Unable to read the selected source geometry.')
        return {
          geometry: geometry.encode(),
          // An ordinary number array survives JSON history serialization.
          attributes: Array.from(module.nodecEncodeAttributes(attributes)),
          displayAttributes: { id: attributes.id, name: attributes.name, layerIndex: attributes.layerIndex, materialIndex: attributes.materialIndex, visible: attributes.visible },
          header
        }
      } finally {
        attributes?.delete(); geometry?.delete(); object?.delete()
        if (id) table.delete(id)
      }
    }
    fail('SOURCE_GEOMETRY_NOT_FOUND', 'The selected geometry was not found in the original .3dm file.')
  } finally {
    releaseTable(table); metadata?.delete(); reader?.delete()
    cache = null
  }
}

export function previewGeometry (module, archive, options) {
  if (!archive?.data) fail('INVALID_GEOMETRY', 'An encoded geometry archive is required.')
  const geometry = module.CommonObject.decode(archive)
  let brep, bounds, faces
  if (!geometry) fail('INVALID_GEOMETRY', 'Unable to decode the edited geometry.')
  try {
    let display = geometry, type = 'Curve'
    const PNurbs = module.PNurbs || module.SubD
    const cornerWeld = geometry instanceof module.Mesh && geometry.getUserString('PandaUI.PNurbs.Cage') === 'corner-weld-v1'
    const patch = isPNurbsPatch(module, geometry)
    if (patch || cornerWeld || (PNurbs && geometry instanceof PNurbs)) type = 'PNurbs'
    else if (geometry instanceof module.Mesh) type = 'Mesh'
    else if (geometry instanceof module.Brep) type = 'Brep'
    else if (geometry instanceof module.Surface) {
      // Surface archives remain surfaces. Only the disposable display proxy is
      // converted to a Brep, because SceneUtilities renders Brep mesh buffers.
      brep = module.Brep.createFromSurface(geometry)
      if (!brep) fail('PREVIEW_FAILED', 'Unable to create a surface display.')
      display = brep; type = 'Brep'
    } else if (!(geometry instanceof module.Curve)) fail('INVALID_GEOMETRY_TYPE', 'Control point display requires a curve or surface.')
    const { subdDisplayMode, ...meshOptions } = options || {}
    const settings = { ...meshQualityOptions(), ...meshOptions }
    bounds = display.getBoundingBox()
    const info = { type, min: bounds.min, max: bounds.max }
    if (type === 'Mesh') return { ...info, buffers: geometry.toThreejsBuffers(false) }
    if (type === 'PNurbs') {
      if (cornerWeld) {
        info.subdDisplayMode = 'mesh'
        info.subdPreview = module.nodecMeshPreview(geometry)
        info.edgePreview = module.nodecPNurbsCornerViewportEdges(geometry)
        if (!info.edgePreview) fail('PREVIEW_FAILED', 'Unable to read the welded PNurbs control edges.')
        return info
      }
      info.subdDisplayMode = subdDisplayMode === 'mesh' ? 'mesh' : 'smooth'
      if (patch) {
        const density = Math.max(1, Math.min(5, Math.ceil(Math.log2(Math.PI / (4 * settings.angleTolerance)))))
        const smooth = info.subdDisplayMode === 'smooth'
        info.edgePreview = module.nodecPNurbsPatchViewportEdges(geometry, density, smooth)
        if (!info.edgePreview) fail('PREVIEW_FAILED', 'Unable to read PNurbs patch boundaries.')
        if (geometry.getUserString('PandaUI.PNurbs.CurvatureGraphEdges.v1')) {
          info.edgePreview.curvatureComb = module.nodecPNurbsCurvatureComb(geometry)
        }
        const mesh = smooth ? module.nodecPNurbsPatchDisplayMesh(geometry, density) : module.nodecPNurbsPatchControlMesh(geometry)
        if (!mesh) fail('PREVIEW_FAILED', 'Unable to mesh the selected PNurbs patch.')
        try { info.subdPreview = module.nodecMeshPreview(mesh) } finally { mesh.delete() }
        return info
      }
      const edgePreview = info.subdDisplayMode === 'mesh' ? module.nodecPNurbsControlEdgePreview : module.nodecEdgePreview
      info.edgePreview = edgePreview(geometry, settings.tolerance, settings.angleTolerance)
      const displayMesh = module.nodecPNurbsDisplayMesh || module.nodecSubDDisplayMesh
      const mesh = displayMesh(geometry, info.subdDisplayMode === 'smooth', 3)
      try { info.subdPreview = module.nodecMeshPreview(mesh) } finally { mesh.delete() }
      return info
    }
    if (type === 'Brep') {
      faces = display.faces()
      info.faceCount = faces.count
      const preview = meshBrepForDisplay(module, display, settings, faces.count)
      info.brepPreview = validateDisplayPreview(preview, faces.count)
      if (info.brepPreview.status !== 'success') {
        const detail = info.brepPreview.failedFaces?.[0]?.message
        fail('PREVIEW_FAILED', [info.brepPreview.message || 'Unable to mesh all edited faces.', detail].filter(Boolean).join(' '))
      }
    }
    info.edgePreview = module.nodecEdgePreview(display, settings.tolerance, settings.angleTolerance)
    if (geometry instanceof module.NurbsSurface && geometry.getUserString('PandaUI.PNurbs.CurvatureGraphEdges.v1')) {
      info.edgePreview.curvatureComb = module.nodecPNurbsCurvatureComb(geometry)
    }
    if (!info.edgePreview?.positions?.length) fail('PREVIEW_FAILED', 'Unable to sample the edited geometry edges.')
    return info
  } finally { faces?.delete(); bounds?.delete(); brep?.delete(); geometry.delete() }
}

function placementTransform (module, matrix) {
  const transform = module.Transform.identity()
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) transform[`m${r}${c}`] = matrix[c*4+r]
  return transform
}

export function executeSourceOperation (module, operation, payload) {
  if (operation === 'geometry.mergePNurbsEdges') {
    const cages = []
    let joined, inverse
    try {
      for (const part of payload.sources) {
        const cage = module.CommonObject.decode(part.geometry)
        cages.push(cage)
        const placement = placementTransform(module, part.matrix)
        try {
          if (!(cage instanceof module.PNurbs) || !cage.transform(placement)) throw new Error('Select editable polygonal PNurbs cages.')
        } finally { placement.delete() }
      }
      joined = module.nodecPNurbsMergeEdges(cages[0], payload.first, cages[1] || null, payload.second, payload.midpoint, payload.creases)
      if (!joined) throw new Error('Pick two disjoint connected boundary chains. Both must be open or both closed.')
      inverse = placementTransform(module, payload.inverse)
      if (!joined.transform(inverse)) throw new Error('Could not restore the first placement.')
      return joined.encode()
    } finally { inverse?.delete(); joined?.delete(); cages.forEach(cage => cage?.delete()) }
  }
  if (operation === 'geometry.insertPNurbsPointExact' || operation === 'geometry.insertPNurbsEdge' || operation === 'geometry.insertPNurbsEdgeExact') {
    const source = module.CommonObject.decode(payload.geometry)
    let result
    try {
      if (source instanceof module.PNurbs) result = operation === 'geometry.insertPNurbsPointExact'
        ? source.withInsertedPointExact(payload.ids, payload.position)
        : source.withInsertedEdge(payload.ids, payload.faces, payload.position, payload.exact !== false)
      else if (source instanceof module.NurbsSurface && operation !== 'geometry.insertPNurbsPointExact') {
        result = module.nodecPNurbsInsertSurfaceEdge(source, payload.ids, payload.faces, payload.position, payload.exact !== false)
      }
      if (!result) throw new Error('Insertion needs compatible control edges or a connected face strip on a rectangular PNurbs cage or fitted Skin.')
      return result.encode()
    } finally { result?.delete(); source?.delete() }
  }
  if (operation === 'geometry.appendPNurbsFace') {
    const source = module.CommonObject.decode(payload.geometry)
    let placement, result
    try {
      placement = placementTransform(module, payload.placement)
      if (source instanceof module.PNurbs) result = source.withAppendedFace(payload.points, payload.tolerance, placement)
      if (!result) throw new Error('Append needs a polygonal control cage and a valid face boundary.')
      return result.faceCount === source.faceCount ? null : result.encode()
    } finally { result?.delete(); placement?.delete(); source?.delete() }
  }
  if (operation === 'geometry.knifePNurbs') {
    const source = module.CommonObject.decode(payload.geometry)
    let view, result
    try {
      view = placementTransform(module, payload.screenToLocal)
      if (source instanceof module.PNurbs) result = source.withKnifeStroke(...payload.stroke, view, 1)
      if (!result) throw new Error('Knife requires an editable polygonal PNurbs control cage.')
      if (result.vertexCount === source.vertexCount && result.faceCount === source.faceCount) return null
      return result.encode()
    } finally { result?.delete(); view?.delete(); source?.delete() }
  }
  if (operation === 'geometry.insertPNurbsPointSimple') {
    const source = module.CommonObject.decode(payload.geometry)
    let view, result
    try {
      view = placementTransform(module, payload.screenToLocal)
      if (source instanceof module.PNurbs) result = source.withInsertedPointSimple(...payload.ids, view)
      if (!result) throw new Error('The selected vertices need an unambiguous projected path on a polygonal PNurbs cage.')
      // Each new connection splits a face. An existing edge chain needs no edit.
      if (result.faceCount === source.faceCount) return null
      return result.encode()
    } finally { result?.delete(); view?.delete(); source?.delete() }
  }
  if (operation === 'geometry.pnurbsSurfaceLayout' || operation === 'geometry.pnurbsCurvatureGraphEdges') {
    const source = module.CommonObject.decode(payload.geometry)
    try {
      const edit = operation === 'geometry.pnurbsSurfaceLayout' ? module.nodecPNurbsSurfaceLayout : module.nodecPNurbsCurvatureGraphEdges
      const result = source && edit(source, payload.action, payload.ids)
      if (!result) throw new Error('Check the PNurbs edge IDs. Replace or clear a stale edge set.')
      return result
    } finally { source?.delete() }
  }
  if (operation === 'geometry.pnurbsGripPositions') {
    const source = module.CommonObject.decode(payload.geometry)
    try {
      const compound = source instanceof module.Mesh && source.getUserString('PandaUI.PNurbs.Cage') === 'corner-weld-v1'
      if (!(source instanceof module.PNurbs) && !(source instanceof module.NurbsSurface && source.getUserString('PandaUI.PNurbs.Cage')) && !compound)
        throw new Error('Select editable PNurbs objects.')
      const data = readControlPoints(module, source, false, false, true)
      if (payload.weld) {
        if (source instanceof module.NurbsSurface && source.getUserString('PandaUI.PNurbs.Cage') === 'tensor-grips-v1')
          return { points: data.points, vertexIds: data.points.map((_, i) => i), gripKeys: data.gripKeys }
        if (!(source instanceof module.PNurbs) || !data.vertexIds?.length) throw new Error('Select polygonal PNurbs cages for welding.')
        return { points: data.points, vertexIds: data.vertexIds }
      }
      return { points: data.points, vertexIds: data.vertexIds, gripKeys: data.gripKeys }
    } finally { source?.delete() }
  }
  if (operation === 'geometry.projectPNurbsGrips') {
    const positions = module.nodecPNurbsProjectGrips(payload.world, payload.plane)
    if (!positions) throw new Error(payload.plane ? 'The projection plane is invalid.' : 'Select at least three non-collinear grips to fit a plane.')
    return positions
  }
  if (operation === 'geometry.pullPNurbsGrips') {
    const targets = [], owned = []
    try {
      for (const target of payload.targets) {
        let geometry = module.CommonObject.decode(target.geometry)
        if (!geometry) throw new Error('Unable to decode a pull target.')
        owned.push(geometry)
        if (![module.Curve,module.Brep,module.Surface,module.Mesh,module.Point,module.PointCloud]
          .some(type => type && geometry instanceof type)) continue
        // Rational curves preserve circles and arcs under nonuniform scale.
        if (geometry instanceof module.ArcCurve) {
          geometry = geometry.toNurbsCurve()
          owned.push(geometry)
        }
        const transform = placementTransform(module, target.matrix)
        try {
          if (!geometry.transform(transform)) throw new Error('Unable to place a pull target in world coordinates.')
        } finally { transform.delete() }
        targets.push(geometry)
      }
      if (!targets.length) throw new Error('No readable pull targets found.')
      return payload.sources.map(part => {
        const source = module.CommonObject.decode(part.geometry), transform = placementTransform(module, part.matrix)
        try {
          let ids = part.ids
          if (source instanceof module.NurbsSurface && source.getUserString('PandaUI.PNurbs.Cage') === 'tensor-grips-v1' &&
              (source.isPeriodic(0) || source.isPeriodic(1))) {
            const { cvIndices } = module.nodecPNurbsReadRingCage(source)
            ids = ids.map(index => cvIndices[index])
          }
          const geometry = module.nodecPNurbsPullGrips(source,transform,ids,targets,payload.surfacePoints)
          if (!geometry) throw new Error('Pull failed. Check the selected grips, targets and interpolation mode.')
          return geometry
        } finally { transform.delete(); source?.delete() }
      })
    } finally { owned.forEach(target => target?.delete()) }
  }
  if (['geometry.extrudeLines', 'geometry.pnurbsFromLines', 'geometry.pnurbsSkin', 'geometry.pnurbsLoft', 'geometry.pnurbsPipe'].includes(operation)) {
    const profiles = [], owned = []
    try {
      for (const part of payload.profiles) {
        let curve = module.CommonObject.decode(part.geometry)
        owned.push(curve)
        if (!(curve instanceof module.Curve)) throw new Error('Select source curves.')
        if (curve instanceof module.ArcCurve) {
          curve = curve.toNurbsCurve()
          owned.push(curve)
        }
        const transform = placementTransform(module, part.matrix)
        try {
          if (!curve.transform(transform)) throw new Error('Invalid profile placement.')
        } finally { transform.delete() }
        profiles.push(curve)
      }
      const attributes = module.nodecDecodeAttributes(Uint8Array.from(payload.attributes))
      try {
        if (operation !== 'geometry.extrudeLines') {
          let archives, name
          if (operation === 'geometry.pnurbsPipe') {
            const archive = module.nodecPNurbsPipe(profiles, payload.radius, payload.tolerance)
            if (!archive) throw new Error('Cannot construct a pipe from the selected rails and radius.')
            archives = [archive]
            name = 'PNurbs Pipe'
          } else if (operation === 'geometry.pnurbsLoft') {
            const archive = module.nodecPNurbsLoft(profiles)
            if (!archive) throw new Error('Select at least two ordered section curves with matching periodicity that produce one bicubic loft.')
            archives = [archive]
            name = 'PNurbs Loft'
          } else {
            const skin = operation === 'geometry.pnurbsSkin'
            const build = skin ? module.nodecPNurbsSkin : module.nodecPNurbsFromLines
            archives = build(profiles, payload.tolerance, payload.maxSides)
            if (!archives?.length) throw new Error(skin ? 'Select endpoint-connected curves of degree 1 to 3. Split crossings before skinning.' :
              'Select straight segments that form closed faces within the joining tolerance and side limit.')
            name = skin ? 'PNurbs Skin' : 'PNurbs From Lines'
          }
          attributes.removeFromAllGroups()
          return archives.map((geometry, i) => {
            attributes.id = MathUtils.generateUUID().toLowerCase()
            attributes.name = name + ' ' + (i + 1)
            return { geometry, copyId: attributes.id, name: attributes.name, attributes: Array.from(module.nodecEncodeAttributes(attributes)) }
          })
        }
        const edges = module.nodecPNurbsExtrudeLines(profiles, ...payload.offset)
        if (!edges?.length) throw new Error('The profiles and direction did not produce an extrusion network.')
        return { curves: edges, layerIndex: attributes.layerIndex }
      } finally { attributes.delete() }
    } finally { owned.forEach(curve => curve?.delete()) }
  }
  if (operation === 'geometry.extractPNurbsEdges') {
    const source = module.CommonObject.decode(payload.geometry)
    const attributes = module.nodecDecodeAttributes(Uint8Array.from(payload.attributes))
    try {
      const result = source && module.nodecPNurbsExtractControlEdges(source)
      if (!result || !attributes) throw new Error('Select a PNurbs object with a readable control polygon.')
      return { ...result, layerIndex: attributes.layerIndex }
    } finally { attributes?.delete(); source?.delete() }
  }
  if (operation === 'geometry.duplicatePNurbsFaces' || operation === 'geometry.unweldPNurbsEdges' || operation === 'geometry.weldPNurbsVertices') {
    const source = payload.geometry ? module.CommonObject.decode(payload.geometry) : null
    let attributes
    try {
      let archives
      let weldedSets
      let pieceSets
      const unweld = operation === 'geometry.unweldPNurbsEdges'
      const weld = operation === 'geometry.weldPNurbsVertices'
      if (weld) {
        const inverse = placementTransform(module, payload.inverse)
        const inputs = []
        try {
          for (const part of payload.sources) {
            const cage = module.CommonObject.decode(part.geometry)
            inputs.push(cage)
            const placement = placementTransform(module, part.matrix)
            try {
              if (!(cage instanceof module.PNurbs || cage instanceof module.NurbsSurface) || !cage.transform(placement)) throw new Error('A weld source has an invalid placement or control net.')
            } finally { placement.delete() }
          }
          const options = { keepCreases: !!payload.keepCreases, removeLamina: payload.removeLamina !== false, keepSubdivisionCreases: !!payload.keepSubdivisionCreases }
          if (inputs.some(shape => shape instanceof module.NurbsSurface)) {
            const pair = inputs.length === 2 && inputs.every(shape => shape instanceof module.NurbsSurface)
            const selected = payload.sources.map(s => s.ids)
            const mapping = {}
            const fullEdge = () => payload.mapSelectionSets
              ? module.nodecPNurbsWeldMappedTensorEdge(...inputs, payload.tolerance, options.keepCreases, !!payload.coincident, ...selected, mapping)
              : payload.coincident
                ? module.nodecPNurbsWeldTensorEdge(...inputs, payload.tolerance, options.keepCreases)
                : module.nodecPNurbsWeldSelectedTensorEdge(...inputs, payload.tolerance, options.keepCreases, ...selected)
            let joined
            if (pair && payload.coincident) {
              joined = fullEdge()
                || module.nodecPNurbsWeldCoincidentTensorBand(...inputs, payload.tolerance, options.keepCreases)
            } else if (pair && selected.every(ids => ids.length === 1)) {
              joined = module.nodecPNurbsWeldTensorCorners(inputs[0], selected[0][0], inputs[1], selected[1][0], payload.lastTarget ? payload.lastTarget[0] : -1)
            } else if (pair && !payload.lastTarget) {
              joined = fullEdge()
              if (!joined) joined = module.nodecPNurbsWeldPartialTensorEdge(...inputs, payload.tolerance, options.keepCreases, ...selected)
            }
            if (!joined) throw new Error('Select one corner per patch, corresponding consecutive boundary anchors, or two matching complete edges.')
            try {
              if (!joined.transform(inverse)) throw new Error('Could not restore the welded patch placement.')
              if (payload.mapSelectionSets && (mapping.indices || (joined instanceof module.Mesh && joined.getUserString('PandaUI.PNurbs.Cage') === 'corner-weld-v1'))) {
                const ids = [new Map(), new Map()]
                if (mapping.indices) {
                  const keys = readControlPoints(module, joined, false, false, true).gripKeys
                  const split = payload.sources[0].gripCount
                  mapping.indices.forEach((index, raw) => {
                    if (index >= 0 && keys[index]) ids[raw < split ? 0 : 1].set(raw < split ? raw : raw - split, keys[index])
                  })
                } else cornerGripKeys(module, joined, (chart, cv, key) => ids[chart].set(cv, key))
                const sets = new Map()
                payload.sources.forEach((part, chart) => {
                  for (const set of part.componentSets) {
                    if (!sets.has(set.name)) sets.set(set.name, new Map())
                    const members = sets.get(set.name)
                    for (const member of set.members) {
                      const id = ids[chart].get(member.cv) || 'removed/' + chart + '/' + member.id
                      members.set(id, { kind: member.kind, id, vertices: [id] })
                    }
                  }
                })
                weldedSets = [...sets].map(([name, members]) => ({ name, members: [...members.values()] }))
              }
              archives = [joined.encode()]
            } finally { joined.delete() }
          } else {
            if (payload.mapSelectionSets) options.mapping = {}
            archives = module.nodecPNurbsWeld(inputs, payload.sources.map(s => s.ids), payload.coincident, payload.tolerance, payload.lastTarget, options, inverse)
            if (archives?.length && options.mapping) pieceSets = polygonWeldSets(payload.sources, options.mapping.components, archives.length)
          }
          if (!archives?.length) throw new Error('No vertices were welded. Check the selection, tolerance and control net.')
        } finally { for (const cage of inputs) cage?.delete(); inverse.delete() }
      } else if (unweld) {
        if (source instanceof module.PNurbs) archives = source.unweldEdgeArchives(payload.ids)
        else if (source instanceof module.NurbsSurface) {
          archives = module.nodecPNurbsUnweldTensor(source, payload.ids)
        }
        if (!archives?.length) throw new Error('Unweld requires polygonal PNurbs edges that can be separated without breaking fitted Skin intervals.')
      } else if (source instanceof module.PNurbs) archives = source.duplicateFaceArchives(payload.ids)
      else if (source instanceof module.NurbsSurface) {
        archives = module.nodecPNurbsDuplicateTensorFaces(source,payload.ids)
        if (!archives) throw new Error('The selected control faces could not be copied as an editable PNurbs object. Check the face IDs, group shape and collapsed edges.')
      }
      if (!archives?.length) throw new Error('The selected control faces could not be copied.')
      attributes = module.nodecDecodeAttributes(Uint8Array.from(payload.attributes))
      return archives.map((geometry, index) => {
        const metadata = pieceSets ? { selectionSets: pieceSets[index] } : {}
        if ((unweld || weld) && index === 0) return { geometry, attributes: payload.attributes, weldedSets, ...metadata }
        const copyId = MathUtils.generateUUID().toLowerCase()
        attributes.id = copyId
        return { copyId, geometry, attributes: Array.from(module.nodecEncodeAttributes(attributes)), ...metadata }
      })
    } finally { attributes?.delete(); source?.delete() }
  }
  if (operation === 'geometry.convertPNurbs' || operation === 'geometry.meshPNurbs') {
    const source = module.CommonObject.decode(payload.geometry)
    let result, attributes, placement, inverse
    try {
      if (operation === 'geometry.meshPNurbs') {
        if (payload.placement) {
          placement = placementTransform(module, payload.placement)
          inverse = placementTransform(module, payload.inverse)
          if (!source?.transform(placement)) throw new Error('Invalid PNurbs placement.')
        }
        result = source && module.nodecPNurbsEvaluatedMesh(source,payload.divisions,payload.tolerance)
        if (!result || (inverse && !result.transform(inverse))) throw new Error('Could not mesh the evaluated PNurbs surface.')
      } else {
        result = source && module.nodecPNurbsToNurbs(source)
        if (!result) throw new Error('Could not extract a valid smooth Brep from this PNurbs control net.')
      }
      attributes = module.nodecDecodeAttributes(Uint8Array.from(payload.attributes))
      if (payload.copyId) attributes.id = payload.copyId
      return { geometry: result.encode(), attributes: Array.from(module.nodecEncodeAttributes(attributes)) }
    } finally { inverse?.delete(); placement?.delete(); attributes?.delete(); result?.delete(); source?.delete() }
  }
  if (operation === 'geometry.discoverAxialSymmetry') {
    const source = module.CommonObject.decode(payload.geometry)
    let edited
    try {
      if (source instanceof module.NurbsSurface && payload.ids.length === 1)
        edited = module.nodecPNurbsDiscoverAxialSymmetry(source,payload.ids[0])
      else if (source instanceof module.PNurbs && payload.ids.length === 1)
        edited = module.nodecPNurbsDiscoverCageMirror(source,payload.ids[0])
      if (!edited) throw new Error('Pick a centerline edge separating matching halves of a PNurbs cage or open cubic tensor patch.')
      return edited.encode()
    } finally { edited?.delete(); source?.delete() }
  }
  if (operation === 'geometry.removePNurbsSymmetry') {
    const source = module.CommonObject.decode(payload.geometry)
    try {
      if (source instanceof module.PNurbs) {
        const parts = module.nodecPNurbsReleaseCageMirror(source)
        if (!parts) throw new Error('Could not separate the symmetry-free PNurbs components.')
        if (parts.length < 2) return parts[0] || null
        const attributes = module.nodecDecodeAttributes(Uint8Array.from(payload.attributes))
        try {
          return parts.map((geometry, index) => {
            if (!index) return { geometry, attributes: payload.attributes }
            const copyId = MathUtils.generateUUID().toLowerCase()
            attributes.id = copyId
            return { copyId, geometry, attributes: Array.from(module.nodecEncodeAttributes(attributes)) }
          })
        } finally { attributes.delete() }
      }
      const geometry = source && module.nodecPNurbsRemoveSymmetry(source)
      if (!source || geometry === undefined) throw new Error('Select an editable PNurbs object.')
      return geometry
    } finally { source?.delete() }
  }
  if (operation === 'geometry.flipPNurbs') {
    const source = module.CommonObject.decode(payload.geometry)
    let edited
    try {
      if (source instanceof module.PNurbs) edited = source.withReversedOrientation()
      else if (source instanceof module.NurbsSurface) edited = module.nodecPNurbsFlipRing(source)
      if (!edited) throw new Error('Select an editable PNurbs object.')
      return edited.encode()
    } finally { edited?.delete(); source?.delete() }
  }
  if (operation === 'geometry.thickenPNurbs' || operation === 'geometry.bevelPNurbs') {
    const source = module.CommonObject.decode(payload.geometry)
    const bevel = operation === 'geometry.bevelPNurbs'
    let placement, inverse, result
    try {
      if (bevel && !(source instanceof module.PNurbs)) throw new Error('Select a polygonal PNurbs control net.')
      if (!(source instanceof module.PNurbs) && !(source instanceof module.NurbsSurface))
        throw new Error('Select a polygonal PNurbs control net or a PNurbs tensor patch.')
      placement = placementTransform(module, payload.placement)
      inverse = placementTransform(module, payload.inverse)
      if (!source.transform(placement)) throw new Error('Invalid PNurbs placement.')
      if (bevel) {
        result = module.nodecPNurbsBevel(source, payload.ids, payload.distance, payload.segments)
        if (!result) throw new Error('Choose manifold interior edges with room for the bevel.')
      } else {
        result = module.nodecPNurbsThicken(source, payload.distance, payload.treatment)
        if (!result) throw new Error('Thicken requires a manifold control net or a nonrational PNurbs tensor patch.')
      }
      if (!result.transform(inverse)) throw new Error('Could not restore the edited geometry to local coordinates.')
      return result.encode()
    } finally { result?.delete(); inverse?.delete(); placement?.delete(); source?.delete() }
  }
  if (operation === 'geometry.setVertexCrease') {
    const source = module.CommonObject.decode(payload.geometry)
    let edited
    try {
      if (source instanceof module.NurbsSurface && Array.isArray(payload.ids)) {
        edited = module.nodecPNurbsWithVertexCreases(source, payload.ids, payload.crease)
      } else if (source instanceof module.PNurbs && Array.isArray(payload.ids)) {
        edited = source.withBandGripCreases(payload.ids, payload.crease)
      }
      if (!edited) throw new Error('Select interior grips of an open cubic tensor patch or regular quad tube.')
      return edited.encode()
    } finally { edited?.delete(); source?.delete() }
  }
  if (operation === 'geometry.bridgePNurbs' || operation === 'geometry.extrudePNurbs' || operation === 'geometry.fillPNurbsHole' || operation === 'geometry.slidePNurbsEdges' || operation === 'geometry.setEdgeCreases' || operation === 'geometry.expandEdges' || operation === 'geometry.subdivideFacesSimple' || operation === 'geometry.subdivideFacesExact' || operation === 'geometry.deletePNurbsFaces' || operation === 'geometry.deletePNurbsEdges') {
    const source = module.CommonObject.decode(payload.geometry)
    let edited
    try {
      if (operation === 'geometry.slidePNurbsEdges') {
        if (Number.isFinite(payload.amount) && Number.isFinite(payload.roundness) && typeof payload.percentage === 'boolean') {
          if (source instanceof module.PNurbs) {
            edited = source.withSlidCylinderEdges(payload.ids, payload.percentage, payload.amount, payload.roundness)
          } else if (source instanceof module.NurbsSurface) {
            edited = module.nodecPNurbsSlideEdges(source, payload.ids, payload.percentage, payload.amount, payload.roundness)
          }
        }
        if (!edited) throw new Error('Slide needs a tensor patch, locally refined patch or PNurbs ring cage, valid edges and roundness between 0 and 1.')
        return edited.encode()
      }
      if (operation === 'geometry.subdivideFacesExact') {
        if (source instanceof module.NurbsSurface) edited = module.nodecPNurbsSubdivideFacesExact(source, payload.ids)
        if (source instanceof module.PNurbs) edited = source.withFacesSubdividedExact(payload.ids)
        if (!edited) throw new Error('Select existing faces of a PNurbs tangent patch, refinable Skin or regular cylinder.')
        return edited.encode()
      }
      if (!(source instanceof module.PNurbs)) throw new Error('Select an editable PNurbs object.')
      if (operation === 'geometry.deletePNurbsEdges') {
        const remaining = source.deleteEdgeArchives(payload.ids)
        if (!remaining) throw new Error('These edges cannot be deleted together. Check the remaining face boundaries or select all edges to remove the object.')
        return remaining
      }
      if (operation === 'geometry.deletePNurbsFaces') {
        const remaining = source.deleteFaceArchives(payload.ids)
        if (!remaining) throw new Error('Check the face IDs. For a fitted Skin, the remaining control faces must form one rectangular grid on an unrefined Skin.')
        return remaining
      }
      if (operation === 'geometry.bridgePNurbs') {
        edited = module.nodecPNurbsBridge(source, payload.faces, payload.first, payload.second, payload.segments)
        if (!edited) throw new Error('Select two compatible boundary chains or face regions on the same control net.')
        return edited.encode()
      }
      if (operation === 'geometry.extrudePNurbs') {
        if (payload.path) {
          const path = module.CommonObject.decode(payload.path)
          let rail, pathPlacement, placement, inverse
          try {
            if (!(path instanceof module.Curve)) throw new Error('Pick a curve as the extrusion path.')
            rail = path instanceof module.ArcCurve ? path.toNurbsCurve() : path
            pathPlacement = placementTransform(module, payload.pathPlacement)
            placement = placementTransform(module, payload.placement)
            inverse = placementTransform(module, payload.inverse)
            if (!rail.transform(pathPlacement) || !source.transform(placement)) throw new Error('Invalid extrusion placement.')
            edited = source.withPathExtrusion(payload.faces, payload.ids, rail, payload.segments)
            if (!edited || !edited.transform(inverse)) throw new Error('Check the extrusion path and selected components.')
          } finally {
            inverse?.delete(); placement?.delete(); pathPlacement?.delete()
            if (rail !== path) rail?.delete()
            path?.delete()
          }
        } else edited = source.withExtrusion(payload.faces, payload.ids, ...payload.offset, payload.segments)
        if (!edited) throw new Error('Check the selected faces or boundary edges and the extrusion displacement.')
        return edited.encode()
      }
      if (operation === 'geometry.fillPNurbsHole') {
        edited = source.withHoleFilled(payload.ids)
        if (!edited) throw new Error('Select one complete boundary loop on a polygonal PNurbs control net.')
        return edited.encode()
      }
      if (operation === 'geometry.subdivideFacesSimple') {
        edited = source.withFacesSubdividedSimple(payload.ids)
        if (!edited) throw new Error('Select editable control quads or faces with recorded side subdivisions.')
        return edited.encode()
      }
      if (operation === 'geometry.expandEdges') {
        const ids = source.expandEdges(payload.ids, payload.ring)
        if (!ids) throw new Error('Selection contains an invalid PNurbs edge ID.')
        return ids
      }
      const result = source.editEdgeCreases(payload.ids, payload.crease)
      if (!result) throw new Error('The selected PNurbs edges could not be edited. Check the edge IDs and topology.')
      return result
    } finally { edited?.delete(); source?.delete() }
  }
  if (operation === 'source.load') return readGeometrySource(module, payload.file, payload.sourceGeometryId)
  if (operation === 'geometry.preview') return previewGeometry(module, payload.geometry, payload.meshingOptions)
  if (operation === 'geometry.controlPoints' || operation === 'geometry.setControlPoints') return executeControlPoints(module, operation, payload)
  fail('UNSUPPORTED_OPERATION', 'Unsupported control point source operation: ' + operation)
}

// The client uses a disposable worker per request. terminate() can cancel even
// synchronous native file reading/meshing, releasing the WASM heap immediately.
if (typeof self !== 'undefined' && typeof importScripts === 'function') {
  let runtime, queue = Promise.resolve()
  self.onmessage = ({ data }) => {
    queue = queue.then(async () => {
      try {
        if (!runtime) {
          importScripts('/nodec/NodeC.js')
          runtime = self.createNodeC({ locateFile: name => '/nodec/' + name })
        }
        const result = executeSourceOperation(await runtime, data.operation, data.payload || {})
        self.postMessage({ id: data.id, result }, collectTransferables(result))
      } catch (error) {
        self.postMessage({ id: data.id, error: { name: error.name, code: error.code, message: error.message || String(error) } })
      }
    })
  }
}
