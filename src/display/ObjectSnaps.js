import * as THREE from 'three'

// Capture semantic locations while the importer still owns the native curve.
// Positions are in curve coordinates, including for instanced geometry.
export function curveSnapArc (curve) {
  const arc = curve.tryGetArc?.(1e-9)
  if (!arc) return null
  try {
    return arc.center.concat(arc.plane.xAxis, arc.plane.yAxis, arc.radius, arc.startAngle, arc.endAngle)
  } finally { arc.delete() }
}

export function curveSnapData (curve) {
  const data = { smooth: curve.degree > 1, arc: curveSnapArc(curve) }
  const knots = curve.knots?.()
  if (knots) {
    try {
      const [lo, hi] = curve.domain
      let last
      data.knots = []
      for (let i = 0; i < knots.count; i++) {
        const t = knots.get(i)
        if (t !== last && t >= lo && t <= hi) data.knots.push(curve.pointAt(t))
        last = t
      }
    } finally { knots.delete() }
  }
  return data
}

const tau = 2 * Math.PI
function arcCandidates (data, matrix, anchor, modes, offer, pixelDistance) {
  const center = new THREE.Vector3().fromArray(data).applyMatrix4(matrix)
  const axis = offset => new THREE.Vector3().fromArray(data, offset).multiplyScalar(data[9])
    .add(new THREE.Vector3().fromArray(data)).applyMatrix4(matrix).sub(center)
  const u = axis(3), v = axis(6)
  const start = data[10] ?? 0, end = data[11] ?? tau
  const at = angle => center.clone().addScaledVector(u, Math.cos(angle)).addScaledVector(v, Math.sin(angle))
  const emit = (angle, mode) => {
    const delta = ((angle - start) * Math.sign(end - start) % tau + tau) % tau
    if (delta <= Math.abs(end - start) + 1e-9) offer(at(angle), mode)
  }
  if (modes.Near) {
    const step = (end - start) / 32
    const distance = i => pixelDistance(at(start + i * step))
    let nearest = 0, best = distance(0)
    for (let i = 1; i <= 32; i++) {
      const d = distance(i)
      if (d < best) { nearest = i; best = d }
    }
    let lo = Math.max(0, nearest - 1), hi = Math.min(32, nearest + 1)
    for (let i = 0; i < 30; i++) {
      const a = (2 * lo + hi) / 3, b = (lo + 2 * hi) / 3
      if (distance(a) < distance(b)) hi = b
      else lo = a
    }
    offer(at(start + nearest * step), 'Near')
    offer(at(start + (lo + hi) * step / 2), 'Near')
  }
  if (modes.Cen) offer(center, 'Cen')
  if (modes.Mid) emit((start + end) / 2, 'Mid')
  if (modes.Quad) for (let i = 0; i < 4; i++) emit(i * Math.PI / 2, 'Quad')
  if (!anchor || !(modes.Tan || modes.Perp)) return
  const normal = u.clone().cross(v), det = normal.lengthSq()
  if (!det) return
  const delta = anchor.clone().sub(center)
  const x = delta.clone().cross(v).dot(normal) / det
  const y = u.clone().cross(delta).dot(normal) / det
  const radius = Math.hypot(x, y), angle = Math.atan2(y, x)
  if (modes.Tan && radius >= 1 && Math.abs(delta.dot(normal)) <= 1e-8 * Math.sqrt(det) * Math.max(1, delta.length())) {
    const a = Math.acos(1 / radius)
    emit(angle + a, 'Tan'); emit(angle - a, 'Tan')
  }
  if (modes.Perp && radius && Math.abs(u.lengthSq() - v.lengthSq()) < 1e-8 * u.lengthSq() && Math.abs(u.dot(v)) < 1e-8 * u.lengthSq()) {
    emit(angle, 'Perp'); emit(angle + Math.PI, 'Perp')
  }
}

