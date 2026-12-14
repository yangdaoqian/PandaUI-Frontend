# Offset Surface: rational control-point bug

## Symptom

`Offset Surface` produced the wrong geometry and made the node preview hang
indefinitely. The WASM solve itself returned in milliseconds; the hang was in
meshing the malformed result.

- Sphere radius 6, distance 1 → bounding box `±13` (should be `±7`).
- Growth equalled `radius + distance` instead of `distance`.
- The resulting NURBS was self-intersecting, so `nodecBrepDisplayPreview` never
  converged and blocked the UI thread.

## Cause

Both offset nodes displaced the control net with `GetCV`/`SetCV` taking
`ON_4dPoint`. On a **rational** surface those accessors use the *homogeneous*
control point `(x·w, y·w, z·w, w)`, not the Euclidean point — see
`opennurbs_nurbssurface.cpp`:

```cpp
ON_NurbsSurface::SetCV( int i, int j, const ON_4dPoint& point )
{
  if ( m_is_rat ) {
    cv[0] = point.x;  cv[1] = point.y;  cv[2] = point.z;  cv[m_dim] = point.w;
  }
  ...
}
```

The code read correctly (dividing by `w`) but wrote back the **Euclidean** value:

```cpp
const ON_3dPoint moved = point + unit * offset_distance;
offset->SetCV(i, j, ON_4dPoint(moved.x, moved.y, moved.z, w));   // wrong
```

Reading that CV again divides by `w`, so every pass scaled the net by another
`1/w`. A sphere's rational net has weights below 1, so the surface inflated well
beyond the requested offset.

## Fix

Write homogeneous coordinates, matching what the accessor stores:

```cpp
offset->SetCV(i, j, ON_4dPoint(moved.x * w, moved.y * w, moved.z * w, w));
```

Applies to:

- `NODE_EDITOR_C/on_csg_surface.cpp` — `RHC_RhinoOffsetSurface` (used by
  `Node_OffsetSurface`)
- `NodeSurfaceC/src/SurfaceNodes.SurfaceNodes/Node_OffsetSurfaceLoose.cpp`

Only the actual implementation moved; ABI names and the node contracts are
unchanged. The WASM was rebuilt with `scripts/build-nodec-wasm.ps1`.

## Result

| Distance | Before (bbox x max) | After | Expected |
| --- | ---: | ---: | ---: |
| +0.5 | 12.500 | 6.500 | 6.5 |
| +1 | 13.000 | 7.000 | 7.0 |
| +2 | 14.000 | 8.000 | 8.0 |
| +4 | 16.000 | 10.000 | 10.0 |

Meshing now completes for every case (19–67 ms, ~600–914 triangles) instead of
hanging. `Offset Surface Loose` gives the same exact results.

### Known limitation

Inward offsets are approximate. Because the control net sits outside the surface,
moving it inward by `d` shrinks the surface by less than `d` (radius 6 with
`d = -1` reaches 5.5). Positive offsets are exact. This is inherent to
control-point offsetting and is documented in the node remarks; it is not a
regression. A true equidistant offset needs a fit, which this build does not
implement.

## Test

`scripts/test-offset-surface.cjs` runs the shipped WASM and asserts the true
offset distance for positive distances, an inward-shrinking result for negative
distances, and that meshing finishes under a watchdog instead of hanging.
