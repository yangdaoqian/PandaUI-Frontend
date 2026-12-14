# Frontend WASM node packages — registration and compiled execution

## Geometry transport

The editor calls package solvers on the page thread. An embedded editor uses
the scene's NodeC WASM instance. A standalone editor loads one instance on
first use. The JS-to-WASM interface still serializes native solve requests.
A long synchronous native call occupies the UI thread until it returns.
File importing and background meshing have separate worker pipelines.

The package runtime keeps native curves, surfaces, Breps and meshes available
for downstream nodes by session-scoped handles. An output also includes its
portable geometry archive for editor previews, saving and cache recovery.
Changing a placement or mesh attribute invalidates the corresponding input.
After each native solve the runtime trims its cache to 128 MiB of estimated
geometry and 32,768 entries. Two idle minutes release the remaining entries.
Components receive isolated mutable inputs. A session change or eviction
causes the editor to supply the missing archives on the next read.

List Item selects existing packet references. For a single branch and a scalar
index it performs the lookup in the editor. For complex tree matching it sends
integer positions to the native List Item component and maps its output back
to the original items, including nulls and their branch paths.

## 2026-11-27 — Surface package contract and shared geometry updates

NodeSurfaceC migration covers 147 current component identities, including the
original components that supported background tasks. Five explicitly obsolete identities are retained for loading
older graphs and excluded from the migration acceptance denominator. Existing
GUIDs and wires are preserved when missing ports are restored. Execution
availability is separate from complete geometric acceptance.

This shared-runtime batch restores Boundary Surfaces and Point In Brep(s),
with the original port order, defaults, null handling and output trees. Planar
boundaries preserve holes and nested islands in the supported linear cases.
Area and Volume restore the original primitive shortcuts. Mesh area, volume
and moment integrations use shared native procedures, preserving signed volume,
moment validity and error estimates. Closed polyline area and moments use the
original shared integration process, including signed moments and zero-area
results. Other unported curve/Brep mass integrations and
closest-point branches report a dependency. The complete source inventory includes components
whose native algorithms are still being ported.

Circle values keep their original type at native Geometry and Generic inputs,
so Area can apply its original circle shortcut, including signed and zero
radii. Degenerate Box conversion follows the original null/failure behavior.

Mesh Section now executes the shared mesh/plane intersection procedure in the
browser Worker, preserving ordered polyline output and local failures. Plane
Through Shape uses the same implementation for mesh section extents. Raw null
inputs and typed empty Mesh/Brep containers retain their distinct original
conversion behavior and error messages.

Brep | Curve, Brep | Brep, Brep | Line and Brep | Plane restore their original
GUIDs, ports and failure handling. Empty, disjoint and invalid-input cases have
supported branches; general intersection geometry remains a pending dependency.
Brep | Line preserves Limit To First on save and restore, including its item/list
output access and component label. Mesh Contour follows the original empty
result, retaining the requested empty section branches where applicable.

Mesh edits and normal computation now isolate each typed input read, including
repeated item matching. Reusing one source mesh preserves its vertices, faces,
colours and normals. Typed empty Mesh/Brep/Curve/Surface containers travel through
Worker inputs and outputs as typed values. Passing them through List Item and
into another solver preserves their original conversion behavior and messages,
separately from silent raw null items.

Mesh summation initializes a slot whose original value depended on uninitialized
state. Stable input groups match the original results; affected groups retain a
documented numerical portability difference. Brep Contour uses its original
model tolerance and default joining, preserves degenerate Box failures and
checked iteration limits, and shares the pending Brep intersection kernel.
The shared Brep/plane procedure also preserves successful empty results from
its finite-plane bounding-box checks. General nonempty intersections remain pending.

Point In Brep uses the shared direction, trim and ray procedure for supported
linear trims and rectangular surface leaves, including reversed solids and
strict boundary queries. Unresolved surface and trim families report a dependency.
Native callers can pass geometry created in a different module without losing
its supported curve type.
Owned native geometry is released with the original null, shutdown and SubD
ownership rules.

Sum Surface and Revolution preserve the original Brep conversion and invalid
nonnull results. Revolution uses radians with a default full turn, the original
finite-axis checks and supported curve normalization. General curve
normalization and kink splitting report a dependency when their original
procedures are not yet implemented.
Surface normal queries preserve the original behavior on degenerate surfaces
and the direction conventions for reversed Brep faces.

Extrude and Extrude Point now run supported line and single-span NURBS profiles
through shared geometry in the browser. Original conversions, signed and zero
directions, invalid nonnull results, local failed sides and retained outputs are
preserved in the supported branches. General curve repair, kink splitting and
some Brep joins continue to report their pending dependency.

Extrude Linear now preserves the original profile/axis frame conversion and
extrudes by the axis direction through the same shared geometry. Its optional
axis plane, negative-Z orientation, list paths and original failure handling are
covered in native and actual browser Worker checks. The same general curve
repair, kink and join limitations apply.

Extrude Along now aligns the rail to each profile through the original curve
and supported Brep processing. It preserves rail translation order, naked-edge
side handling, disjoint-fragment messages and the distinct empty-input failures.
General kink splitting and additional Brep join cases remain pending.

Curve Contour restores the original validation order, signed spacing, offset
priority, cumulative distances and output paths. Curve/plane preprocessing and
supported empty results execute through shared geometry in the browser Worker.
Nonempty intersection events, including crossing lines and coplanar overlaps,
continue to report their pending dependency.

This batch restores typed geometry ports, original defaults and output shapes,
native parameter values across connections, nested non-finite numbers, trimmed
single-face surfaces, curve domains, and partial mesh attributes. Mesh closest
points, ray queries, polyline intersections, shadows, simple Brep meshes,
curve joining and selected surface operations use shared native implementations.
The original Sphere-to-Surface output conversion rejects a raw Sphere value;
Sphere and Sphere 4Pt preserve that original empty surface output.

Surface parameter previews retain the original hidden defaults, including UV
points and helper geometry. Explicit saved visibility settings take precedence
when older graphs are restored. Surface From Points uses the shared control-grid
and open interpolation procedures, preserving collapsed-grid results, failed
fits, count validation and repeated item/data-tree behavior.

NURBS curve meshing now uses the original shared subdivision, arc-length,
adaptive and culling procedures. Supported Brep joining and planar capping
preserve ordered topology and partial failures. Surface outputs retain the
single-face Brep value used by the original parameter, including invalid
collapsed geometry. A confirmed degenerate boundary that previously reached
an invalid native edge is reported as pending safely.

Selected original component results, data trees, messages and intentional
exceptions are compared in Node and an actual browser Worker. Independent
original-library comparisons cover the separately recorded geometry cases.
Those selected checks do not establish complete parity. General Brep boundary
containment, meshing/healing, booleans, splitting, sweeping, patch fitting and
some Loft/curve-conversion branches remain under implementation and validation.
Unsupported branches must not be interpreted as valid geometric results.

Make2D continues to use the production 3D scene, including display-only meshes,
scene references and live camera/object updates. Curve outputs now retain their
native archives and parameter domains. Production scene tests inspect the actual
native curves and preserve the original mixed-input output tree paths.

Only prebuilt browser artifacts, editor/runtime support, public notes and owned
browser regression checks are exported. Native/managed source, private original
libraries, reference data and development acceptance records stay in PandaUI.

## 2026-11-26 — MeshEdit node contracts and shared mesh computation

The twelve current MeshEdit nodes use the shared NodeC geometry module and
NodeBase solver in the browser Worker. Defaults, required/optional inputs,
original attribute report/mesh outputs, face-explosion output and variable
attribute ports are restored. Attribute names and dynamic connections survive
graph restoration; earlier graphs with missing outputs regain those outputs.

