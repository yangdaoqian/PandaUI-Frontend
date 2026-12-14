# Parameter types, casting and stored values

The node editor follows Grasshopper's parameter model: every port declares a
data type, a wire may change that type through a defined conversion, an input
may hold a value of its own while disconnected, and parameter glyphs make all of
this readable without opening a menu.

## Type keys

`PandaUIKernel.ParamCast.parse(type)` folds Grasshopper/CLR spellings onto the
short keys used for port colours and the node catalog:

| Written as | Key |
| --- | --- |
| `number`, `float`, `double`, `System.Double` | `number` |
| `integer`, `int`, `int32`, `long` | `integer` |
| `boolean`, `bool` | `boolean` |
| `string`, `text`, `str` | `string` |
| `point`, `point3d`, `Rhino.Geometry.Point` | `point` |
| `vector`, `vec3`, `vector3d` | `vector` |
| `plane`, `line`, `circle`, `curve`, `polycurve`, `polyline` | `plane`, `line`, `circle`, `curve` |
| `surface`, `nurbssurface` | `surface` |
| `brep`, `polysurface` | `brep` |
| `mesh`, `meshbase` | `mesh` |
| `geometry`, `geometrybase` | `geometry` |
| `transform`, `matrix`, `xform` | `transform` |
| `color`, `colour`, `rgb` | `color` |
| `0`, `*`, `any`, unset | `generic` |

Alternatives (`number,vec3`) and lists (`[number]`, `number[]`) are preserved.
A `generic` port accepts any type and resolves conversions from the runtime
value.

## Conversions

`ParamCast.canCast(from, to)` decides whether a connection is allowed; the same
matrix is used for the drag preview, the input dropdown and
`PandaUI.isValidConnection`.

Scalar conversions:

- `number` ↔ `integer` (round half up), `number` ↔ `boolean` (`0` false),
  `number`/`integer`/`boolean`/`color` → `string`, `string` → `number`/`integer`/`boolean`.
- `point` ↔ `vector` (three finite coordinates; 2-item arrays gain `z = 0`).
- `array` ↔ `table` (pass-through, the backend owns the semantics).

Geometry conversions are identity pass-throughs only: `line`/`circle` → `curve`,
`surface` → `brep`, and anything geometric → `geometry`. Geometric payloads are
never numerically coerced; a `brep` cannot become a `number`, and dragging that
wire shows a dashed red preview with "No conversion".

### Quick casts

A few structural conversions build a real value of the target kind, so the
wires a Grasshopper user reaches for first simply connect:

| From | To | Result |
| --- | --- | --- |
| `point` | `plane` | world-XY plane whose origin is the point |
| `plane` | `point` | the plane's origin |
| `plane` | `vector` | the plane's normal (`x-axis × y-axis`) |
| `vector` | `plane` | world-XY plane at the origin, oriented by the vector |
| `line` | `point` | the line's midpoint |
| `surface` or single-face `brep` | `interval2d` (Domain²) | U and V parameter intervals of the surface or face, in their original parameterization |

Connect a Surface parameter to Domain² to read its U and V ranges. Divide Domain²
also accepts the surface directly. For a polysurface, pick the individual face
whose domain you need.

`ParamCast.hasQuickCast(from, to)` reports whether a pair has one, and
`ParamCast.quickCast(value, from, to)` performs it. Quick casts read both raw
coordinate arrays and geometry packets (`{ __geo, data }`), and unwrap a
dual-data preview to its first raw value. `ParamCast.cast` uses them
automatically, so a normal wire is enough — no Cast node required.


`ParamCast.cast` converts a value; `ParamCast.coerce` is the graph-read form that
short-circuits identical declarations. Data trees are converted leaf by leaf with
branch paths and previews preserved.

`BaseNode.getInputData` applies the conversion of the *source* output type to the
declared input type on every read, so a `number` output connected to a `string`
input yields `'21'`. With several sources each value is converted before the
values are merged, so mixed-type inputs stay exact.

Types outside the vocabulary (plugin types such as `field`, `location` or a
vendor namespace) keep the historical pass-through behaviour; only the known
geometry families are restricted. This avoids breaking plugins while still
refusing impossible geometry-to-number wires.

## Parameter nodes

`Parameters` holds one node per type plus a Cast node:

- `param/number`, `param/integer`, `param/boolean`, `param/string`, `param/point`,
  `param/vector`, `param/plane`, `param/line`, `param/circle`, `param/rectangle`,
  `param/curve`, `param/surface`, `param/brep`, `param/mesh`, `param/geometry`,
  `param/color`, `param/transform`, `param/generic`.
- `param/cast` converts between two declared types.

A parameter node stores `properties.value` and outputs it without computing;
the node body shows the stored value and the title shows the type name, or an
optional nickname set from the node menu (`setName`). The output port keeps the
type name so wires and tooltips stay explicit. `applyParameterType(type)`
retargets a parameter and keeps a valid stored value.

### Parameter inputs

A parameter node has **exactly one input port** and **one output port**, so the
same node either holds a stored value or passes one wired value through. This
one-in/one-out shape is deliberate: the node has a single output slot, so a
second input could never contribute to the result — it would be a port that
accepts a wire and silently ignores it. That is why there is no "add input"
action.

The port carries the node's declared type; `onExecute` prefers a connected input
and otherwise falls back to the stored value, and the body text turns blue while
a wire drives it. `applyParameterType` retypes the input along with the output.

`ensureInput` runs from the constructor and from `onConfigure`, so it also
repairs old documents: a node saved before inputs existed gains the port, and a
node saved with surplus inputs (from a build that allowed them) is collapsed back
to one. Surplus ports are removed before links are restored, so a saved link that
targeted a removed port is refused by `GraphDocument.connect` rather than being
attached to a port nothing reads.

For the multi-input case, use a component that has several inputs (a WASM node)
or merge the values explicitly — a parameter is a holder/forwarder, not a merge
point.

## Default data

A component can opt into Grasshopper's "default data" by declaring an input with
`{ defaultData: true }`; the WASM package nodes do this for every input. The port
then starts with a usable value for its type instead of "missing input", so a
freshly placed component computes straight away.

| Type | Default |
| --- | --- |
| `number`, `integer` | `1` (not `0`: a radius or count of zero collapses most primitives) |
| `boolean` | `false` |
| `string` | `''` |
| `color` | `'#ffffff'` |
| `point` | `{ __geo: 'panda.point', data: [0,0,0] }` |
| `vector` | `{ __geo: 'panda.vector', data: [1,0,0] }` |
| `plane` | world XY plane at the origin |
| `line` | `(0,0,0)` → `(1,0,0)` |
| `circle` | radius 1 circle on the world XY plane |
| `transform` | identity 4×4 |

Types with no meaningful default (`surface`, `brep`, `mesh`, `curve`, `geometry`)
stay empty rather than pretending a value was supplied. `ParamCast.defaultPortData(type)`
returns the value; `param/<type>` nodes still store `0` for a Number parameter,
so the two defaults are deliberately separate.

Synthesized defaults are marked `port.autoDefault = true`, kept out of the saved
graph, and re-created from the port type on load — only user-set data is
persisted. `setPersistentData` clears the flag. The tooltip reports the
component's own declared default when it has one, and otherwise the synthesized
value, under a `Default` row.


## Stored input values

Each input port carries `persistentData`, serialized with the graph:

```js
port.setPersistentData(value)   // value must be valid for port.type
port.getPersistentData()
port.clearPersistentData()
port.defaultForType()           // built-in default for the declared type
```

A connected input ignores its stored value; disconnecting restores it. Snapshots
deep-copy the value, so editing a live value never mutates history. Values are
validated with `ParamCast.parseText`, `parseListText` and `parseTreeText` before
they are stored.

## Picking geometry from the scene

A geometry parameter gets its value from the 3D scene instead of being typed as
text. The editor is an iframe, so it asks the host and the host owns every scene
coordinate and geometry packet — the editor never guesses a position.

```
editor  ──pandaui-parameter-pick {token, pickType, mode} ──►  host
editor  ◄──pandaui-parameter-picked {token, cancelled, values} ──  host
```

`PandaUI.ParamPick` wraps that exchange:

| Capability | Types |
| --- | --- |
| Pick existing geometry (`mode: 'pick'`) | `point`, `line`, `circle`, `curve`, `surface`, `brep`, `mesh`, `geometry` |
| Draw with the mouse (`mode: 'draw'`) | `point`, `line`, `circle`, `curve`, `rectangle` |

