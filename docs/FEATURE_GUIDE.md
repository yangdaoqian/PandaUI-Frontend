# PandaUI Frontend Feature Walkthroughs

This page is the practical feature reference for PandaUI Frontend. It explains the normal user path for opening files, building geometry with nodes, using robot nodes, configuring materials and rendering, and using the AI assistant. The media blocks are intentional placeholders. Replace the referenced paths with recorded screenshots, GIFs or hosted videos when they are available.

## Media placeholder convention

Each feature section contains two replacement locations.

```text
docs/media/<feature>-screenshot.png
docs/media/<feature>-walkthrough.mp4
```

Use a short screen recording for the video path and a clean viewport screenshot for the image path. A GitHub video link can replace the local `.mp4` reference when the recording is hosted elsewhere.

## 1. Open and import model files

### Normal workflow

1. Add the **Document** panel from **Panels**.
2. Choose **Frontend · NodeC WASM** when the model should be read locally in the browser. Choose the backend route only when a compatible backend is intentionally available.
3. Use **Open file** to replace the current document, or **Import file** to add the model to the current scene.
4. You can also drop a supported file onto the viewport. For formats with sidecar resources, select the related files in the same browser file dialog.
5. Watch the progress area at the top of the scene. Indexing, decoding, geometry conversion, meshing, display upload and material registration can finish at different times.
6. Inspect **Document**, **Layers** and the object tree after loading. A first edge preview can appear before all surfaces finish meshing.

### Supported format routes

| Format | Browser route | What is retained | Common limitation |
| --- | --- | --- | --- |
| 3DM | OpenNURBS / NodeC | Supported Breps, curves, meshes, instances, attributes and cached display data | Plug-in-specific data and unsupported annotation variants may be incomplete |
| STEP / STP | Part 21 indexer and analytic geometry reconstruction | Supported instances, curves, surfaces and Brep topology | Unsupported entities, invalid faces and very large assemblies can produce warnings |
| 3DXML / 3DXMLW | Browser archive and 3DRep parser | Product structure, instance transforms, meshes, mesh materials and readable source mesh edges | Unsupported representation blocks are skipped with warnings |
| IGES / BREP | Compatibility display route with OCCT WebAssembly fallback | Display geometry and supported materials | Used when the native browser route cannot decode the file. Retained editable analytic geometry differs from the STEP route |
| DWG / DXF | Browser CAD parser and entity converter | Supported lines, curves, text and dimensions | Proxy entities, specialized annotations and format-version differences remain limited |
| SKP | Browser decoder worker | Meshes, smooth edges, materials and instances | It does not reconstruct NURBS surfaces |
| OBJ / STL / PLY / DRC | Mesh and Draco loaders | Mesh vertices, faces, materials where available | The original analytic CAD topology is unavailable |
| glTF / GLB / FBX / 3DS / DAE / 3MF / VRML | Scene loaders | Supported scene hierarchy, meshes and textures | External resource paths and material semantics vary by format |

> **Screenshot placeholder**
>
> Add `docs/media/file-open-document-panel.png` showing the Document panel, file type menu and progress status.

> **Video placeholder**
>
> Add `docs/media/file-open-progressive-import.mp4` showing a large file from Open file through edge preview, meshing and final scene readiness.

## 2. Geometry algorithms and node workflows

### Building a graph

1. Open the node editor mode and use the search menu to add a geometry node.
2. Connect typed ports. Geometry, mesh, curve, surface, Brep, transform, material and annotation values use different data contracts.
3. Use list and tree access settings when a component expects multiple branches. Keep item order and tree paths when passing geometry through a chain.
4. Use Geometry Parameters to pick objects, Brep edges, mesh feature edges and supported mesh triangle edges from the viewport.
5. Use **Add to Scene** on geometry parameters when a node result should become a selectable scene object.
6. For expensive graphs, change only the dirty nodes. Preview display is loaded progressively after computation and an invalidated preview is cancelled when a newer result arrives.

### Geometry families

- **Curves** support primitives, sampling, division, offset, intersections, transformations and curve analysis where the node is implemented.
- **Surfaces and Breps** support construction, trimming, offsets, pipes and boolean-related operations where the retained geometry is valid. Failed faces can produce partial diagnostics.
- **Meshes** support mesh construction, normals, edges, feature-edge display and triangle-edge picking. Mesh data does not become a NURBS Brep automatically.
- **PNurbs** nodes provide the polygonal-NURBS workflow, including conversion, editing modes, smooth edges, control mesh display and bake/add-to-scene operations where implemented.
- **Annotations** include text, dimensions, leaders, dots and related plane, font, height, scale, color and content data.
- **Transforms** apply matrices, planes, frames and object placement while retaining instance hierarchy when the input supports it.