Area and volume retain signed mass and the original nonpositive-mass centroid
behavior. Open volumes keep their original warning and omit results. Face order,
vertex opacity, quad diagonal decisions and mixed-item output branches follow the
original contracts. Malformed face/color indexing retains the original error
text and previously completed item results. Shared graph loading also preserves
parameter identities and wire order, including partially unresolved sources.

NodeMeshC retains all 18 catalog identities. Six historical hull/Delaunay/Voronoi/
distance-weld nodes remain explicitly unavailable because their original
implementation dependencies could not be located; the user authorized ignoring
those entries for this migration. They are separate from OBSOLETE exclusions.
Their previous unverified replacement algorithms cannot execute. Availability
counts do not establish geometric equivalence.

Validation passed: 435 native checks; 89 original-C# control-flow cases compared
in Node and a real Edge Worker, including five intentional indexed-array errors;
dynamic-port graph restoration; 168 curve Node/Worker cases and the production
3D-scene Make2D regression. The managed comparison shares the current native
backend, so it is not an independent proprietary-kernel numerical oracle.

Only browser runtime artifacts, editor support, public documentation and owned
browser regression checks are exported. Native/managed source and private
reference evidence remain in the development project.

## 2026-11-26 — Point containment in curves

Point In Curve and Point in Curves now share native containment over rational
Bezier spans. Boundary distance uses stationary points of the rational distance
function; inside/outside uses monotone ray crossings. The old sampled polygon
classifiers have been removed. The components use the managed document tolerance
of 0.01. Open boundaries report the original single-region error and are skipped
by the multiple-region node, including points lying on an open boundary.

Projection output order, original points on a region-set miss, empty lists,
null source indices and first-region selection are retained. Projected-point
previews default to hidden, with explicit saved preview settings preserved.
Sixteen executed original C# component-method fixtures agree with independent
shape expectations and the shared native/Worker outputs. The cumulative suite
has 168 selected cases. Negative/nonpositive rational weights, degenerate
projections and highly ill-conditioned roots remain under differential review.

## 2026-11-26 — Variable curve derivatives

Derivatives retains its GUID and two inputs, and now supports one through seven
outputs: the point followed by up to six derivatives. Add or remove the final
derivative using the node menu. Saved output counts, names and connections are
restored before graph links are rebuilt. Values retain the curve's parameter
domain and scale; rational and 2D curves use the same shared evaluator as the
managed wrapper. The previous second-order cap has been removed.

Component previews show normalized derivative lines at 5% of the curve length,
with order labels at their endpoints. Labels follow preview visibility and node
selection, and are removed when a node is cleared. Seven executed C# wrapper
fixtures, independent polynomial/rational expectations and native NodeBase tests
cover the selected behavior. The cumulative Node/actual Worker suite has 152
cases, including the original evaluation-failure message. Production scene tests
also verify high-order connections, port removal/restoration and preview labels.
This does not certify every curve type or proprietary-kernel differential parity.

## 2026-11-26 — Make2D display geometry and render folders

Make2D also reads meshes and independent curve segments directly from the actual
3D scene when a display import or render-only folder has no native archive.
World placement, instances and deformed mesh positions are captured once, then
solved by the shared native/WASM kernel in the browser Worker. Display meshes
retain their displayed triangulation; they do not recover an analytic Brep.
Selection highlights, gumballs and mesh wire overlays are excluded.

Selected/visible sources form one list, so objects occlude each other and source
indices refer to that list. Nested document scene trees contribute each placement
once. Explicit scene references use the same bridge. Automatic computation tracks
child transforms and buffer changes, including restored render-only folders.
Unsupported point objects warn while other sources continue with their indices.
Extrusions retain caps and are converted before applying affine scene placement.

The production scene/iframe/real Worker regression covers native imports, a
generated display mesh, explicit references, render-folder restoration, multiple
source indices and automatic child-transform updates. The cumulative numerical
suite has 144 selected Node/Worker cases. Smooth silhouettes, tangent seams and
general hidden-line differential acceptance remain pending.

## 2026-11-26 — Global curve extremes

Extremes now finds directional maxima and minima across every Bezier span,
including rational curves. It isolates stationary points of the rational height
function instead of relying on a capped uniform scan. A peak between the former
4096 samples is covered, along with quadratic/cubic interior extrema, asymmetric
circle directions and a low-weight rational curve. Explicitly invalid planes
retain empty outputs, as in the managed component. The shared native/WASM suite
now contains 137 selected numerical/tree cases; original-kernel differential
acceptance and difficult ill-conditioned inputs remain under review.

## 2026-11-26 — Extrude Angled reference behavior

Extrude Angled now retains the active C# validation and error path, including
the angle-unit switch. The reference source comments out face construction and
therefore ends with “Could not join faces into a brep.” for otherwise valid
profiles. The previous C++ open-shell output differed from this source and has
been removed. This node is not accepted as a working closed-solid extrusion.

Eight executed C# cases and additional native/Worker cases verify validation
order, degree conversion and the reference failure. The cumulative numerical
suite has 130 selected cases. The independent frontend requires no Rhino scene
or process for these nodes.

## 2026-11-26 — Managed Offset Polyline flow

Offset Polyline now uses the shared native translation of its original
OffsetShape/EdgeChain/Edge pipeline: flatten to world XY, remove short segments,
close the polygon, construct offset vertices, split crossings, classify validity
and walk output loops. It retains the original GUID, distance default, warnings,
argument errors and loop/validity ordering.

Eleven cases execute the original C# helper sources against the local managed
geometry assembly and compare every output vertex, loop count, flag and message
with Node and a real browser Worker. This includes signed offsets, collapse,
self-crossings, reversed orientation and duplicate vertices. The managed
zero-tolerance line intersection has unusual validity behavior, which is preserved.
This is evidence for the local managed algorithm; it does not establish parity
with Rhino's proprietary offset kernel. The cumulative suite has 120 selected
Node/Worker cases plus saved-default restoration checks.

## 2026-11-26 — Supplemental curve defaults and angle units

Restored 17 defaults and four optional inputs across the Analysis, Offset and
FilletEdge nodes. Old saved graphs now defer synthesized type defaults to the
registered component defaults while preserving explicit user values. Optional
inputs retain absence for native plane/tolerance inference.

Edges from Directions offers Angle in Degrees in its node menu, preserved in
saved graphs and Worker dependency recipes. Its fallback and Closed Edges use
the managed component's one-degree tolerance in radians. The prior unsupported
degree-switch remark has been removed. Native tests and 107 selected Node/real
Worker cases passed, including defaults, range warnings, edge classification,
degree/radian differences and explicit false surviving graph restoration.
General geometric parity remains subject to the per-component acceptance work.

## 2026-11-26 — Make2D from the PandaUI 3D scene

Make2D Scene View uses the current 3D scene camera or a captured scene view.
The former Rhino View GUID and both input ports are retained. Name defaults to
Current; captured views can be named through the node menu and travel with the
saved graph. Camera projection, world orientation, roll, zoom, aspect and view
offsets come from the rendered camera. The original Clip input remains present;
like the managed component, this version does not apply it to the view frustum.

Make2D retains its five inputs and six outputs. Choose Compute Once or Automatic
Compute in the node menu. Geometry can come from connections, selected scene
objects or visible scene objects. Scene sources use retained original geometry
and the placement's world transform. An unconnected View uses the current 3D
camera. Automatic computation responds to view/scene changes; preview updates
are filtered to avoid recomputing from their own output. Parallel/Perspective
view nodes again expose their typed View output, including restored old graphs.

Native and browser builds share the hidden-line kernel. Mesh visibility uses
projected triangles with reciprocal perspective depth; smooth Brep silhouettes
and near-coincident topology remain approximate. Tangent seams are unsupported
and produce a warning when requested. These limitations remain pending acceptance.
Ninety-two selected numerical/tree cases passed in Node and real Edge Workers;
the production 3D-scene test also covers world placement, visible/selected source,
the iframe bridge, graph restoration and manual trigger reset. This establishes
the listed cases, not complete hidden-line parity.