```js
PandaUI.ParamPick.canPick('brep')      // true
PandaUI.ParamPick.canDraw('rectangle') // true
PandaUI.ParamPick.request({ type: 'point', mode: 'draw', nodeId })
  .then(({ cancelled, values }) => { /* values are geometry packets */ })
```

The value dialog shows **Pick from Scene** and **Draw &lt;Type&gt;** whenever the
host can serve them, and the parameter node's own menu repeats both under
*From scene*. Picking closes the editor first so the scene is unobstructed. A
cancelled pick resolves as `{ cancelled: true }` rather than an error, an
impossible type is refused before anything is posted, a reply carrying a stale
token is ignored, and a host that never answers times out. One picked value
becomes the value; several become a list.

### Geometry has no text form

`line`, `circle`, `rectangle`, `curve`, `surface`, `brep`, `mesh` and `geometry`
only exist as scene geometry, so they are **pick-only**:
`ParamCast.canType(type)` is `false` for them and `ParamCast.isPickOnly(type)` is
`true`. Consequences:

- `Set Brep…` and friends are not offered; the menus show `Pick from Scene` /
  `Draw …` instead, and double-clicking a geometry port goes straight to the
  scene. No dialog is created at all.
- `ParamCast.parseText` **refuses** a text value for a pick-only type
  ("Brep values come from the scene. Use Pick or Draw."). Earlier builds fell
  through to `{ ok: true, value: trimmed }`, so typing `hello` into the Brep
  dialog stored the string `hello` as if it were a solid — a silent corruption
  that this now prevents.
- `point`, `plane`, `vector`, `number`, `integer`, `boolean`, `string`, `color`
  and `transform` keep a real text form, so they keep their dialogs and *also*
  offer scene picking where it applies.

`transform` now parses its 16 numbers instead of accepting arbitrary text.