### Geometry display rules

Display meshes are derived from retained geometry. Mesh previews can be divided into progressive chunks, while object identity stays attached to each node result so selection and highlighting continue to work. Brep display can expose smooth, feature, naked and isocurve layers through Display settings. Imported mesh formats use their own smooth-edge information where available.

> **Screenshot placeholder**
>
> Add `docs/media/geometry-node-chain-and-preview.png` showing a curve or surface node chain, selected node result and its viewport preview.

> **Video placeholder**
>
> Add `docs/media/geometry-algorithm-workflow.mp4` showing parameter picking, a curve or Brep operation, progressive preview replacement and Add to Scene.

## 3. Robot and KUKA workflows

Robot nodes are available when the corresponding prebuilt browser package and robot asset data are present. The frontend package does not include private robot models or controller connections.

### KUKA node workflow

1. Add the KUKA robot node and select the supported robot model, such as a KR or R2700 family entry.
2. Provide joint values, base transform, tool transform and any supported external-axis inputs.
3. Connect the robot output to the KUKA core or display-related nodes used by the graph.
4. Use the robot geometry output for scene display and the color output for joint or collision state visualization when the selected node provides those outputs.
5. Use the robot preview cache when available. The first load may prepare display meshes. Later loads can reuse the saved render cache instead of remeshing the asset.
6. Treat collision output as a solver result. A red joint or link is driven by the collision state output and requires the matching robot model data.

### Robot limitations

Kinematic transforms, geometry availability, collision validation and robot asset coverage depend on the selected package and model data. A registered WASM node with a pending `SolveInstance()` still appears in the catalog but cannot calculate a result. Controller communication and proprietary native KUKA services are outside this frontend export.

> **Screenshot placeholder**
>
> Add `docs/media/robot-kuka-node-and-viewport.png` showing the KUKA node, joint inputs, robot geometry and collision-state colors.

> **Video placeholder**
>
> Add `docs/media/robot-joint-slider-workflow.mp4` showing slider changes, throttled graph calculation and robot geometry updates.

## 4. Materials, UVs and scene properties

### Materials

1. Open the **Materials** panel and select a material or select an object to locate its material.
2. Edit base color, metalness, roughness, opacity, transmission, IOR and supported texture maps.
3. Keep material names distinct when they represent separate library entries. Objects share a material when their material identity, including name and appearance state, matches.
4. Use material assignment to apply a library material to the current selection.
5. Save the document after material edits. Materials and supported images are part of full and render-only document persistence.

### UV and object properties

UV controls support mapping, transforms and repeat values for textures with usable UV data. Properties exposes editable object metadata where the imported route retained it, including layer, display color, user data and annotation fields. Block-level changes can propagate to matching block instances when the source object supports that operation.

> **Screenshot placeholder**
>
> Add `docs/media/material-library-and-uv-repeat.png` showing the shared material library, material assignment and UV repeat controls.

> **Video placeholder**
>
> Add `docs/media/material-edit-and-save.mp4` showing one material edit affecting its shared objects and being preserved after reopening render data.

## 5. Real-time rendering and path tracing

### Real-time rendering

Real-time mode provides environment lighting, point and directional lights, filtered shadows, antialiasing, SSAO, planar and screen-space reflections, rough transmission and transparent materials. The Render panel controls the mode and the Display panel controls scene display settings.

1. Open **Render** and enable real-time rendering.
2. Set the environment or load an HDR environment.
3. Configure lights, shadow quality, reflection coverage and render effects.
4. Tune material roughness, transmission, opacity and IOR in Materials.
5. Use the floor or planar reflection settings when a ground plane should reflect scene objects.
6. Keep reflection and shadow extents close to the subject. Large extents spread finite texture resolution over a larger area.

Screen-space and layered-glass effects are approximations. Deep stacks of intersecting transparent surfaces, off-screen objects and some curved reflection cases can show artifacts.

### Path tracing

Path tracing uses the bundled three-gpu-pathtracer runtime through WebGL2. It supports progressive accumulation, BVH acceleration, supported PBR textures, glass transmission and IOR, HDR lighting and spatial denoising. It does not use CUDA, Blender Cycles or Eevee.