Split/Trim Curve with one or multiple Breps now retain their original GUIDs and
output shapes. Planar face intersections and solid segment classification have
selected numerical coverage; curved faces and trimmed boundaries still require
further differential acceptance. NodeCurveC exposes 137 catalog definitions and
131 compiled components. Availability counts do not certify functional parity.

## 2026-11-26 — Curve intersections

Curve | Curve, Curve | Self and Multiple Curves retain their original GUIDs,
list cardinality, overlap endpoint emission, sorted self parameters and pair
indices. They share one native kernel using Bezier convex-hull subdivision and
parameter refinement. Sixty-nine selected Node/Edge Worker cases passed, including
finite crossings, skew misses, reversed overlap parameters, circular tangency,
self crossings and multiple-curve pair order. The general kernel remains a
bounded numerical approximation; difficult tangencies, high-condition rational
inputs and general overlap topology still require differential acceptance.
NodeCurveC currently has 131 catalog definitions and 125 compiled components.

## 2026-11-26 — Offset on Surface

Offset on Surface now uses the shared 3D curve/face contract, keeps its default
distance and original messages, and offsets within the surface (+left/-right).
Planar cases retain analytic line/circle geometry. Smooth curved surfaces use
unit-speed geodesic integration with refinement and an interpolated curve checked
at segment midpoints. Fifty-nine selected Node/Edge Worker cases passed, including
signed plane offsets, zero-distance passthrough, non-surface input failure and a
cylinder distance check. General trim handling, singularities, self-intersections
and full differential acceptance remain incomplete.

## 2026-11-26 — Project and Pull Curve

Project and Pull Curve now retain their original component identities and execute
through the shared NodeC kernel. Curves whose projected control hull fits an
untrimmed rectangular planar face use an exact affine projection that preserves
degree, knots and weights. Pull fitting tolerance no longer rejects distant
inputs. General curved/trimmed faces still use the existing sampled approximation
and require further parity work. The current curve package has 128 definitions
and 122 compiled components. Fifty-three selected cases passed in Node and a real
Edge Worker, including default/oblique projection, zero-vector messages, distant
pull and rational weight/degree preservation on planar faces.

## 2026-11-26 — Curve | Plane

Curve | Plane retains its original GUID and three output lists. The shared kernel
finds intersections span by span, including tangent roots, start/end contacts
and overlapping intervals, and reports parameters in the source curve convention.
Circle primitives retain an analytic ArcCurve during transport so their original
arc-length parameters survive solving. The current NodeCurveC catalog has 126
definitions and 120 compiled components (736 definitions / 665 solvers overall).
Forty-seven selected Node and real Edge Worker cases passed; the checks include
short features between uniform samples, rational tangencies, overlap cardinality,
source-parameter mapping, UV values and closed-seam filtering. Other geometric
methods remain subject to their documented limitations and acceptance review.

## 2026-11-26 — Curve contracts, Shatter and Dash Pattern

The current eight packages contain 735 definitions and 664 connected compiled
solvers. NodeCurveC contains 125 definitions, including 119 compiled components
and six retained unavailable legacy definitions. These counts describe availability,
not complete geometric parity.

Shatter and Dash Pattern now preserve their original GUIDs and use shared NodeC
trimming and arc-length operations. Shatter retains sorting, duplicate filtering,
domain clipping and closed-seam output ordering. Dash Pattern retains odd-pattern
alternation, null slots for zero lengths, negative-length warnings and partial
final segments. Knot Vector now clamps degrees with the original warnings and
emits the managed knot count. Thirty-seven selected Node/Edge Worker cases and
native numerical checks passed. General kernel parity remains under review.

Curve interpolation, fitting, blends, tangent construction, simplification,
region helpers and loft helpers now compile into the shared NodeC curve/surface
modules. Node headers retain declarations; native and browser callers use the
same implementations. This placement change preserves existing approximation
limits and does not establish additional geometric parity.

## 2026-11-26 — Offset Curve

Offset Curve now uses the shared NodeC curve offset in native and WASM builds.
Distance defaults to 1, Plane is inferred for planar inputs, and Corners defaults
to Sharp. The solver joins offset pieces and simplifies linear runs for polyline
inputs. Lines, circular arcs and polyline corners have dedicated constructions.
General smooth spans use adaptive subdivision. General self-intersection trimming
is a remaining limitation.

The development changes are in Node_OffsetCurve.cpp, on_curve.cpp and the node
porting rules in AGENTS.md. The frontend changes cover the runtime, NodeCurveC
package, saved-graph migration in pandaui-wasm-packages.js and the browser
regression in test-node-packages-browser.cjs. The Edge Worker regression
exercises the five corner styles, signed distances, plane inference, a closed
inset, a collapsed circle and restoration of a three-input graph.

## 2026-11-26 — Shared runtime validation

The eight installed packages expose 733 node definitions and 662 compiled solvers.
In `NodeWASM/nodec_native.cpp`, unary item inputs preserve empty branches and
report rejected parameter casts with the branch path and item index. Other items
in the same branch continue through SolveInstance. The editor adapter
(`public/editor/src/pandaui-wasm-packages.js`) preserves KUKA parameter defaults
and publishes an empty native output map as an empty tree.

The Edge regression covered all eight registrations, reuse of the loaded kernel,
569 native factory and port checks, KUKA graph execution and restoration, and
Length with mixed inputs, empty branches, cancellation and recovery.

## 2026-11-25 — All node packages share the NodeWASM runtime

NodeWASM is the single browser bridge. All eight packages link their compiled
SolveInstance implementations to one NodeC geometry library and one shared
NodeBase Emscripten archive. The bridge retains both native.solve and kuka.solve
entry points, KUKA resource loading and component previews. Package WASMs contain
registration metadata only; they do not duplicate the geometry or node framework.
One package Worker owns one computation Worker and one NodeC module instance.
Independent import/meshing Workers still have separate memory; raw native pointers
must not be passed between them.

The build discovers all seven geometry/math registries plus KUKA, links their
component libraries, then regenerates all package binaries/manifests. Current
NodeBase IO/Kernel sources are compiled with dependency tracking by default, so
framework ABI and data-tree changes cannot silently use an older archive. The
build accepts -NodeBaseLibrary for an explicitly selected compatible Emscripten
archive. Existing algorithm gaps,
including Loft's missing dependency, remain explicitly unavailable.

Changed source-only files: NodeWASM/CMakeLists.txt and nodec_native.cpp,
scripts/build-native-node-bindings.cjs and build-nodec-wasm.ps1. Browser artifacts:
NodeC.js/WASM, eight package manifests/binaries, package index/NOTICE, and the
browser regression test. The eight-package index is enabled only with the
matching runtime. No native source or build archive is exported.

## 2026-11-25 — Enable NodeCurveC

The active browser packages now include NodeCurveC alongside the NodeC/NodeBase
base runtime. The activation index contains only nodecurvec/manifest.json; the
other node packages remain deferred. NodeCurveC publishes 123 definitions:
117 current registered C++ components execute through native.solve, and six
removed definitions remain explicitly unavailable for saved-graph compatibility.
Length uses the same NodeBase component framework as the other curve nodes.
Legacy curve.length packets are routed to that registered Length component.

The package's NodeCurveC.wasm contains the verified catalog ABI; actual solver
code is linked into the shared NodeC.wasm heap. The editor menu path starts with
Geometry / Curves / WASM. Graph save/restore, Worker execution, branch paths,
cancellation and restart were verified in Edge. All 117 factories and port
contracts were checked; numerical checks cover line/circle lengths, endpoints
and curve evaluation. This does not certify every algorithm/input combination.

The build script regenerates only NodeCurveC factories and its catalog. It also
includes the MIT notice for the native transport's nlohmann/json dependency in
public/nodec/licenses/nlohmann-json.txt. Native sources and development tests
remain in the development tree; browser artifacts follow selective export.