Drawing uses a construction plane (`XY`, `XZ`, `YZ` in the picker's toolbar):

- `point` — one click.
- `line`, `circle`, `rectangle` — two clicks (start/end, centre/edge, two corners).
- `curve` — any number of clicks, closed with **Finish**.

`rectangle` produces `{ __geo: 'panda.rectangle', data: [...plane(9), uMin, uMax, vMin, vMax] }`,
the same layout the WASM builder reads; its label reports the width × height.

## Data-tree access and tree operations

`PandaUIKernel.ParamTree` adds the rest of Grasshopper's parameter model:

| Setting | Values | Effect |
| --- | --- | --- |
| Data access | Always (tree), Item, List, Tree | What the owning node receives |
| Tree operation | None, Flatten, Graft, Simplify | How the tree is reshaped first |

```js
port.setDataAccess('list')     // '', 'item', 'list', 'tree'
port.setTreeOp('graft')        // '', 'flatten', 'graft', 'simplify'
port.describeDataOptions()     // 'Graft · List access'
```

Both default to empty, which leaves the value untouched, so existing graphs and
plugins keep their current behaviour exactly. The tree operation runs first and
data access selects the result: `Item` returns the first value, `List` flattens
the branches, `Tree` keeps the paths. Flatten merges every branch into `{0}`,
Graft appends each item's index to its branch, and Simplify strips the indices
all branches share and merges duplicates.

Both settings serialize per input (`dataAccess`, `treeOp`) and apply to wires and
stored values alike. They are exposed under *Data tree* in the input-port menu.

## Parameter glyphs

`PandaUI.ParamIcons` paints every port as a coloured tile with a symbol: `1.5`
for numbers, a check for booleans, `A` for text, a crosshair for points, an
arrow for vectors, a triangle for planes, a curve for curves, a 3×3 grid for
surfaces, a box for breps and an octahedron for generic geometry. The remaining
node-library types have their own tiles too — interval, interval 2D, rectangle,
box, group, quaternion, path, table, material, texture, field, location, time,
guid, clipping plane and list.

A row of three dots marks a list, a corner dot marks stored data, and a coloured
ring around the input tile reports the active wire conversion (red and dashed
when incompatible).

Ports use tiles whenever `appearance.showPortIcons` is true and the zoom is at
least 0.45; below that the classic dots are drawn. `portIconSize` (8–18 px)
controls the tile size. Parameter nodes also show the type glyph in the title bar.

Type keys without a dedicated painter (`complex`, `culture`, `binding`, `config`,
`display_buffer_marker`, `scene_object`, `subd`) intentionally share the neutral
tile. `scripts/test-param-cast.js` scans every `addInput`/`addOutput` spelling in
`public/editor` and `public/nodec`, so a new node type either gets a painter or
must be listed as a fallback.

## Node output preview and bake

Node geometry output is displayed exactly like imported STEP/3DM geometry:

- The decoded Brep is meshed with a dedicated **preview precision**
  (`PREVIEW_MESH_QUALITY = 0.2`, i.e. tolerance 0.2 / 22.5°), not the document's
  import precision. A preview is transient and rebuilt on every solve, so cost
  matters more than fidelity. Measured on a radius-6 sphere: 0.6 takes ~75 ms and
  2304 triangles, 0.2 takes ~18 ms and 638 triangles (4× faster, 72% fewer
  triangles). Precision is the dominant cost; the node solve itself is ~0.5 ms.
  The mesher emits shared vertices with exact radial normals, so the surface
  still shades smoothly.
- Only **structural Brep edges** (`nodecEdgePreview`) are drawn as wires, using
  the same depth-biased line material imports use. Triangulation edges are never
  drawn — the mesh stays a shaded surface.
- Both previews may store vertices relative to a local `origin` (the mesher does
  this to keep precision). That origin is added to the vertex positions, so the
  surface and its wires always share one coordinate space; skipping it would
  render the surface at the world origin while the wires stayed in place.
- `panda.surface`, `panda.brep`, `panda.mesh`, `panda.subd`, `panda.curve`,
  `panda.line`, `panda.circle`, `panda.arc` and `panda.rectangle` all decode
  through `PandaUIKernel`-independent NodeC bindings:
  `CommonObject.decode(packet)` → native preview function.

Preview objects carry `userData.nodePreview = true`, so they are not selectable
and do not enter the document tree. **Bake** (output-port menu) promotes the same
object into `#documentObjects`, drops every preview flag, restores opaque
materials and gives it a stable `pandauiObjectId`; the geometry then behaves like
an imported document object.

`scripts/test-rhino-geometry-converter.cjs` asserts the real sphere output has
the right radius, is coarser than the strict default mesh, draws one structural
wire object with the biased material, draws zero triangulation-edge objects,
places the surface at a non-origin plane centre, keeps the wires inside the
surface bounds, and that an undecodable packet degrades to a retryable
placeholder.

## Menus

- **Input port:** set one value, set multiple values, manage the collection
  (tree paths), clear values, data access and tree operation, extract a
  parameter, plus the preview and disconnect actions.
- **Output port:** create a parameter carrying the current value.
- **Connection:** shows the conversion and can insert a Cast node in the wire.
- **Parameter node:** rename (nickname), set/clear the stored value, add or
  remove extra input ports, then every parameter type listed inline.
- **Cast node:** every *Convert from* and *Convert to* type listed inline.
- **Canvas:** the add-node menu groups parameters under *Parameters*.

A port's declared type belongs to its node, so the port menu has **no route back
into the node menu** and no way to retype the port — only the node body's own
context menu holds node-level actions. Only a `param/*` node can change its
declared type, and it does so from its own menu.

The node right-click menu is **flat**: parameter types, cast types, per-port
disconnect entries and runtime messages are all listed at the first level, with
no "Change Parameter Type…" / "Change Conversion…" / "Disconnect Inputs >" /
"Runtime Information >" submenus. Sections are separated by headings
(`Parameter type`, `Convert from`, `Convert to`, `Disconnect input`,
`Disconnect output`, `Runtime information`) and the current choice is marked `●`.

Double-clicking an input port opens its value dialog; double-clicking a parameter
node opens its stored value. Dragging a wire onto an incompatible port draws a
dashed red preview, and dropping it shows a short refusal notice instead of a
connection. Dropping an output wire on empty canvas still opens the filtered
add-node menu.

## Validation

`scripts/test-param-cast.js` covers alias parsing, the conversion matrix, quick
casts, default port data, tree conversion, cross-type reads, stored-value
precedence and serialization, parameter nodes and their input ports, the Cast
node, data access and tree operations, and every glyph painter. It runs in the
`editor` suite of `scripts/run-editor-tests.js`.
