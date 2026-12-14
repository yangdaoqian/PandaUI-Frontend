# Robot preview render cache

## Invalid robot transforms

The preview rejects Unset, non-finite, GPU-overflowing, non-affine and singular
transforms. An invalid entry retains its original/last valid pose without
shifting later part indices. Disconnecting the input resets poses as before.
The editor reports invalid/Unset part names and requests a robot/calibration
check; a retained pose is not a computed linkage pose.

Core L calibrates its three extra linkage transforms only for
`Quantec-2 KR120-KR210 R2700`. `Quantec KR90-KR270 R2700` and
`Quantec-2 KR250-KR300 R2700` return Unset for those slots, matching the managed
reference. The Kuka 2700 display asset defaults to KR120-KR210 R2700-2; choosing
another solver model does not automatically provide matching linkage calibration.

## Model caching

Robot model loading is entirely browser-side. A static HTTP host serves the
named `.3dm`; the geometry backend is not used. On a cache miss, the existing
robot Worker loads NodeC WASM, reads the model, extracts display meshes and
edges, and sends each definition progressively to the preview.

After a complete load, the preview automatically saves the prepared display
buffers in IndexedDB database `PandaUI-RobotRenderCache`, object store `assets`.
There is no folder picker and no write to the static asset directory. IndexedDB
is specific to the browser profile and origin (including port). Clearing site
data removes this cache. Private browsing, storage denial or insufficient quota
may prevent persistence; these do not prevent the robot from displaying.

On subsequent loads:

1. Look up the render record by absolute source URL, ordered definition names,
   optional `assetVersion`, and render format/processor version.
2. Check the record's completeness and buffer layout. Check source ETag,
   Last-Modified and Content-Length using HEAD, without reading the model body.
3. If valid, construct each part directly from prepared typed arrays. Do not
   initialize the geometry Worker, parse a 3DM, sample edges, expand indices or
   merge meshes again. GPU upload and creation of Three.js objects still occur.
4. Otherwise load the named `.3dm` through the browser Worker and replace the
   cache in a single complete transaction. Cancelled or failed loads never save
   a partially received model.

Offline or HEAD-unsupported servers can use a complete cached record. Hosts
should expose validators; if they cannot, change the URL or pass `assetVersion`
when replacing model data. Increment `ROBOT_RENDER_VERSION` whenever Worker
sampling, conversion or prepared buffer semantics change.

The cache preserves the current preview's ordered, named definition groups,
per-material merged geometry, normals, edge buffers and original colors.
It does not flatten robot joints into one mesh or change the existing node
ports. Joint poses, node color overrides, visibility and picked Tool geometry
are applied per node, never baked into the asset record. Existing nested
definition transforms remain baked into part coordinates as before.

Other robot types can use the same cache class/key contract with their model
URL and ordered part definitions. The existing Kuka node retains its ten-part
definition mapping and separate eleventh Tool transform. Cache records are
derived display data, not editable source geometry or a replacement for 3DM.

## Validation and change record — 2026-11-20

Purpose: avoid repeated geometry runtime startup, model decoding, edge extraction
and display merging when reopening robot nodes, without changing joint structure.

Changed runtime files: `src/plugins/KukaPreview.js`,
`src/plugins/RobotRenderCache.js`. The selective export allowlist includes this
document and `scripts/test-robot-render-cache.cjs`; no model assets are exported.

The browser test runs on an isolated static host without a geometry backend:

```text
node scripts/test-robot-render-cache.cjs
node scripts/test-robot-render-cache.cjs --real
node scripts/test-plugin-previews.js
node scripts/test-editor-pandaui-runtime.js
```

The default test uses synthetic parts and real IndexedDB, reloads the page,
compares all buffer hashes and group/material descriptors, checks independent
poses and disposal, rejects incomplete/stale records, tests cancellation and
storage denial/quota failure, and verifies that warm loads create no Worker and
make no model GET request. `--real` additionally requires the local default Kuka
asset (not included in the standalone export). It checks all ten definitions.
Measurements cover asset loading and construction of Three.js preview objects,
including the initial cache write; they exclude GPU upload and frame drawing.

Validation completed: synthetic browser regressions, the real local ten-part
robot round trip, existing plugin-preview and editor-runtime tests, and ESLint
passed. The real round trip measured 3,943 ms cold / 176 ms after page reload,
with 58,549,800 bytes of position/normal/edge buffers. Warm loading issued one
HEAD, zero model GETs and zero geometry Workers. Both source and standalone
frontend production builds passed; the standalone release check passed.