1. Confirm WebGL2 and floating-point render targets are available.
2. Select `pathtrace` in Render Output or the Render panel.
3. Keep the camera and scene still while samples accumulate.
4. Adjust samples, bounces and denoising according to GPU memory.
5. Compare a denoised result with an unfiltered result when fine texture detail matters.

> **Screenshot placeholder**
>
> Add `docs/media/render-panel-realtime-and-pathtrace.png` comparing the Render panel in real-time and path-tracing modes.

> **Video placeholder**
>
> Add `docs/media/render-reflections-glass-denoise.mp4` showing environment lighting, object reflections, rough glass and progressive path-tracing convergence.

## 6. AI Assistant

The AI Assistant works with the node graph through the browser transport. It can inspect graph context, suggest nodes and connections, and apply supported graph operations. It does not replace geometry kernels or implement a pending native solver automatically.

### Configure once in the browser

1. Open the AI Assistant panel.
2. Enter the gateway API address and API key once.
3. Save the configuration in browser storage. The key is reused by the same browser profile until it is cleared or replaced.
4. Select the available model from the model list.
5. Send a request with enough context, such as the target node, desired input/output contract and current error.

Browser-direct gateway access requires the gateway to allow the page origin in its CORS policy. Localhost is a secure context. A plain LAN HTTP origin can be blocked by browser security rules even when the same gateway works through the backend proxy.

### Safe graph operation workflow

1. Save the graph before asking for a multi-node change.
2. Ask for one bounded operation at a time.
3. Review the proposed node types, ports, values and links.
4. If the graph changes while the assistant is working, the operation can stop to protect newer user edits. Reopen the assistant with the latest graph context.

> **Screenshot placeholder**
>
> Add `docs/media/ai-assistant-model-and-gateway.png` showing the model selector, gateway fields and saved browser configuration.

> **Video placeholder**
>
> Add `docs/media/ai-assistant-build-graph.mp4` showing a prompt, the proposed graph operation, review and execution.

## 7. Selection, layers and scene controls

Use the viewport and document tree together when objects overlap. If multiple selectable objects are under the pointer, choose the object from the selection list. Near snapping selects the nearest point. Tangent and other snap modes depend on retained curve or edge data.

Layer context actions include new layer, rename, delete, moving or copying selected objects, visibility, isolation, lock, unlock, unhide and descendant operations. Parent visibility and lock state can affect all children.

Use the clipping plane panel for section views. Clipping changes can invalidate reflection and render previews, so a short redraw or accumulation reset is expected.

> **Screenshot placeholder**
>
> Add `docs/media/selection-layer-context-menu.png` showing multi-object selection, snapping and layer context actions.

> **Video placeholder**
>
> Add `docs/media/scene-selection-and-clipping.mp4` showing selection filtering, isolate/lock and clipping-plane interaction.

## 8. Local storage and render-data exchange

Use **Save locally** when retained geometry and editable document data are required. Use **Save render data** when a compact display archive with materials, textures and render settings is sufficient.

```text
selected-parent/
  DocumentName-documentId.panda-render/
    document.json
    current-0.json
    commits/
    indexes/
    packs/
```

The browser File System Access API requires HTTPS or localhost and a real user gesture. On a LAN HTTP address, `window.isSecureContext` can be false and the browser can reject the directory picker. Keep the complete folder together when moving or uploading it.

> **Screenshot placeholder**
>
> Add `docs/media/save-render-data-folder-structure.png` showing the Document save command and resulting archive structure.

> **Video placeholder**
>
> Add `docs/media/open-render-data.mp4` showing a render archive being opened and materials/settings restored.

## 9. Performance checklist

- Use a lower Display mesh quality during initial inspection of a large CAD model.
- Let independent mesh jobs use workers, but reduce concurrency when memory pressure increases.
- Reopen a saved archive to reuse display data instead of converting the source file repeatedly.
- Keep the path-tracing viewport still while samples accumulate.
- Reduce reflection resolution, shadow extent and glass layers when real-time rendering becomes expensive.
- Batch small display objects where possible while retaining their object identity for selection.
- During slider interaction, use throttled calculation and discard stale preview work when a newer graph result exists.

## 10. Replacing the media placeholders

When recordings are ready, add the files under `docs/media/` and replace each placeholder block with a normal Markdown image or video link. Recommended naming follows the paths used above. Keep the original feature section and caption so the media remains tied to the documented workflow.