export function viewportSnap (roots, camera, rect, x, y, modes, anchor, planes, radius = 12) {
  if (!rect.width || !rect.height || modes.Disable) return null
  const projected = new THREE.Vector3(), box = new THREE.Box3()
  const screen = p => {
    projected.copy(p).project(camera)
    return new THREE.Vector2(rect.left + (1 + projected.x) * rect.width / 2, rect.top + (1 - projected.y) * rect.height / 2)
  }
  const mouse = new THREE.Vector2(x, y)
  let best = null
  function offer (p, mode) {
    const pixel = screen(p)
    const distance = pixel.distanceTo(mouse)
    if (!(distance <= radius) || projected.z < -1 || projected.z > 1 || planes.some(plane => plane.distanceToPoint(p) < -1e-8)) return
    // Let a discrete feature be acquired even when Near also lies under the cursor.
    const score = distance + (mode === 'Near' ? radius + 1 : 0)
    if (!best || score < best.score || (score === best.score && projected.z < best.depth)) best = { point: p.clone(), pixel, mode, score, depth: projected.z }
  }
  const cx = (x - rect.left) * 2 / rect.width - 1, cy = 1 - (y - rect.top) * 2 / rect.height
  const sx = rect.width / (2 * radius), sy = rect.height / (2 * radius)
  const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const crop = new THREE.Matrix4().set(sx,0,0,-cx*sx, 0,sy,0,-cy*sy, 0,0,1,0, 0,0,0,1)
  const frustum = new THREE.Frustum().setFromProjectionMatrix(crop.multiply(vp))
  const segments = []
  function visit (part) {
    const g = part.geometry
    if (!g || !(part.isLine || (part.isPoints && modes.Point) || (part.isMesh && modes.Vertex))) return
    for (let owner = part; owner && !owner.isScene; owner = owner.parent) {
      const d = owner.userData
      if (d.parameterPickPreview || d.renderBatch || d.nonselectable || d.selectionHighlight || d.isPlaceholder || d.clippingHelper || d.cadText) return
    }
    const pos = g.attributes.position
    if (!pos) return
    if (!g.boundingBox) g.computeBoundingBox()
    box.copy(g.boundingBox).applyMatrix4(part.matrixWorld)
    // An arc center can lie outside the displayed arc bounds.
    const features = part.userData.curveSnaps
    const arcs = features?.ranges
    if (arcs && modes.Cen) {
      for (const { arc } of arcs) offer(new THREE.Vector3().fromArray(arc).applyMatrix4(part.matrixWorld), 'Cen')
    }
    if (features?.arc && modes.Cen) offer(new THREE.Vector3().fromArray(features.arc).applyMatrix4(part.matrixWorld), 'Cen')
    if (!frustum.intersectsBox(box)) return
    const first = g.drawRange.start, end = Math.min(g.index?.count ?? pos.count, first + g.drawRange.count)
    const vertex = i => new THREE.Vector3().fromBufferAttribute(pos, g.index ? g.index.getX(i) : i).applyMatrix4(part.matrixWorld)
    if (!part.isLine) {
      for (let i = first; i < end; i++) offer(vertex(i), part.isPoints ? 'Point' : 'Vertex')
      return
    }
    if (end - first < 2) return
    if (features?.arc) arcCandidates(features.arc, part.matrixWorld, anchor, modes, offer, p => screen(p).distanceToSquared(mouse))
    if (modes.Knot) for (const knot of features?.knots || []) offer(new THREE.Vector3().fromArray(knot).applyMatrix4(part.matrixWorld), 'Knot')
    const edgeEnds = part.userData.snapEdgeEnds
    const whole = (features && !arcs) || !part.isLineSegments
    if (whole && modes.End && !part.isLineLoop) { offer(vertex(first), 'End'); offer(vertex(end - 1), 'End') }
    const midSegments = whole && modes.Mid && !features?.arc ? [] : null
    // A tangent through the anchor has zero distance from the anchor to
    // the curve's tangent line. Interpolate directions along the display
    // polyline only for source curves known to be smooth.
    if (anchor && modes.Tan && features?.smooth && !features.arc) {
      const pts = []
      for (let i = first; i < end; i++) {
        const pt = vertex(i)
        if (!pts.length || !pt.equals(pts[pts.length - 1])) pts.push(pt)
      }
      const tangents = pts.map((pt, i) => pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize())
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i]
        if (!frustum.intersectsBox(box.setFromPoints([a, b]))) continue
        const from = anchor.clone().sub(a).cross(tangents[i - 1])
        const to = anchor.clone().sub(b).cross(tangents[i])
        const delta = to.sub(from), t = -from.dot(delta) / delta.lengthSq()
        if (!(t >= 0 && t <= 1)) continue
        const p = a.clone().lerp(b, t)
        const residual = from.addScaledVector(delta, t).length()
        if (residual <= Math.max(1e-9, anchor.distanceTo(p) * 1e-5)) offer(p, 'Tan')
      }
    }
    if (edgeEnds && (modes.End || modes.Mid)) {
      let start = 0
      for (const stop of edgeEnds) {
        if (start >= first && stop <= end && stop - start >= 2) {
          if (modes.End) { offer(vertex(start), 'End'); offer(vertex(stop - 1), 'End') }
          if (modes.Mid) {
            let total = 0
            for (let i = start; i < stop; i += 2) total += vertex(i).distanceTo(vertex(i + 1))
            let remaining = total / 2
            for (let i = start; i < stop; i += 2) {
              const a = vertex(i), b = vertex(i + 1), length = a.distanceTo(b)
              if (remaining <= length && length) { offer(a.lerp(b, remaining / length), 'Mid'); break }
              remaining -= length
            }
          }
        }
        start = stop
      }
      if (!modes.Near && !modes.Int && !(anchor && modes.Perp)) return
    }
    if (whole && !midSegments && !modes.Int && (features?.arc || !(modes.Near || (modes.Perp && anchor)))) return
    let length = 0
    let rangeIndex = 0
    const stop = part.isLineLoop ? end : end - 1
    for (let i = first; i < stop; i += part.isLineSegments ? 2 : 1) {
      while (arcs && rangeIndex < arcs.length && i >= arcs[rangeIndex].end) rangeIndex++
      const range = arcs?.[rangeIndex]
      const onArc = range && i >= range.start
      if (onArc && i === Math.max(first, range.start)) {
        arcCandidates(range.arc, part.matrixWorld, anchor, modes, offer, p => screen(p).distanceToSquared(mouse))
        if (modes.End) { offer(vertex(i), 'End'); offer(vertex(Math.min(end, range.end) - 1), 'End') }
        if (!modes.Int) { i = range.end - 2; continue }
      }
      const a = vertex(i), b = vertex(i + 1 === end ? first : i + 1)
      if (onArc) {
        if (frustum.intersectsBox(box.setFromPoints([a,b])) && !a.equals(b)) segments.push({ a, b, part, i })
        continue
      }
      if (!whole && !edgeEnds && modes.End) { offer(a, 'End'); offer(b, 'End') }
      if (!whole && !edgeEnds && modes.Mid) offer(a.clone().lerp(b, 0.5), 'Mid')
      if (midSegments) { length += a.distanceTo(b); midSegments.push([a, b, length]) }
      if (!(modes.Near || modes.Int || (modes.Perp && anchor))) continue
      if (!frustum.intersectsBox(box.setFromPoints([a,b]))) continue
      const ab = b.clone().sub(a), ab2 = ab.lengthSq()
      if (!ab2) continue
      if (anchor && modes.Perp && !features?.arc) {
        const t = anchor.clone().sub(a).dot(ab) / ab2
        if (t >= 0 && t <= 1) offer(a.clone().lerp(b, t), 'Perp')
      }
      if (modes.Int) segments.push({ a, b, part, i })
      if (modes.Near && !features?.arc) {
        // Clip to the camera depth range before dividing by homogeneous w.
        const ca = new THREE.Vector4(a.x,a.y,a.z,1).applyMatrix4(vp)
        const cb = new THREE.Vector4(b.x,b.y,b.z,1).applyMatrix4(vp)
        let lo = 0, hi = 1
        for (const sign of [-1,1]) {
          const da = ca.w + sign * ca.z, db = cb.w + sign * cb.z
          if (da < 0 && db < 0) { hi = -1; break }
          if (da < 0) lo = Math.max(lo, da / (da - db))
          if (db < 0) hi = Math.min(hi, da / (da - db))
        }
        if (hi < lo) continue
        const aa = a.clone().lerp(b, lo), bb = a.clone().lerp(b, hi)
        const pa = screen(aa), line = screen(bb).sub(pa)
        const t = THREE.MathUtils.clamp(mouse.clone().sub(pa).dot(line) / (line.lengthSq() || 1), 0, 1)
        const wa = ca.w + lo * (cb.w - ca.w), wb = ca.w + hi * (cb.w - ca.w)
        offer(aa.lerp(bb, t * wa / ((1 - t) * wb + t * wa)), 'Near')
      }
    }
    if (midSegments && length) {
      const [a,b,total] = midSegments.find(s => s[2] >= length / 2 && s[0].distanceToSquared(s[1]) > 0)
      offer(b.clone().lerp(a, (total - length / 2) / a.distanceTo(b)), 'Mid')
    }
  }
  for (const root of roots) {
    root?.updateMatrixWorld(true)
    root?.traverseVisible(visit)
  }
  const ray = new THREE.Ray(), p = new THREE.Vector3(), q = new THREE.Vector3()
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i], length = s.a.distanceTo(s.b)
    ray.set(s.a, s.b.clone().sub(s.a).normalize())
    for (let j = i + 1; j < segments.length; j++) {
      const t = segments[j]
      if (s.part === t.part && (s.a.equals(t.b) || s.b.equals(t.a))) continue
      const direction = t.b.clone().sub(t.a)
      if (direction.clone().cross(ray.direction).lengthSq() <= direction.lengthSq() * 1e-20) continue
      const tolerance = 1e-9 * Math.max(1, Math.min(length, t.a.distanceTo(t.b)))
      if (ray.distanceSqToSegment(t.a,t.b,p,q) <= tolerance * tolerance && p.distanceTo(s.a) <= length + tolerance) offer(q, 'Int')
    }
  }
  return best
}
