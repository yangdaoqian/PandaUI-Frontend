module.exports = function subdFixture (module) {
  const mesh = new module.Mesh(), vertices = mesh.vertices(), faces = mesh.faces()
  try {
    for (const p of [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]) vertices.add(...p)
    for (const face of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) faces.addQuadFace(...face)
    return module.nodecSubDFromMesh(mesh)
  } finally { faces.delete(); vertices.delete(); mesh.delete() }
}
