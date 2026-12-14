import { isPNurbsPatch } from '../import/DisplayRecord.js'
import { meshQualityOptions } from '../import/MeshQuality.js'
import { curveSnapData } from './ObjectSnaps.js'

// Graph previews use the existing "Very coarse" meshing preset.
function brepParts (module, brep) {
  const options = meshQualityOptions(0.2)
  options.previewFaceTriangles = 8192
  let preview
  try {
    preview = module.nodecBrepDisplayPreview?.(brep, options)
  } catch (_) { /* retry with the strict mesher */ }
  if (!preview || preview.status === 'failed') preview = module.nodecBrepPreview(brep)
  const parts = []
  for (const mesh of [preview, ...(preview?.meshParts || [])]) addMesh(parts, mesh)
  addEdges(parts, module, brep, options)
  return parts
}

function addMesh (parts, mesh) {
  if (mesh?.status === 'failed' || !(mesh?.positions?.length >= 9)) return
  const { positions, normals, indices, origin, faceRanges } = mesh
  parts.push({ type: 'mesh', positions, normals, indices, origin, faceRanges })
}

function addEdges (parts, module, geometry, options) {
  let wires
  try {
    wires = module.nodecEdgePreview?.(geometry, options.tolerance, options.angleTolerance)
  } catch (_) { /* a shaded preview can still be displayed */ }
  if (wires) parts.push({ type: 'surfaceWires', wires })
}

export function sampleCurve (module, curve) {
  return module.nodecCurvePreview(curve, 0.01, 0.1, 20)
}

// Only plain records and display buffers leave the native runtime. The caller
// owns the decoded geometry; release temporary native meshes and Breps here.
export function archivePreviewParts (module, geometry) {
  if (!geometry) return []
  if (module.Brep && geometry instanceof module.Brep) return brepParts(module, geometry)
  const parts = []
  if (module.Mesh && geometry instanceof module.Mesh) {
    if (geometry.getUserString('PandaUI.PNurbs.Cage') === 'corner-weld-v1') {
      parts.push({ type: 'surfaceWires', pnurbs: true, wires: module.nodecPNurbsCornerViewportEdges(geometry) })
    }
    addMesh(parts, module.nodecMeshPreview(geometry))
    return parts
  }
  if (module.Surface && geometry instanceof module.Surface) {
    if (geometry.getUserString?.('PandaUI.PNurbs.CurvatureGraphEdges.v1')) {
      parts.push({ type: 'curvatureComb', comb: module.nodecPNurbsCurvatureComb(geometry) })
    }
    if (isPNurbsPatch(module, geometry)) {
      const density = 3
      const mesh = module.nodecPNurbsPatchDisplayMesh(geometry, density)
      if (mesh) {
        try {
          parts.push({ type: 'surfaceWires', pnurbs: true, wires: module.nodecPNurbsPatchViewportEdges(geometry, density, true) })
          addMesh(parts, module.nodecMeshPreview(mesh))
          return parts
        } finally { mesh.delete() }
      }
    }
    const brep = module.Brep?.createFromSurface?.(geometry)
    if (brep) {
      try { return parts.concat(brepParts(module, brep)) } finally { brep.delete() }
    }
  }
  if (module.Curve && geometry instanceof module.Curve && module.nodecCurvePreview) {
    const positions = sampleCurve(module, geometry)
    if (positions?.length >= 6) parts.push({ type: 'polyline', positions, curveSnaps: curveSnapData(geometry) })
  }
  const PNurbs = module.PNurbs || module.SubD
  if (PNurbs && geometry instanceof PNurbs) {
    const displayMesh = module.nodecPNurbsDisplayMesh || module.nodecSubDDisplayMesh
    const mesh = displayMesh?.(geometry, true, 3)
    if (mesh) {
      try {
        addMesh(parts, module.nodecMeshPreview(mesh))
        addEdges(parts, module, geometry, meshQualityOptions(0.2))
      } finally { mesh.delete() }
    }
  }
  return parts
}