## 2026-11-25 — Start with NodeC and NodeBase

The current browser build includes NodeC geometry and the portable NodeBase
framework in one `NodeC.js` / `NodeC.wasm` pair. `NodeWASM` owns the copied
Bindings sources and links the NodeC core; the geometry algorithms stay in NodeC.
The NodeBase JavaScript entry points use the `nodebase` prefix on that module.
Document and component handles belong to the module instance that created them.
Release component handles before releasing their document; do not reuse released
handles or transfer them to another Worker. Number output reads return a number
on success and `null` on failure; `nodebaseLastError()` supplies the error text.

`public/nodec/packages/index.json` currently has an empty `packages` list.
NodeC and NodeBase are provided by the base runtime, so they do not need catalog
package entries. NodeCurveC, NodePointC, NodeMeshC, NodeSurfaceC, NodeMathC,
NodeXformC, NodeTriangleC and KukaNodeC are deferred. Their existing files remain
available for later integration, but startup does not load their manifests.
Catalog generation preserves this activation list. Add a package's manifest to
the list after its solver is compiled, connected and verified.

`scripts/build-nodec-wasm.ps1` builds only NodeWASM and no longer invokes the
other packages' binding generators or catalog builds. Its default build directory
is `.runtime-builds/nodewasm32`; frontend runtime output remains `public/nodec`.

## 2026-11-22 — Stop restoring backend nodes from the historical offline catalog

Backend node discovery now uses only the current server catalog. Offline mode
sends an empty backend catalog; it does not load local-node-catalog.json. That
historical file is retained for compatibility tests, not startup discovery.
Browser JS/WASM registrations remain independent of backend library discovery.

Catalog replacement removes absent types from menus/search and blocks execution
of their existing graph instances without deleting the graph. Reinstalling a
library restores availability. An empty catalog also removes the empty catalog
plugin entry. The backend's regular catalog no longer appends built-in reflection
definitions, and its external scan ignores assemblies outside the configured
Libraries directory or whose backing file has been removed.

Changed frontend files: src/composables/useNodePlugins.js,
public/editor/src/pandaui-plugins.js and scripts/test-node-packages-browser.cjs.
Source-only backend files: Program.cs and NodeCatalogRuntime.cs under
server/node-adapter; source-only startup regression: test-local-node-startup.cjs.
Validation includes empty/offline/stale-response startup tests, actual NodeAdapter
output with the empty Libraries directory, browser removal/reinstall tests and
the main application with zero legacy catalog types and eight WASM packages.

## 2026-11-22 — Rebuild and connect all eight packages in the main frontend

The main PandaUI editor now dispatches the current compiled solvers from all
eight packages. Preview is unchanged. Package WASMs register nodes; their real
C++ `SolveInstance` implementations execute in the matching shared NodeC.wasm.
Deploy NodeC.js/WASM, the package manifests/binaries and the protocol together.

| Package | Catalog definitions | Compiled solvers |
| --- | ---: | ---: |
| NodeCurveC | 123 | 117 |
| NodePointC | 97 | 80 |
| NodeMeshC | 18 | 12 |
| NodeSurfaceC | 139 | 133 |
| NodeMathC | 178 | 147 |
| NodeXformC | 57 | 56 |
| NodeTriangleC | 18 | 18 |
| KukaNodeC | 103 | 93 |
| Total | 733 | 662 |

Source registries drive generated factories and CMake source lists for each
package. Component names are scoped per library to avoid collisions; framework
types remain shared. Existing GUIDs/category paths and removed legacy entries
are retained for graph compatibility. These legacy entries remain unavailable.
Loft is also explicitly unavailable: its native OCCT mathematics dependency is
not included in this WASM target. A compiled solver is not a claim that its
existing algorithm implements every original feature.

Typed transport supports surfaces, Breps, boxes, circles/arcs and serializable
native-value recipes for other framework types. Generic input ports wrap basic
values in their actual native Goo types. Geometry queries live in the existing
on_curve.cpp, on_surface.cpp, on_mesh.cpp and on_brep.cpp modules and compile for
native and browser targets. Brep containment uses tessellated ray classification;
surface inversion uses numerical search. Curved boundaries are approximate.
The WASM Brep merge path uses the existing Append fallback, which preserves
separate topology and does not stitch coincident edges. Display-only and dynamic
port limitations of existing solvers are not resolved by compiling them.

Changed browser files: NodeC.js/WASM, NodePackageProtocol.mjs, all eight package
manifests/registration binaries, index/NOTICE, package tests and the new
test-native-node-solvers.cjs. Source-only changes: native binding generator,
support dependency map, package/WASM build scripts, NodeC CMake/transport, native
geometry modules/ABI headers/project configuration, and portability fixes in
Curve/Surface helpers and Math date nodes. Native source stays in PandaUI.

Validation passed: native geometry Release/x64 and NodeC WASM builds; all 568
non-Length `native.solve` factories/port contracts across the seven geometry/math
packages; numerical curve endpoints/closure, mesh area/closest point, surface
projection, Brep containment, box corners, translation, triangulation and complex
value serialization. Package ABI, Point, Length, KUKA, slider and graph-restoration
regressions pass. Real Edge Workers pass in both source and standalone export.
The actual main application on localhost:9000 loads eight packages/662 solvers
and computes Move([1,2,3], [5,6,7]) = [6,8,10]. Source and standalone production
builds pass; standalone release check passes (479 candidate files). Sync tests:
14 passed and one host symlink-capability test skipped. Changes are synchronized
locally, with no GitHub push and no changes to Preview.

## 2026-11-21 — Build all current NodePointC registrations automatically

The current `RegisterPointNodes.cpp` registers 80 `Node_*` classes. Their real
`SolveInstance` implementations now compile into the shared NodeC runtime and
dispatch through `native.solve`. The package retains 17 removed definitions as
unavailable compatibility entries (97 definitions total). Existing GUIDs and
category-based editor type IDs are preserved. Other packages are not regenerated
by this focused build.

The development build discovers registered headers/classes and GUIDs, generates
the CMake source list and explicit C++ factories, builds the runtime, then
generates the matching NodePointC catalog and registration WASM. Adding a node
to the registry no longer requires editing the browser's factory, CMake source
list or protocol GUID allowlist. The standalone curve-Length bridge is also
located by stable GUID, so source/class renames do not break package builds.
Compilation remains necessary; metadata discovery does not validate an algorithm.

The transport now accepts native lines, encoded surfaces/Breps, rectangles, boxes,
intervals, colours, geographic coordinates and dates alongside existing types.
Shared curve closest-parameter search, plane fitting, intersections and solar
direction stay in the existing native geometry modules. Closest-parameter search
uses sampled span minima and bounded refinement; it is a numerical approximation.

Square and Rectangular grid nodes now write rectangle cells to Cells and corner
points to Points; their previous output wiring incorrectly put points in Cells
and left Points empty. Line transport follows the destination port type, so
curve ports receive a line curve and line ports retain a native line.
Generic geometry inputs are unwrapped before native type dispatch, including
surface population, rectangle population and Pull Point geometry lists.

Existing solver limitations are retained and reported: Cloud Display, Dot
Display, Vector Display and Vector Display Ex validate inputs but do not yet
produce viewport previews. Populate Geometry does not support every Brep type
or trimmed region; Divide Distance currently uses arc length, not chord-distance
intersection. This build does not claim to change those algorithms.

Browser changes: NodePackageProtocol.mjs, NodePackageExecution.js,
pandaui-wasm-packages.js, NodeC.js/wasm, the NodePointC package and package tests.
Native/build-only changes: CMake, nodec_kuka.cpp, nodec_edges.cpp, the existing
on_curve/on_plane/on_intersect/on_geometry modules, the native project file,
build-point-node-bindings.cjs, build-kuka-node-bindings.cjs,
build-node-packages.cjs, build-nodec-wasm.ps1, the two grid node sources, Node_PullPoint.cpp and NodePointC_NodeHelpers.h.
Native sources/build tooling are not copied to the frontend export.

