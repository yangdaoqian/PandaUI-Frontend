# 3DXML import

PandaUI Frontend opens `.3dxml` and `.3dxmlw` files through the browser import route. The importer reads the ZIP archive, resolves `Manifest.xml`, follows the product structure, reads referenced 3DRep files and progressively publishes mesh packets to the scene.

## Import sequence

1. Open **Document** and choose **Open file**.
2. Select a `.3dxml` or `.3dxmlw` file.
3. The importer reads the archive directory and manifest.
4. It resolves `ProductStructure` references, `ReferenceRep`, `Reference3D`, `InstanceRep` and `Instance3D` records.
5. Relative instance matrices are accumulated into world transforms while the product hierarchy is retained in the document tree.
6. Each readable 3DRep mesh is emitted in progressive batches. The scene can start displaying before every representation block has been decoded.
7. Readable source wire tables are added as mesh edge geometry. These edges use the mesh source color with a darker display tint and are kept separate from the filled mesh.

## What is retained

- Product and instance hierarchy
- Instance transforms
- Mesh vertex and triangle data
- Per-group mesh colors and material groups
- Readable source wire or edge tables
- Layer paths derived from product structure
- Import progress and skipped-block diagnostics

3DXML is a mesh and assembly representation. It does not reconstruct NURBS surfaces or analytic Breps from tessellated data. Mesh objects keep their source mesh edge behavior instead of receiving a Brep feature-edge calculation.

## Diagnostics

The importer reports warnings when a representation block cannot be decoded, a referenced file is missing, a mesh has no readable source wire table or a product structure contains invalid transforms. A skipped block does not imply that every other instance failed. The final warning count identifies the affected blocks.

If the scene contains vertices at extreme or infinite coordinates, check the source 3DRep transform and representation data. Invalid instance matrices are rejected. A valid matrix must contain twelve finite values.

## Implementation locations

| File | Responsibility |
| --- | --- |
| `src/import/ThreeXmlArchive.mjs` | ZIP directory and archive reads |
| `src/import/ThreeXmlImport.js` | Manifest, product structure, instances, batching and progress |
| `src/import/ThreeXmlRep.mjs` | 3DRep skeleton and mesh/wire decoding |
| `src/import/ModelFileFormats.js` | `.3dxml` and `.3dxmlw` file registration |

> **Screenshot placeholder**
>
> Add `docs/media/3dxml-document-tree-and-edges.png` showing the product tree, mesh colors and source mesh edges.

> **Video placeholder**
>
> Add `docs/media/3dxml-progressive-import.mp4` showing archive parsing, progressive instance loading and edge display.
