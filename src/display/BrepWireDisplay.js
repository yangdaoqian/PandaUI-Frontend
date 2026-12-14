const settingsByKind = {
  surface: 'edgesVisible',
  tangent: 'nonSharpEdgesVisible',
  seam: 'tangentSeamsVisible',
  iso: 'surfaceIsocurvesVisible'
}

export function brepWireVisible (data, settings) {
  const key = settingsByKind[data.brepWireKind]
  if (key) return settings[key] !== false
  return settings.edgesVisible !== false && (data.sharpEdge === true || settings.nonSharpEdgesVisible !== false)
}

// Preserve the original per-edge order in the transport. Each visible
// category gets one line buffer per Brep, regardless of its edge count.
export function brepWireParts (preview) {
  const runs = preview.brepRuns
  const groups = [[], [], []]
  const positions = preview.positions || new Float32Array()
  let start = 0
  for (let i = 0; i < runs.length; i += 2) {
    const edgeIndex = i / 2
    const kind = Number(runs[i])
    const end = Math.max(start, Math.min(Number(runs[i + 1]), positions.length))
    if (end > start && groups[kind]) groups[kind].push({ edgeIndex, positions: positions.subarray(start, end) })
    start = end
  }
  const parts = []
  for (const [index, kind] of ['surface', 'tangent', 'seam'].entries()) {
    const slices = groups[index]
    if (!slices.length) continue
    const partPositions = new Float32Array(slices.reduce((sum, slice) => sum + slice.positions.length, 0))
    let offset = 0
    const edgeEnds = []
    const edgeRanges = []
    for (const slice of slices) {
      partPositions.set(slice.positions, offset)
      const indexStart = offset / 3
      offset += slice.positions.length
      edgeEnds.push(offset / 3)
      edgeRanges.push({ edgeIndex: slice.edgeIndex, indexStart, indexCount: slice.positions.length / 3 })
    }
    parts.push({ kind, positions: partPositions, edgeEnds, edgeRanges })
  }
  if (preview.isoPositions?.length) parts.push({ kind: 'iso', positions: preview.isoPositions })
  return parts
}