Validation passed: NodePointC Release/x64 and shared geometry native builds;
all 80 factory/port contracts and numerical point, vector, plane, intersection,
grid, curve, surface, population and projection cases; real browser Worker calls,
connected graphs, restoration, sliders, KUKA and Length/Divide regressions.
Source and standalone frontend production builds pass, as does the standalone
release check (478 candidate files). Port 9000 returns HTTP 200 with 80 executable
NodePointC entries. Served NodeC.js/WASM hashes match source, production output
and the frontend export. Production static assets were refreshed with the final
runtime after its parallel build. The solver limitations listed above remain.

## 2026-11-21 — Connect Divide By Deviation and replace Pending labels

NodePointC's `6e9c0577-ae4a-4b21-8880-0ec3daf3eb4d` now dispatches through
`native.solve` to its actual C++ `SolveInstance`, compiled into NodeC.wasm.
Points, tangents, parameters and deviations use the existing typed data-tree
transport. The shared implementation in `NODE_EDITOR_C/on_curve.cpp` now builds
for both native and WASM: adaptive speed integration and bracketed inversion
replace the unavailable host inverse-length API. The current algorithm divides
by equal arc length and estimates each segment's chord deviation; it does not
redistribute segments to equalize their deviations. The existing count bound is
checked before component output allocation.

The eight package catalogs contain 733 definitions: 95 have connected compiled
solvers, and 638 report **Unavailable** with a reason. No catalog or menu advertises
Pending. A source `SolveInstance` declaration alone does not prove browser
execution support. Four legacy registrations whose source files are absent keep
their published GUIDs, disabled, to preserve saved-graph compatibility.

Changed browser files: NodePackageProtocol.mjs, NodePackage.worker.mjs,
NodePackageExecution.js, pandaui-wasm-packages.js, GraphCanvas.js, NodeC.js,
NodeC.wasm and regenerated package binaries/manifests. Package unit and browser
tests cover numerical results, branches, invalid inputs and repeated editor
execution. Native build changes are confined to the existing shared curve module,
division component, NodeC CMake/bridge and package-generation script; these
sources remain in the development project and are not exported.

Validation: NodeC WASM build, native division-component compilation and native
on_curve.cpp compilation passed. Line, circle sagitta, non-uniform NURBS arc-length,
tree/error tests, browser Worker/editor execution, KUKA and NodeC regressions
passed. The full native DLL link is blocked by an existing duplicate
`ON_SubD_IsSubDFriendlySurface` definition in on_surface/on_subd; no backend DLL
was deployed. Development and standalone frontend production builds passed;
the standalone release check passed (478 candidate files). The server on port
9000 serves the rebuilt WASM, verified against the source artifact's SHA-256.

## 2026-11-20 — Restore Core L native display implementation

Restored the missing `PRC_NativeDisplay` method and its call after MinimalRender
in the current Core L source. Restored the curve-tree output registration and
preview reset at solve start. Core L follows the reference contract described
below: path curves at `{2}`, per-part override colors, separate axis/wire preview.

## 2026-11-20 — Core L minimal render and native display contract

Core L now calls the shared `AuxMethods::PRC_MinimalRender`, followed by
`PRC_NativeDisplay`. Minimal render partitions static/dynamic toolpaths, retains
mesh-local vertices with their poses, collects frames and blends overrides at
0.45. The mxA adapter delegates to the same core implementation.

The supplied managed Core L has a distinct output contract: Robot Geometry is
the path-curve tree at `{2}`; Colors contains one override color per robot/tool
part, with black when absent. Its Meshes argument is unused. Axes and colored
path wires are component previews, separate from output data. The browser bridge
now transports these previews and clears them on recompute/removal. This replaces
the earlier Core-style mesh/material output implementation described below.

Native Release x64 and WASM builds passed, along with minimal-render contract
tests, real-resource solver checks, browser output/preview tests and 48 managed
AG matrix parity cases. The existing portable library has one mesh channel;
the managed high/low-resolution switch is not supported by that data model.

## 2026-11-20 — Core L geometry and colors

Historical implementation, superseded by the minimal-render contract above.

Core L previously populated only Transforms, Robot and Tool Transforms. It now
also returns posed robot/tool meshes on Robot Geometry (port 0) and matching
colors on Colors (port 2), using the same visualization pipeline as Core.
The existing flat geometry output contract and transform indices are preserved.
Collision diagnostics remain solver messages; this change does not suppress them.

## 2026-11-20 — Core L calibrated transform parity

Core L now uses the same native plane-scale overload as the managed reference
for its calibrated linkage transform. The previous generic matrix construction
scaled a different local axis, changing the third calibrated transform. The
other two transforms, output order and unsupported-robot Unset values are intact.

Validation: 48 matched-input managed/WASM cases passed, with maximum matrix-entry
error of 2.85e-14; native Release x64 and WASM builds and KUKA solver regressions
passed. Native implementation and the managed comparison harness stay in the
development project; only the browser runtime and this note are exported.

## 2026-11-20 — Coalesce continuous input every 30 ms

Slider, Inner Slider, H.Slider, numeric and knob input, canvas widget edits,
and node mouse-move/wheel invalidations now share a 30 ms calculation window.
The scheduler retains only the latest pending update per node, batches all dirty
inputs before downstream execution, and lets active async work complete. Slow
solvers therefore do not accumulate every intermediate pointer position.
Continuous dragging still calculates periodically; releasing commits history
without bypassing the trailing update. Stop/undo/document replacement cancels
pending interaction waits; resume uses current UI values. This supersedes the
2026-11-19 FIFO policy below. UI pointer motion and camera drawing remain responsive;
discrete button actions retain their event semantics.

Changed runtime files: GraphDocument.js, SolutionScheduler.js, GraphCanvas.js and
WidgetControls.js. Runtime tests cover coalescing, shared downstream inputs,
interval spacing, final values, active work and stop/resume; browser tests run all
three slider variants, number and knob through compiled KUKA AXIS -> Extract.

## 2026-11-20 — Native geometry NodeBase rebuild

The browser runtime is rebuilt from the current NodeC and portable NodeBase
sources. Geometry Goo types now expose native OpenNURBS values. KUKA's plane
conversion and Core L transform composition, custom robot/external-axis defaults,
three-point plane output, and the Worker JSON bridge use the native interfaces.
Browser geometry payloads and package registration IDs keep their existing
formats. The eight package catalogs are regenerated from current registrations.

Exported artifacts are `public/nodec/NodeC.js`, `public/nodec/NodeC.wasm`, any
changed files under `public/nodec/packages/`, and this public build record.
Native source and native libraries remain in the development project.

The rebuilt package binaries/manifests and license files are byte-identical to
their previous versions; only NodeC.js and NodeC.wasm changed among the browser
runtime artifacts. Both the development frontend and standalone export have
fresh `dist/spa` production builds containing this runtime.

Validation: KukaNodeC Release x64 and NodeC WASM builds passed; package ABI checks
passed for 8 packages / 733 definitions; NodeC geometry/3DM/transfer checks,
KUKA solving (including 39 robot definitions), browser Worker checks, and the
standalone frontend unit and browser package tests passed. An initial standalone
browser run reported clipped progress-widget fields while production builds were
running; a rerun after the builds passed without any widget changes.

Both production builds contain the exact rebuilt WASM bytes and identical
minified JavaScript loaders. The production loader's geometry and KUKA entry
points were checked. The standalone release check passed, including export
hashes and required runtime/license files.

## 2026-11-20 — Real KUKA mesh resources

