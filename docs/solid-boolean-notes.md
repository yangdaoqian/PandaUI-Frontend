# Solid booleans: surface input, wrong answers, and speed

Three separate defects were fixed here. The fourth — the CSG engine cannot
boolean a closed shell that was revolved from a surface — remains open, and is
documented at the end.

## 1. A surface value was rejected by a Brep input

`Solid Intersection` reported `Input 'Breps A' has an incompatible value.` while a
`Sphere` node fed it through a `Brep` parameter.

`Sphere` outputs a **surface** (`RevSurface`), and the Brep parameter forwarded
that payload unchanged. The WASM transport (`nodec_kuka.cpp`) decoded it into a
`Node_Surface` goo regardless of what the port declared, so `AddVolatileData`
refused it. Every brep consumer failed identically: `Solid Union`,
`Solid Intersection`, `Solid Difference`, `Trim Solid`.

`nodec_kuka.cpp` now converts along the geometry family it already declares:

- A **surface** received by a `Brep`/`Polysurface`/`Extrusion` port is wrapped
  with `ON_Brep_FromSurface` — the shared NODE_EDITOR_C implementation, not a
  second copy.
- A **single-face brep** received by a `Surface` port forwards its underlying
  surface; a multi-face brep is refused with a clear message.
- Empty or missing payloads report an error instead of crashing.

## 2. Solid Intersection returned a wrong solid

This is the defect that produced the "结果也不对" screenshot: the preview showed
the first sphere, unclipped.

The node had a containment fallback for when the CSG engine returns nothing —
if one operand is inside the other, that operand *is* the intersection. It tested
a **single interior point** of A against B:

```cpp
ON_Brep_InteriorPoint(candidate, &probe);
if (ON_Brep_IsPointInside(container, &probe, tolerance, false)) { /* return all of A */ }
```

A single interior point is not containment. Two r=6 spheres 4 apart overlap only
partially, but A's interior point is inside B, so the whole of A came back as the
"intersection".

The fallback now requires **every vertex** of the candidate to be inside the
container, and checks both directions:

| Case | Before | After |
| --- | --- | --- |
| Two r=6 spheres 4 apart (partial overlap) | whole sphere A, x −6…6 | empty, with a warning |
| r=2 sphere inside r=6 sphere (containment) | x −2…2 | x −2…2 |
| Disjoint cylinders | whole operand | empty |
| Cylinder pair 3 apart | x −1.12…4.12 | x −1.12…4.12 |

Returning nothing with an explanation is honest; returning an unchanged operand
as if it were a boolean result is not. `scripts/test-boolean-containment.cjs`
pins all four rows.

## 3. Failing took ~20 seconds

Tessellating a 638-triangle sphere pair takes ~45 ms, so the time was all in the
BSP. Two changes bound it:

- `Build` stops at depth 512, at 400,000 produced polygons, and when a level makes
  no progress. A stopped build reports failure through `Compute` instead of
  returning a silently truncated solid.
- `PolygonsToMesh` welds through a uniform spatial hash. The previous linear scan
  was O(n²) in the vertex count.

Measured on two r=6 spheres 4 apart:

| Operation | Before | After |
| --- | --- | --- |
| Solid Intersection | 20,014 ms | 4,457 ms |
| Solid Difference | 19,818 ms | 3,474 ms |
| Sphere vs cylinder | 9,658 ms | 2,244 ms |
| Cylinder pair intersection | ~3,100 ms | 3,769 ms (still correct) |

A relative on-plane tolerance was also tried, on the theory that a fixed 1e-7 is
too tight for slivers on curved surfaces. It made every case **slower** and did
not fix the sphere, so it was reverted; `PlaneEpsilon()` keeps its fixed value and
says so in a comment.

## 4. Exact Boolean path for intersecting spheres

The general CSG fallback tessellates curved Breps, so its result is an ON_Brep made from planar triangles. That representation is valid for approximate display, but it cannot preserve a sphere's analytic surface.

For two intersecting closed spherical Breps, on_brep.cpp now detects the analytic sphere surfaces before the general region classifier. It constructs the two result faces from the original ON_RevSurface instances and trims them at the exact intersection latitude. The shared intersection circle is reused as one Brep edge, so the result stays a two-face closed NURBS Brep.

This path covers union, intersection, A minus B and B minus A. It also leaves the general CSG fallback available for other curved or unsupported topology. Those fallback results can still be faceted because their source curves and surfaces are not yet reconstructed analytically.

### Validation

- Two radius-6 spheres with centres 4 units apart produce two valid solid faces for all three primary operations.
- Intersection mesh volume is within 1.2% of the analytic lens volume.
- Difference mesh volume is within 0.5% of the analytic volume.
- Union mesh volume is within 0.7% of the analytic volume.
- The direct Solid Union, Solid Intersection and Solid Difference node inputs all return valid closed Breps and complete display meshes.

## Validation

- `scripts/test-brep-input-bridge.cjs` — a surface reaches a Brep input with no
  incompatibility, and a cylinder pair still computes correct geometry.
- `scripts/test-boolean-containment.cjs` — partial overlap is never answered with
  an operand, containment resolves to the inner solid, disjoint gives nothing, and
  the failure is fast.
- `scripts/test-node-packages.cjs`, `scripts/test-offset-surface.cjs` — no
  regression in the other 733 nodes or the offset fix.

The older sphere-cylinder direct regression still reports the pre-existing open-cylinder construction issue. It is separate from the exact sphere-sphere path and remains a follow-up for capped pipe conversion.

## Pipe and solid Boolean validation, 2026-12-02

Pipe generation and cap changes are in Node_PipeSurface.cpp, Node_PipeSurfaceEx.cpp, NodeSurfaceC_GeometryAlgorithms.h, on_csg_surface.cpp and on_brep.cpp. The construction initializes the NURBS knots and seam CVs, returns an analytic cylinder for a straight constant-radius rail, and attaches flat or rational round caps at the shared rim. For a radius-2 rail from z=0 to z=10 the flat solid spans 0..10 and the round solid spans -2..12. Constant and variable radii passed the three cap-mode WASM checks.

The CSG changes in on_csg.h and on_csg.cpp preserve edge subdivisions, distinguish numerical weld tolerance from model tolerance and collect the clipped boundary from both operands. Node_BooleanDifference.cpp and Node_BooleanIntersection.cpp propagate a successful empty result. The box cut by a flat-ended pipe now has zero naked or nonmanifold edges in union, difference and intersection. Native intersection volume was 48.6638, compared with the analytic 16π. The surface approximation therefore remains measurable.

The native x64 and shared WASM builds succeeded. Both runtime files were synchronized to the standalone export. The direct sphere-sphere regression and the production frontend build passed. With directly constructed sphere Breps, concentric containment returns the inner sphere, while partial sphere overlap now returns the exact two-face result. The older containment script still exercises a Sphere-node output contract that is independent of this Boolean implementation.
