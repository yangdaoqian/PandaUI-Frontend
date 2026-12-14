module.exports = function holeFixture (module, sides, offset = 0) {
  const mesh = new module.Mesh(), vertices = mesh.vertices(), faces = mesh.faces()
  try {
    for (const radius of [1,2]) for (let i=0;i<sides;i++) {
      const angle=2*Math.PI*i/sides
      vertices.add(offset+radius*Math.cos(angle),radius*Math.sin(angle),0.15*Math.sin(2*angle))
    }
    for (let i=0;i<sides;i++) {
      const next=(i+1)%sides
      faces.addQuadFace(i,sides+i,sides+next,next)
    }
    const net=module.nodecSubDFromMesh(mesh)
    const cage=module.nodecSubDControlPoints(net), inner=[], outer=[], centers=[]
    const radius=i=>Math.hypot(cage.points[i][0]-offset,cage.points[i][1])
    cage.edges.forEach(([a,b],i)=>{
      if (radius(a)<1.5 && radius(b)<1.5) {
        inner.push(cage.edgeIds[i])
        centers.push(cage.points[a].map((v,k)=>(v+cage.points[b][k])/2))
      } else if (radius(a)>1.5 && radius(b)>1.5) outer.push(cage.edgeIds[i])
    })
    return {net,inner,outer,centers}
  } finally {faces.delete();vertices.delete();mesh.delete()}
}
