// Minimal adapter for existing material/layer conversion. No analytical Brep
// is reconstructed on the UI thread; only small object attributes are decoded.
export function decodeDisplayRecord (module, info) {
  const attributes = module.nodecDecodeAttributes(info.attributes)
  if (!attributes) throw new Error('Unable to decode display attributes.')
  const geometry = {
    objectType: info.type === 'PNurbs' || info.type === 'SubD'
      ? (module.ObjectType.PNurbs ?? module.ObjectType.SubD)
      : module.ObjectType[info.type],
    getBoundingBox: () => ({ min: info.min, max: info.max, delete () {} }),
    delete () {}
  }
  if (info.type === 'Brep') {
    geometry.faces = () => ({ count: info.faceCount, delete () {} })
    geometry.edges = () => { throw new Error('Display records require sampled edges.') }
  } else if (info.type === 'PNurbs' || info.type === 'SubD') {
    geometry.subdArchive = info.subdArchive
    geometry.subdDisplayMode = info.subdDisplayMode || 'smooth'
    geometry.displayMesh = () => ({
      toThreejsBuffers: () => ({ position: info.subdPreview.positions, normal: info.subdPreview.normals, index: info.subdPreview.indices }),
      vertices: () => ({ count: info.subdPreview.positions.length / 3, delete () {} }),
      getBoundingBox: geometry.getBoundingBox,
      delete () {}
    })
  } else if (info.type === 'Mesh' && info.buffers) {
    geometry.vertices = () => ({ count: info.buffers.position.length / 3, delete () {} })
    geometry.toThreejsBuffers = () => info.buffers
  } else if (info.type === 'Curve') {
    geometry.pointAt = geometry.tangentAt = () => { throw new Error('Display records require sampled curves.') }
  }
  return { attributes, geometry }
}
export function isPNurbsPatch (module, geometry) {
  if (!module.NurbsSurface || !(geometry instanceof module.NurbsSurface)) return false
  const tag = geometry.getUserString('PandaUI.PNurbs.Cage')
  return tag === 'tensor-grips-v1' || tag === 'local-grips-v1' ||
    tag === 'ring-grips-v2' || tag === 'torus-v1' || tag === 'open-ring-v1' || tag === 'sphere-v1'
}