The browser adapter no longer creates placeholder mesh collections. A factory
requests its named resource; the Worker fetches
`/editor/plugins/data/kuka-resources/<resource-name>.json`, registers it in
NodeC, and retries the dependency recipe. This uses static files, not the geometry
backend. Existing part order, placement planes, colors, robot dimensions and
joint limits are retained. Core emits robot and tool mesh previews together.

The original development project stages 57 available robot/tool/external-axis
resources (about 19 MB total). The source model payloads stay in the excluded
asset directory and are **not copied into the standalone frontend export**.
A standalone deployment must supply its own authorized resource files at the
same URLs. Missing files fail with the resource name and URL; they never become
empty robot geometry. No asset contents are embedded in NodeC.wasm or this guide.

Resources use the native mesh-collection JSON contract: an ordered array of
parts with `name`, `position` (Origin/XAxis/YAxis), and `lowresmeshes` containing
parallel vertex, normal and quad/triangle face-index arrays plus RGBA color.
Registration validates part count, array lengths, coordinates and index bounds
before the legacy decoder can skip invalid entries. An empty part retains its
slot and reports partial geometry; associated collision analysis stays empty.

The native cache holds validated resource text, with a 32 MiB LRU budget and an
8 MiB per-resource limit. Repeated solves do not re-download registered files.
Worker reset/cancellation releases the cache; the next solve reloads through
normal HTTP caching/revalidation. Geometry remains request-owned and is released
after solving. `nodecClearKukaMeshResources()` explicitly clears registrations.

Real mesh availability does not enable the native `checkallcolls` option. Its
existing default is off; browser path-wide collision outputs stay empty and a
remark explains this, rather than interpreting default zeros as tested clearance.
This update connects resource data; it does not add desktop collision settings.

Portable tests generate owned tetrahedron resources. Add `--real-resources` to
`scripts/test-kuka-nodec.cjs` or `scripts/test-node-packages-browser.cjs` to test
the locally staged model data. Neither test script contains model payloads.

Validation passed: all 57 locally staged resource files, all 39 robot factories,
R2700's 13 robot meshes plus spindle and corresponding colors, invalid/missing
resource recovery, partial-resource handling, browser Worker restart/graph
restore, both production builds, and the standalone release check.

## 2026-11-20 — KukaNodeC rebuild

- Rebuilt the Release x64 native static library and browser solver runtime from
  current sources. Regenerated package catalogs: 103 KUKA entries, 93 executable.
- Updated `public/nodec/NodeC.js` and `NodeC.wasm`. The regenerated KukaNodeC
  package binary/manifest and package index are byte-identical to their previous
  contents. No geometry or solver implementation was edited for this rebuild.
- Updated `scripts/test-kuka-nodec.cjs` to check the current native Core L
  contract: KR3 retains three Unset auxiliary-transform slots; calibrated R2700
  emits ten finite affine transforms. Matrix inversion roundoff uses a 1e-12
  tolerance rather than exact floating-point equality.
- Validation: native build (zero errors; existing compiler warnings), WASM
  build, package ABI checks, direct compiled solver tests including all 39 robot
  definitions, and browser editor/Worker/graph-restore tests passed.
- Only browser runtime artifacts, regression tests and this public record are
  eligible for frontend export; the native library and generated binding sources
  remain in the original project.

Implemented 2026-11-16; expanded 2026-11-19. The editor discovers eight local packages without a
backend, validates and instantiates their binaries in a module Worker, and adds
their nodes to Add Node and the existing Plugins node. Package enable/disable
uses the existing plugin settings. Existing native/adapter nodes remain separate.

## Add Node organization

The Add Node menu now uses functional display paths independently of registered
type identifiers. Root order is Panels, Parameters, Data, Math, Geometry,
Transform, Display, Render, Robotics, Scripting, AI, then Extensions when custom
packages are present. Empty categories are omitted. Labels use consistent English
capitalization; AI, UV, NURBS, SubD and WASM retain their standard spelling.

| Previous paths | Menu location |
| --- | --- |
| `display`, `Display` | Display |
| `input`, `Input`, `widget` | Parameters / Input |
| `Params` | Parameters |
| `math`, `Maths`; `math3d`; `logic` | Math; Math / 3D; Math / Logic |
| `transform`, `Transform` | Transform |
| `basic`, `convert`, `list`, `Sets`, `string`, `pandaui` | Data / Basic, Conversion, Lists, Sets, Text, Trees |
| `Curve`, `Surface`, `Mesh`, `Vector`, `Intersect`, `MNurbs` | Geometry / Curves, Surfaces, Meshes, Vectors, Intersection, SubD |
| `NodeC/Edit` | Geometry / Control Points |
| `robot`, `KUKA\|prc` | Robotics |
| `graph`, `events`, `Mantis` | Scripting / Graph, Events, Mantis |
| Unknown plugin categories | Extensions / plugin name |

WASM packages appear under the matching function with a WASM submenu: for
example **Geometry / Curves / WASM / Analysis / Closed · Pending**, or
**Math / WASM** and **Transform / WASM**. KukaNodeC appears under
**Robotics / KUKA / WASM**, and NodeMeshC under **Geometry / Meshes / WASM**.
Package enable/disable remains in the
Plugins node. Menus and search results use the same paths and category colors.
Original identifiers are still searchable and available as hover text.

This changes presentation only: registered type strings, GUIDs, saved graphs,
execution routing and node algorithms are unchanged. Source:
`public/editor/src/PandaUI/GraphCanvas.js`. Regression coverage in
`scripts/test-editor-pandaui-runtime.js` and `scripts/test-node-packages-browser.cjs`
checks mixed-case category merging, actual menu selection, searchable WASM
locations, pending labels, stable type identifiers and graph round trips.

| Source project | Registered nodes |
| --- | ---: |
| NodeCurveC | 123 |
| NodePointC | 97 |
| NodeMeshC | 18 |
| NodeSurfaceC | 139 |
| NodeMathC | 178 |
| NodeXformC | 57 |
| NodeTriangleC | 18 |
| KukaNodeC | 103 |
| Total | 733 |

## Scope and honest execution status

Of the **733 registered nodes, 94 dispatch to compiled C++ solvers**: Length in
NodeCurveC and 93 KukaNodeC components. The other **639 remain pending**. This is
solver coverage, not a claim that all desktop interfaces/resources are available.
Find Length at **Geometry / Curves / WASM / Analysis / Length**. Connect a
Curve parameter or a curve-producing node to its Curve input. Length is reported
in the curve's model units. The original `Component_Length::SolveInstance()` is
compiled into NodeC.wasm and invoked in a worker, without a backend request.

Supported inputs are inline lines, polylines and circles, encoded NodeC curves
(including rational/multi-span NURBS), and resolvable whole-curve references from
open local geometry documents. Placement transforms are applied before measuring.
Brep edge references and remote-only geometry references are not supported by
this adapter and report an error; display polylines are never substituted for
missing original geometry. Data-tree paths and item order are preserved. Invalid
items yield null with a path/item error; absent input clears old output.

Length uses a minimal item-access adapter. KUKA uses the portable C++ NodeBase
parameter/data-access framework, including native defaults and item/list/tree
matching. Existing frontend native/adapter nodes remain separate.

The generator reads each project's explicit `Node_ComponentNameRegistrar` list,
then extracts its existing constructor, GUID and input/output declarations.
Unrecognized parameter code stops the build instead of silently losing ports.
Unregistered classes and utility libraries are not advertised as usable nodes.
Each package binary embeds its complete manifest; loading checks all fields
against the external JSON. These checks detect mismatch, not publisher authenticity.
Only install packages supplied by a trusted project/deployment maintainer.

KukaNodeC retains its typed command/robot/tool ports, item/list/tree access,
adjacent string descriptions, native default expressions and optional flags.
Default expressions remain inert metadata in JavaScript. At execution time,
missing KUKA inputs load the defaults registered by the original C++ component.
The original portable KUKA solvers and their kinematics/code generation are linked
into NodeC.wasm. Find these nodes under **Robotics / KUKA / WASM**.

