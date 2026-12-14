// Turn points drawn in the viewport into a real NURBS curve.
//
// The Curve parameter's draw mode used to store `panda.polyline`, so a hand-drawn curve behaved
// like a polyline downstream: no degree, no knots, and every consumer that expects a curve
// (Offset, Curve Frames, Evaluate, Rebuild) received a degree-1 chain of segments instead.
//
// The interpolation itself already ships as the native Interpolate component
// (Plugins_Main/NODE_EIDTOR/NodeCurveC/src/CurveNodes/Node_InterpCurve.cpp, GUID below). It
// parameterises the points by chord length (or uniform / sqrt-chord), clamps the degree to
// (point count - 1), builds a clamped knot vector and solves for the control points. Calling that
// component keeps a single implementation of the maths, and returns exactly the `panda.curve`
// archive packet a node graph produces, so nothing downstream can tell a drawn curve from a
// computed one.
const INTERPOLATE_NODE_ID = '2b2a4145-3dff-41d4-a8de-1ea9d29eef33'

// The component's own defaults, so a drawn curve matches what the Interpolate node gives.
export const DRAWN_CURVE_DEGREE = 3
const KNOT_STYLE_CHORD = 1

function pointsToItems (points) {
  const items = []
  for (const point of points) {
    if (!Array.isArray(point) || point.length < 3) continue
    const coordinates = [Number(point[0]), Number(point[1]), Number(point[2])]
    if (!coordinates.every(Number.isFinite)) continue
    items.push({ __geo: 'panda.point', data: coordinates })
  }
  return items
}

/**
 * Build a NURBS curve packet from drawn points.
 *
 * @param {number[][]} points clicked positions as `[x, y, z]`
 * @param {(payload: object) => Promise<object>} run executes a compiled node and resolves its result
 * @param {{ degree?: number }} [options] curve degree; defaults to 3
 * @returns {Promise<object|null>} a `panda.curve` packet (or `panda.polyline` when the effective
 *   degree is 1, which is what the interpolator itself returns for two points or degree 1), or null
 *   when no curve can be built
 */
export async function buildDrawnCurve (points, run, options = {}) {
  if (typeof run !== 'function') return null
  const items = pointsToItems(points || [])
  // Fewer than two distinct positions has no curve: the component reports the same and returns
  // null, so skip the round trip.
  if (items.length < 2) return null

  const degree = Number.isInteger(options.degree) && options.degree >= 1
    ? options.degree
    : DRAWN_CURVE_DEGREE
  const payload = {
    version: 1,
    operation: 'native.solve',
    nodeId: INTERPOLATE_NODE_ID,
    inputs: [
      { path0: ['{0}', items] },
      { path0: ['{0}', [degree]] },
      { path0: ['{0}', [false]] },
      { path0: ['{0}', [KNOT_STYLE_CHORD]] }
    ]
  }

  let result
  try {
    result = await run(payload)
  } catch (_) {
    // A missing node runtime must degrade to the polyline fallback, not break the draw session.
    return null
  }
  if (!result || result.status !== 'completed') return null

  // The first output port of the component is the curve; scan every branch of every port so a
  // future reordering of the outputs cannot silently lose it.
  //
  // The component answers with `panda.polyline` when the effective degree is 1 — two drawn points,
  // or an explicit degree of 1, are a polyline by construction. That is a valid result, not a
  // failure: returning it keeps the packet the interpolator actually built instead of discarding it
  // and rebuilding the same thing in the caller.
  const outputs = Array.isArray(result.outputs) ? result.outputs : []
  for (const tree of outputs) {
    for (const branch of Object.values(tree || {})) {
      if (!Array.isArray(branch) || !Array.isArray(branch[1])) continue
      for (const value of branch[1]) {
        if (value && (value.__geo === 'panda.curve' || value.__geo === 'panda.polyline') && value.data) return value
      }
    }
  }
  return null
}