For example, connect AXIS MOVE, a robot definition and SPINDLE to Core's Commands,
Robot and Tool inputs; connect its Analysis output to ANALYSIS. Joint arrays,
paths and KRL text are returned locally. Use Custom Tool: Plane to supply a mesh,
tool number and tool plane. Geometry inputs require actual local mesh/curve data;
display-only remote objects and Brep subobject references are not substituted.

Limits:

- Robot/tool meshes load on demand from deployment-owned static resources (see
  above). Missing or malformed resources fail explicitly. Incomplete resources
  preserve part slots and suppress collision analysis. Custom Tool: Plane accepts
  actual user-supplied mesh geometry alongside the loaded robot meshes.
- Desktop property dialogs are not ported. Components use their existing defaults.
  Custom Tool requires its desktop property dialog and reports that requirement;
  use the input-driven Custom Tool: Plane instead. Custom Robot geometry-group
  payloads are not supported by this transport.
- Ten entries remain pending: Sunrise communication, mxA setup/display, playback,
  internal robot export, mesh library export, and four path-based program importers
  (3DP, Fusion NC, generic NC, KRL). Their messages identify the missing browser
  adapter. No raw UDP connection or silent filesystem write is attempted.
- Browser Core returns KRL through Analysis, with analysis/code streaming enabled
  and disk writes disabled. Desktop save-folder behavior is unchanged.
- Opaque robot/tool/command/analysis values carry a serializable computation recipe,
  never heap pointers. Each request reconstructs its dependency DAG once and frees
  native objects afterward. This survives graph saves/Worker resets, but separate
  downstream requests can repeat upstream computations. Desktop playback speed is
  not promised for long simulations.

NodeMeshC remains the node entry point. NodeMeshDC is the associated base algorithm
library, not a separate frontend node package. Neither that library nor any native
solver is linked into the registration-only NodeMeshC module. An actual computation
port must implement the versioned execution ABI and its required algorithm dependencies.

The node type includes package name, category and GUID, so it does not replace
existing node types. Keep those identifiers stable when implementing a node.

## Files and build

Run in the original PandaUI development directory:

```powershell
node scripts/build-node-packages.cjs
node scripts/test-node-packages.cjs
node scripts/test-kuka-nodec.cjs
node scripts/test-node-packages-browser.cjs
```

The browser test needs Playwright and Microsoft Edge. The package build uses
`.tools/emsdk-main/upstream/bin/clang.exe`, or `PANDA_WASM_CLANG` if specified.
No geometry library, OpenNURBS, NodeBase Windows runtime or third-party plugin
binary is linked into the registration modules. Actual Length and KUKA execution requires rebuilding NodeC.js/NodeC.wasm with
`scripts/build-nodec-wasm.ps1`. The source build compiles the original Length
component and the shared adaptive integration in `NODE_EDITOR_C/on_curve.cpp`.
KUKA's generated explicit GUID factory compiles the selected original components
with the portable NodeBase/KukaCore dependencies. Configure `NODEBASE_SOURCE` and
`KUKACORE_SOURCE` in the source build when those dependency locations differ.
Native build sources and dependencies are not part of the standalone export.
The shared registration ABI source is `NodeBase/wasm/NodePackage.c`; generated
metadata build inputs stay in `.runtime-builds/node-packages`.

Runtime layout:

```text
public/nodec/packages/index.json
public/nodec/packages/nodecurvec/manifest.json
public/nodec/packages/nodecurvec/NodeCurveC.wasm
...one directory for each package...
```

The index contains `{ "schemaVersion": 1, "packages": ["./nodecurvec/manifest.json"] }`.
Each manifest has `schemaVersion`, `abiVersion`, `id`, `name`, `version`, `stage`,
`module`, and `nodes`. Node entries contain a stable GUID, name, nickname,
description, category, execution status and typed input/output arrays with
`item`, `list` or `tree` access.

To deploy another compatible package, place its manifest and WASM in the same
directory, and add the manifest's relative URL to the index. Browsers cannot
enumerate arbitrary server directories: an index is required. A random `.wasm`
or Windows DLL cannot be recognized as a node package just from its extension.
Refresh the editor after deployment; development tools can also call
`await PandaUIWasmPackages.reload()` in the editor frame. A package version change
with the same id requires a refresh; live replacement is rejected to preserve
graphs and loaded module identity. A missing/broken package does not stop others.

## Load ABI version 1

| WASM export | Contract |
| --- | --- |
| `memory` | Module-local linear memory; not shared with NodeC |
| `panda_abi_version()` | Returns 1 |
| `panda_manifest_ptr()` | UTF-8 manifest byte offset |
| `panda_manifest_size()` | Manifest length, excluding NUL |
| `panda_node_count()` | Number of nodes in manifest order |
| `panda_solve(index)` | Returns 1 (pending), or -1 (invalid index) |

ABI v1 accepts no host imports and remains registration-only. NodeCurveC and
KukaNodeC use **ABI v2 / hybrid**: `panda_solve(index)` returns **2** for each
explicitly compiled solver, requesting dispatch to NodeC; this code is not a
success result. Other nodes return 1, and invalid indices return -1. ABI v2 also
rejects host imports. The embedded manifest and external manifest must match.

The version-1 execution request is `{version:1, operation:'curve.length', inputs}`.
Each input is a wire data tree (`path0: ['{0}', [values]]`). Geometry crosses worker
boundaries as primitives or encoded archives, never C++ pointers. The result has
`status: 'completed'`, output trees and runtime messages. NodePackageExecution.js
only validates/converts inputs, calls the compiled solver and releases geometry.
The numerical integration is shared with the Windows node in `on_curve.cpp`.
KUKA uses `{version:1, operation:'kuka.solve', nodeId, inputs}`. Each input is either
a wire tree or null (use native default). Geometry is encoded before crossing the
boundary. Invalid dependencies and unsupported types produce explicit errors.

One package worker holds the registration modules. Its nested NodeC worker starts
only when an implemented node runs. Kernel jobs are serialized, so cancellation
of one running job cannot cancel another queued node. Cancellation terminates the
kernel worker; queued jobs can restart it. The editor checks execution generation
before publishing. Scene archive requests have cancellation and a deadline.
Native objects/transforms are released in finally blocks. Page exit terminates
the package worker and descendants. This does instantiate a worker-local geometry
heap when computing; it does not share the document importer heap.

Discovery retains same-origin URLs, three concurrent package loads, a 16 MiB
registration-package limit, manifest checks, timeouts and worker recovery.
File-import limits are unrelated. True Emscripten side-module linking and a general
replacement of the editor-wide scheduling framework are not implemented by this change.

## Change and verification record

### 2026-11-19 — Preserve slider steps during asynchronous computation

Historical behavior; superseded by the 2026-11-20 30 ms input coalescing above.

- Slider, Inner Slider and H.Slider now capture every normalized value change and
  run their downstream graph in FIFO order. Multiple changes within one animation
  frame are retained. A repeated unchanged value does not create another solve.
- An active calculation reads its captured slider value while the control follows
  the pointer. Later slider input does not cancel that calculation. Slow solvers
  can accumulate pending steps; mouse release records history without dropping
  them. Stop/undo/document replacement cancel obsolete queued work; resuming uses
  the latest control value.
- Changed GraphDocument/SolutionScheduler, NativeNodes, InterfaceNodes,
  WidgetControls and GraphCanvas. No native solver or WASM rebuild is required.
- Runtime and graph-operation regressions pass. Edge tests send rapid and reverse
  input events through each slider and the compiled AXIS -> Extract chain, checking
  every result, ordering, no active cancellation, history commit and queue cleanup.
  Runtime coverage also checks explicit stop/resume and canvas slider interaction.

### 2026-11-19 — KUKA compiled frontend execution

- Linked 93 original KUKA component solvers to the portable NodeBase data-access
  framework in NodeC. The ABI2 catalog dispatches through the existing Worker.
- Added typed recipe transport, native defaults, branch matching and owned
  geometry conversion. Fixed truncated numeric/plane/point/string lists and
  Core L's transposed OpenNURBS placement matrices.
- Core returns analysis/KRL text without writing browser-virtual files. Actual
  custom tool meshes reach packed editor preview buffers. Missing factory mesh
  resources produce a warning and no collision-clear result.
- Changed runtime/protocol/editor adapters, scene archive resolver, Watch's
  opaque-value display, native build inputs, package binary and manifest. Native
  sources/build dependencies remain in the original development project.
- Source tests passed: package ABI/manifest validation; 39 robot definitions;
  AXIS/LIN lists, branch paths, Core/Analysis/KRL, Core L matrices, custom tool
  mesh output, JSON round trips and invalid-reference errors. Actual Edge editor
  tests cover connected graphs, typed ports, preview buffers and Worker restart.
  Existing Length, Watch/widget, editor runtime and NodeC geometry regressions pass.
- A production application probe imports a synthetic mesh-only 3DM, resolves its
  original archive and placement through the iframe, and executes Custom Tool:
  Plane. Small mesh display parts are supported without requiring a placement
  wrapper. Control-point editing behavior remains unchanged.
- Source and standalone production builds and standalone browser/solver tests
  pass. The standalone release check passes after selective synchronization.
- Public usage limitations are listed above. The integration does not validate
  generated code for deployment to a physical robot.

### 2026-11-19 — Watch tree display and widget layout

- Length emitted one value correctly, but Watch treated its wire tuple
  `[path, values]` as a generic array. `BaseNodes.js` now renders wire, legacy and
  wrapped trees as labelled branches with item counts; real nulls and empty
  branches stay visible. Branch item indices restart from zero.
- Watch reserves port space, adapts row spacing to font size and keeps a usable
  minimum height when first created.
- `GraphCanvas.js` preserves icon font families. Sketch toolbar ligatures had
  been replaced by the ordinary appearance font, spilling icon names across
  buttons. `plugins/Sketch_Widget.js` now also separates ports, toolbar and pad,
  with matching hit regions and constrained captions.
- `WidgetControls.js` / `css/widget-controls.css` accommodate larger text with
  sufficient field height, uncompressed rows and minimum width/content height
  for the eleven compact widgets. Materials and chat retain scrolling.
- Browser regression in `scripts/test-node-packages-browser.cjs` checks the actual
  Curve -> Length -> Watch chain, real null/empty/legacy/ordinary JSON display,
  all eleven widgets at the maximum font size, icon fonts and hit regions.
  Browser screenshots were reviewed. Source runtime, widget and sketch tests pass.
- Standalone browser/runtime checks and production build passed; the release check
  passed for 474 candidate files after synchronization.
- The two legacy source-only sketch test fixtures were updated for the toolbar's
  new hit positions; portable browser coverage is included in the export.

### 2026-11-19 — Execute NodeCurveC Length

- Replaced the Length placeholder with ABI2 dispatch and real C++ execution.
- Changed the package protocol, loader, worker, editor adapter, NodeC worker and
  new JS transport adapter; rebuilt NodeCurveC.wasm and NodeC.js/NodeC.wasm.
- Added whole-curve archive resolution in DisplayPipeline/useEditorBridge.
- Moved native integration into on_curve.cpp; added a minimal NodeBase WASM data
  adapter and compiled Component_Length into NodeC. Native C++ remains source-only.
- Removed an unused missing Node_GenericObject header from the native Make2D
  placeholder to unblock NodeCurveC compilation; its behavior is unchanged.
- Package ABI tests and Edge browser tests pass: actual C++ line/polyline/circle,
  encoded quadratic and multi-span NURBS, scaled placements, path/empty-branch
  preservation, invalid items, no-input clearing, cancellation and stale results.
- Production browser fixture: imported a generated 3DM curve, scaled it by two,
  resolved its original archive through the scene/iframe bridge and obtained 10
  for the original 5-unit line, with no runtime errors or backend geometry call.
- Native NodeCurveC library, Node_editor_C DLL and NodeC WASM builds pass.
- Source and standalone production builds passed; standalone release check passed
  (474 candidate files). Runtime changes were selectively synced locally; native
  sources remain excluded. No GitHub push was performed.

### 2026-11-19 — KukaNodeC registration and NodeMeshC verification

- Extended source-only `scripts/build-node-packages.cjs` with KukaNodeC, comment-safe
  metadata parsing, concatenated strings, typed parameter helpers, default-expression
  metadata and guarded optional flags. Unknown parameter logic still stops the build.
- Generated `public/nodec/packages/kukanodec/manifest.json` and `KukaNodeC.wasm`;
  updated the package index and added the Robotics/KUKA menu mapping in GraphCanvas.
- Rebuilt and compared all seven existing packages: their manifests and WASM bytes
  are unchanged. NodeMeshC still contains all 18 current registered definitions.
- Expanded package and browser tests to verify all 733 pending entries, KUKA core
  ports/custom types/defaults/optional flags, both requested packages' menu placement,
  actual Worker loading, warning states, graph restoration and no backend requests.
- Native Windows projects and geometry algorithms are unchanged; no native rebuild
  is required. Source generator and C++ projects remain outside the frontend export.
- ABI tests and actual Edge editor/Worker tests passed in both source and export.
  Source and standalone production builds passed; the standalone editor-runtime
  regression and release check passed (473 candidate files). Frontend-only README,
  user guide and release notes now state the eight-package / 733-node count.
  Shared files were selectively synchronized; no GitHub push was performed.

### Curve contract corrections (2026-11-26)

- Restored 71 missing input defaults across 37 curve components and 15 optional
  input declarations. Curve execution now keeps the native required-input rules
  and component messages instead of making every input optional.
- Offset Loose and Offset Loose 3D use the shared native control-polygon
  implementations, preserve NURBS weights and degree, and retain the original
  failure messages and fallback curves. General Offset on smooth noncircular
  curves still uses approximation and has not been accepted as full kernel parity.
- Corrected stack-curve ownership in eight solver paths, Circle output typing,
  and Line SDL direction normalization. Twenty-three selected numerical cases
  passed in Node and an actual Edge Worker; native ABI and NodeBase tests passed.
- These checks establish the listed behavior only. Registration and matching
  names do not establish functional parity for every curve component.

### Initial registration integration

- Added source-side build tooling and registration ABI adapter; generated seven
  browser packages directly from the existing project registrations.
- Added `NodePackageProtocol.mjs`, `NodePackageLoader.mjs`, and
  `NodePackage.worker.mjs` for validation, bounded discovery and worker lifecycle.
- Added `pandaui-wasm-packages.js`; integrated editor boot, plugin state events,
  graph restoration and scheduler-owned warning states.
- Tests verify all 630 WASM pending entries, invalid indices, schema/ABI and
  manifest mismatch, duplicate GUID rejection, URL restrictions, cancellation,
  deadlines, and cleanup. Browser tests use actual Edge, Worker and editor:
  auto-discovery, searchable registrations, ports, pending warnings, graph
  round-trip, enable/disable, repeated load, broken-package isolation and worker
  recovery, with no backend or NodeC geometry-runtime request.
- Export only browser packages, loader/UI files, this documentation and portable
  tests. Native adapter/source build script stay in the development source.
  Synchronization records exact paths and hashes in both frontend changelogs.
- Validation completed in both source and standalone frontend: package ABI tests
  and real Edge editor/Worker tests pass; `npm run build` passes in both projects;
  standalone `npm run check:release` passes. Sync tooling tests: 14 passed, one
  filesystem-symlink capability test skipped by the host. Existing standalone
  editor HTML customization is preserved. No native geometry algorithms or
  Windows node projects were changed; native project rebuild is not required.
