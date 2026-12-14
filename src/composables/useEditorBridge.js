import { sampleArchivedPreviewCurve } from '../RhinoGeometryConverter'
import { annotationPacket, writeAnnotation } from '../modeling/ModelAnnotation'
import PandaUIApp from '../PandaUIApp'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { createEditorMessageRouter } from '../editor/EditorMessageRouter'

function decodeDisplayPreview (buffer, descriptor) {
  if (Object.prototype.toString.call(buffer) !== '[object ArrayBuffer]' || descriptor == null) return null
  const positionCount = Number(descriptor.positionCount) || 0
  if (positionCount < 3) return null
  const positions = new Float32Array(new Float32Array(buffer, Number(descriptor.positionByteOffset) || 0, positionCount))
  const indexCount = Number(descriptor.indexCount) || 0
  const indices = indexCount > 0
    ? new Uint32Array(new Uint32Array(buffer, Number(descriptor.indexByteOffset) || 0, indexCount))
    : null
  const normals = descriptor.normalCount === positionCount
    ? new Float32Array(new Float32Array(buffer, Number(descriptor.normalByteOffset) || 0, positionCount))
    : null
  const texts = descriptor.type === 'textDots' && Array.isArray(descriptor.texts) && descriptor.texts.length === positionCount / 3 ? descriptor.texts.map(String) : undefined
  return { type: descriptor.type || 'polyline', positions, normals, indices, texts, dotHeight: descriptor.dotHeight, curveSnaps: descriptor.curveSnaps }
}

function annotationPreviewStyle (item) {
  if (item.annotationColor != null) return { annotationPreview: true, color: item.annotationColor, edgesColor: item.annotationColor }
  return item.annotationPreview ? { annotationPreview: true } : {}
}

function decodePortDisplayBuffer (displayBuffer) {
  if (displayBuffer?.version !== 1 || Object.prototype.toString.call(displayBuffer.data) !== '[object ArrayBuffer]' || !Array.isArray(displayBuffer.items)) return []
  return displayBuffer.items.map(item => {
    const data = displayBuffer.packs?.[item.packIndex]?.data || displayBuffer.data
    return {
      ...item,
      preview: decodeDisplayPreview(data, item.preview),
      renderParts: Array.isArray(item.renderParts)
        ? item.renderParts.map(part => ({ role: part.role || 'surface', preview: decodeDisplayPreview(data, part.preview) })).filter(part => part.preview != null)
        : []
    }
  })
}

export default function useEditorBridge ({ closeAllPopupPanels, saveEditorGraphToFile, loadEditorGraphFromFile, requestNodeDocumentCommand, onPluginCatalog, onPluginInstalled }) {
  const editorMode = ref(false)

  const editorSaveMessage = ref('')

  const editorExecutionState = ref({ stepMode: true, lastAction: '' })

  const editorFrameLoaded = ref(false)
  let stopMaterialSelection
  let lastMaterialObject
  const previewRequests = new Map()
  const packageRequests = new Map()
  let make2DViewTimer
  let make2DSceneTimer, make2DSceneStamp
  const syncMake2DView = () => {
    clearTimeout(make2DViewTimer)
    make2DViewTimer = setTimeout(() => postToEditor({ type: 'pandaui-make2d-view-changed' }), 150)
  }
  const syncMake2DScene = () => {
    clearTimeout(make2DSceneTimer)
    make2DSceneTimer = setTimeout(() => {
      const stamp = PandaUIApp.getDisplayPipeline()?.make2DSceneStamp()
      if (stamp !== make2DSceneStamp) {
        make2DSceneStamp = stamp
        postToEditor({ type: 'pandaui-make2d-scene-changed' })
      }
    }, 150)
  }

  function runEditorCommand (command, value = null) {
    const editorFrame = document.getElementById('editorFrame')
    if (editorFrame?.contentWindow == null) return
    // Vue wraps state in proxies, which cannot cross the iframe message boundary.
    const messageValue = value != null && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value
    editorFrame.contentWindow.postMessage({ type: 'pandaui-editor-command', command, value: messageValue }, window.location.origin)
  }

  function postToEditor (message) {
    const editorFrame = document.getElementById('editorFrame')
    if (editorFrame?.contentWindow != null) editorFrame.contentWindow.postMessage(message, window.location.origin)
  }

  function switchEditorMode (event) {
    editorMode.value = event.detail?.active === true
    const position = event.detail?.addNodeMenu
    if (!editorMode.value || !position) return
    const frame = document.getElementById('editorFrame')
    const graph = frame?.contentWindow?.graphcanvas
    if (!graph) return
    const bounds = frame.getBoundingClientRect()
    const clientX = position.clientX - bounds.left
    const clientY = position.clientY - bounds.top
    graph.canvas.focus({ preventScroll: true })
    graph.showAddNodeMenu(clientX, clientY, graph.toGraph(clientX, clientY))
  }

  const transformDisplayBuffer = async message => {
    let transformedCount = 0
    let error = ''
    try {
      transformedCount = message.type === 'pandaui-transform-display-buffer-matrix'
        ? PandaUIApp.transformGraphDisplayBufferMatrix(message.marker, message.transform, message.relative === true)
        : PandaUIApp.transformGraphDisplayBuffers(
          message.marker,
          message.translation,
          message.rotation,
          message.scale,
          message.relative === true
        )
      if (transformedCount === 0) error = 'Display buffer objects were not found or the transform is invalid.'
    } catch (transformError) {
      error = transformError.message || String(transformError)
    }
    document.getElementById('editorFrame').contentWindow.postMessage({
      type: 'pandaui-display-buffer-transformed',
      nodeId: message.nodeId,
      marker: message.marker,
      transformedCount,
      error
    }, window.location.origin)
  }

  let previewFrame = null
  const schedulePreviews = generation => {
    const frame = document.getElementById('editorFrame')
    const scheduler = frame?.contentWindow?.graph?.scheduler
    if (!scheduler || scheduler.previewGeneration !== generation || !scheduler.previewsReady) return
    if (previewFrame !== null) cancelAnimationFrame(previewFrame)
    let inFlight = 0
    let drained = false
    // Each port owns its replacement, including across frame boundaries.
    const replacements = new WeakMap()
    const acknowledge = () => {
      if (drained && inFlight === 0 && frame.contentWindow?.graph?.scheduler === scheduler) scheduler.finishPreviews(generation)
    }
    const drain = () => {
      previewFrame = null
      if (frame.contentWindow?.graph?.scheduler !== scheduler || scheduler.previewGeneration !== generation) return
      let remaining = scheduler.previewByteLimit
      while (remaining > 0) {
        const message = scheduler.nextPreview(generation, remaining)
        if (message == null) break
        remaining -= scheduler.lastPreviewBytes
        const job = scheduler.lastPreviewJob
        let replacement = replacements.get(job)
        if (!replacement) {
          replacement = { keep: new Set(), clears: new Map(), failed: false, pending: 0 }
          replacements.set(job, replacement)
        }
        const handler = message && handlers[message.type]
        if (handler) {
          const param = message.type === 'pandaui-draw-param-preview'
          const clear = message.type === 'pandaui-clear-param-preview'
          if (clear || (param && !message.previewContinuation)) {
            const key = JSON.stringify([message.marker?.portIndex, message.role])
            replacement.clears.set(key, message)
          }
          if (!clear) {
            try {
              const pending = handler(param ? { ...message, previewContinuation: true } : message)
              if (pending?.then) {
                inFlight++
                replacement.pending++
                Promise.resolve(pending).catch(error => {
                  replacement.failed = true
                  if (error.name !== 'AbortError') editorSaveMessage.value = error.message || String(error)
                }).finally(() => {
                  replacement.pending--
                  if (job.complete && !replacement.failed && !replacement.pending && scheduler.previewGeneration === generation) {
                    for (const { marker, role } of replacement.clears.values()) PandaUIApp.clearGraphPreview(marker, role, replacement.keep)
                  }
                  inFlight--
                  acknowledge()
                })
              }
              if (message.buffer?.items) {
                for (const item of message.buffer.items) replacement.keep.add(param ? `${item.id}:preview:${message.role}` : item.id)
              } else if (message.id != null) replacement.keep.add(message.id)
            } catch (error) {
              replacement.failed = true
              editorSaveMessage.value = error.message || String(error)
            }
          }
        }
        if (job.complete && !replacement.failed && !replacement.pending) {
          for (const { marker, role } of replacement.clears.values()) PandaUIApp.clearGraphPreview(marker, role, replacement.keep)
        }
      }
      if (scheduler.pendingPreviews.size) previewFrame = requestAnimationFrame(drain)
      else { drained = true; acknowledge() }
    }
    previewFrame = requestAnimationFrame(drain)
  }

  const handlers = {
    'pandaui-solution-previews-ready': async message => schedulePreviews(message.generation),
    'pandaui-make2d-scene-cancel': message => { packageRequests.get(message.requestId)?.abort() },
    'pandaui-make2d-scene': async message => {
      const controller = new AbortController()
      packageRequests.set(message.requestId, controller)
      try {
        const result = await PandaUIApp.getDisplayPipeline().make2DSceneContext(message.options, controller.signal)
        if (!controller.signal.aborted) postToEditor({ type: 'pandaui-make2d-scene-result', requestId: message.requestId, result })
      } catch (error) {
        if (!controller.signal.aborted) postToEditor({ type: 'pandaui-make2d-scene-result', requestId: message.requestId, error: error.message })
      } finally { packageRequests.delete(message.requestId) }
    },
    'pandaui-package-curves-cancel': message => { packageRequests.get(message.requestId)?.abort() },
    'pandaui-package-curves': async message => {
      const controller = new AbortController()
      packageRequests.set(message.requestId, controller)
      try {
        const inputs = []
        for (const tree of message.inputs) {
            if (tree === null) { inputs.push(null); continue }
          const result = {}
          for (const [key, tuple] of Object.entries(tree)) {
            const values = []
            for (const value of tuple[1]) {
              const pipeline = PandaUIApp.getDisplayPipeline()
              values.push(await (message.allowSceneDisplay === true ? pipeline.resolveMake2DGeometry(value, controller.signal) : pipeline.resolvePackageCurve(value, controller.signal, message.allowMesh === true)))
            }
            result[key] = [tuple[0], values]
          }
          inputs.push(result)
        }
        if (!controller.signal.aborted) postToEditor({ type: 'pandaui-package-curves-result', requestId: message.requestId, inputs })
      } catch (error) {
        if (!controller.signal.aborted) postToEditor({ type: 'pandaui-package-curves-result', requestId: message.requestId, error: error.message })
      } finally { packageRequests.delete(message.requestId) }
    },
    'pandaui-scene-material-reference': async message => {
      try {
        const keys = PandaUIApp.getDisplayPipeline().importedMaterialReference(message.reference)
        postToEditor({ type: 'pandaui-scene-material-reference-result', nodeId: String(message.nodeId), requestId: message.requestId, keys })
      } catch (error) { postToEditor({ type: 'pandaui-scene-material-reference-result', nodeId: String(message.nodeId), requestId: message.requestId, error: error.message }) }
    },
    'pandaui-object-uv': async message => {
      try {
        const pipeline = PandaUIApp.getDisplayPipeline()
        const result = message.action === 'capture' ? { reference: pipeline.objectUVSelection() } : pipeline.editObjectUV(message)
        postToEditor({ type: 'pandaui-object-uv-result', nodeId: String(message.nodeId), requestId: message.requestId, role: message.role, ...result })
      } catch (error) { postToEditor({ type: 'pandaui-object-uv-result', nodeId: String(message.nodeId), requestId: message.requestId, error: error.message }) }
    },
    'pandaui-scene-material-preview': async message => {
      clearTimeout(previewRequests.get(String(message.nodeId)))
      previewRequests.set(String(message.nodeId), setTimeout(() => {
        previewRequests.delete(String(message.nodeId))
        try { postToEditor({ type: 'pandaui-scene-material-preview-result', nodeId: String(message.nodeId), requestId: message.requestId, image: PandaUIApp.getDisplayPipeline().importedMaterialPreview(message.key) }) } catch (error) {
          postToEditor({ type: 'pandaui-scene-material-preview-result', nodeId: String(message.nodeId), requestId: message.requestId, error: error.message })
        }
      }, 32))
    },
    'pandaui-scene-materials-list': async message => {
      try { postToEditor({ type: 'pandaui-scene-materials-result', nodeId: String(message.nodeId), requestId: message.requestId, materials: PandaUIApp.getDisplayPipeline().importedMaterialCatalog(), selectedKeys: PandaUIApp.getDisplayPipeline().importedMaterialSelection() }) } catch (error) {
        postToEditor({ type: 'pandaui-scene-materials-result', nodeId: String(message.nodeId), requestId: message.requestId, error: error.message })
      }
    },
    'pandaui-scene-material-edit': async message => {
      try {
        const result = await PandaUIApp.getDisplayPipeline().updateImportedMaterial(message.key, message.settings)
        postToEditor({ type: 'pandaui-scene-material-status', nodeId: String(message.nodeId), requestId: message.requestId, status: result.stale ? 'Superseded' : `${result.count} material slot(s) updated` })
      } catch (error) { postToEditor({ type: 'pandaui-scene-material-status', nodeId: String(message.nodeId), requestId: message.requestId, error: error.message }) }
    },
    'pandaui-mnurbs-command': async message => {
      try {
        const pipeline = PandaUIApp.getDisplayPipeline()
        let status
        if (message.command === 'display') status = `${await pipeline.setPNurbsDisplay(message.mode, message.scope === 'all')} PNurbs object(s) updated`
        else if (message.command === 'object-set') status = await pipeline.pnurbsObjectSet(message)
        else if (message.command === 'remove-symmetry') status = (await pipeline.removeSelectedPNurbsSymmetry()) + ' PNurbs object(s) released from symmetry'
        else if (message.command === 'flip') status = (await pipeline.flipSelectedPNurbs()) + ' PNurbs object(s) flipped'
        else if (message.command === 'thicken') {
          await pipeline.thickenSelectedPNurbs(message.thickness, message.treatment)
          status = 'PNurbs thickened'
        }
        else if (message.command === 'convert-nurbs') status = (await pipeline.convertSelectedPNurbs(message.copy !== false)) + ' PNurbs object(s) converted'
        else if (message.command === 'mesh-pnurbs') status = (await pipeline.meshSelectedPNurbs(message)) + ' mesh object(s) created'
        else if (message.command === 'from-lines') status = (await pipeline.pnurbsFromSelectedLines(message.maxSides)) + ' PNurbs object(s) created'
        else if (message.command === 'skin-curves') status = (await pipeline.skinSelectedCurves(message.maxSides)) + ' PNurbs skin(s) created'
        else if (message.command === 'loft-curves') status = (await pipeline.loftSelectedCurves()) + ' PNurbs loft created'
        else if (message.command === 'pipe-curves') status = (await pipeline.pipeSelectedCurves(message.radius)) + ' PNurbs pipe created'
        else if (message.command === 'extrude-lines') {
          const count = await pipeline.extrudeSelectedCurves(message.plane)
          status = count ? count + ' curves grouped' : 'Extrusion cancelled'
        }
        else if (message.command === 'extract-control-polygon') {
          const result = await pipeline.extractSelectedControlPolygon()
          status = result.count + ' control edges extracted' + (result.collapsed ? ', ' + result.collapsed + ' collapsed' : '')
        }
        else if (message.command === 'weld-on') {
          if (!await pipeline.pickWeldVertices()) throw new Error('Select an editable polygonal PNurbs object.')
          status = 'Pick control vertices or apply Coincident'
        } else if (message.command === 'weld-vertices') {
          status = (await pipeline.weldSelectedVertices(message)) + ' welded PNurbs piece(s)'
        } else if (message.command === 'merge-on') {
          await pipeline.pickMergeEdges()
          status = 'Pick first boundary edges. Shift-click to add edges.'
        } else if (message.command === 'merge-first') {
          await pipeline.setFirstMergeChain()
          status = 'Pick second boundary edges, then click Merge.'
        } else if (message.command === 'merge-apply') {
          await pipeline.mergeSelectedEdges(message)
          status = 'Boundary chains merged'
        } else if (message.command === 'insert-vertices-on') {
          if (!await pipeline.pickInsertVertices()) throw new Error('Select an editable PNurbs control net.')
          status = 'Pick two control vertices with Shift'
        } else if (message.command === 'insert-point-simple') {
          status = await pipeline.connectInsertVertices() ? 'Control vertices connected' : 'The vertices already share an edge path'
        } else if (message.command === 'edges-on') {
          if (!await pipeline.showPNurbsEdges()) throw new Error('Select an editable PNurbs object to pick its edges.')
          status = 'Pick edges in the viewport'
        } else if (message.command === 'loop' || message.command === 'ring') {
          status = `${await pipeline.expandPNurbsEdges(message.command === 'ring')} edge(s) selected`
        } else if (message.command === 'surface-layout' || message.command === 'curvature-graph-edges') {
          const count = await pipeline.editPNurbsLayout(message.action, message.command)
          status = count + (message.command === 'surface-layout' ? ' layout' : ' curvature graph') + ' edge(s) selected'
        } else if (message.command === 'unweld') {
          status = (await pipeline.unweldPNurbsEdges()) + ' editable PNurbs piece(s)'
        } else if (message.command === 'bevel') {
          status = (await pipeline.bevelPNurbsEdges(message.distance, message.segments)) + ' edge(s) beveled'
        } else if (message.command === 'bridge-first' || message.command === 'bridge-apply') {
          const first = message.command === 'bridge-first'
          await pipeline.bridgeSelectedPNurbs(message.selection, first, message.segments)
          status = first ? 'Pick the second bridge group' : 'PNurbs groups bridged'
        } else if (message.command === 'discover-axial') {
          await pipeline.discoverPNurbsAxialSymmetry()
          status = 'Axial symmetry applied'
        } else if (message.command === 'fill-hole') {
          const count = await pipeline.fillPNurbsHole()
          status = 'Filled hole with ' + count + ' boundary edges'
        } else if (message.command === 'slide') {
          status = (await pipeline.slidePNurbsEdges(message)) + ' edge(s) slid'
        } else if (message.command === 'insert-point-exact') {
          status = (await pipeline.insertPNurbsPointsExact(message.position)) + ' point(s) inserted'
        } else if (message.command === 'insert-edge-exact' || message.command === 'insert-edge-simple') {
          await pipeline.insertPNurbsEdges(message.position ?? 0.5, message.selection === 'faces', message.command === 'insert-edge-exact')
          status = 'Control edges inserted'
        } else if (message.command === 'crease' || message.command === 'uncrease') {
          const crease = message.command === 'crease'
          const count = await pipeline.setPNurbsEdgeCreases(crease)
          status = `${count} edge(s) ${crease ? 'creased' : 'smoothed'}`
        } else if (message.command === 'faces-on') {
          if (!await pipeline.showPNurbsFaces()) throw new Error('Select an editable PNurbs control net to pick faces.')
          status = 'Pick faces in the viewport'
        } else if (message.command === 'delete-edges') {
          status = (await pipeline.deletePNurbsEdges()) + ' edge(s) deleted'
        } else if (message.command === 'delete-faces') {
          status = (await pipeline.deletePNurbsFaces()) + ' face(s) deleted'
        } else if (message.command === 'duplicate-faces') {
          status = (await pipeline.duplicatePNurbsFaces()) + ' PNurbs object(s) copied'
        } else if (message.command === 'extrude' || message.command === 'extrude-along-curve') {
          const count = await pipeline.extrudeSelectedPNurbs(message.selection, message.segments, message.plane, message.command === 'extrude-along-curve')
          status = count ? count + ' component(s) extruded' : 'Extrusion cancelled'
        } else if (message.command === 'subdivide-simple' || message.command === 'subdivide-exact') {
          status = (await pipeline.subdividePNurbsFaces(message.command === 'subdivide-exact')) + ' face(s) subdivided'
        } else if (message.command === 'pull-on') {
          await pipeline.pickPullGrips()
          status = 'Pick grips in the viewport'
        } else if (message.command === 'pull-targets') {
          pipeline.pickPullTargets()
          status = 'Pick targets in the viewport'
        } else if (message.command === 'pull') {
          status = (await pipeline.pullSelectedGrips(message.surfacePoints === true)) + ' grip(s) pulled'
        } else if (message.command === 'flatten-on') {
          await pipeline.pickFlattenGrips()
          status = 'Pick grips in the viewport'
        } else if (message.command === 'flatten') {
          status = (await pipeline.flattenSelectedGrips(message.plane)) + ' grip(s) flattened'
        } else if (message.command === 'weights-on') {
          if (!await pipeline.showWeightGrips()) throw new Error('Select an editable NURBS curve, surface or PNurbs ring cage. See viewport status.')
          status = 'Pick grips in the viewport'
        } else if (message.command === 'set-weight') {
          const count = await pipeline.setSelectedGripWeight(message.weight)
          status = count ? count + ' grip weight(s) changed' : 'Selected grips already have this weight'
        } else if (message.command === 'points-on') {
          if (!await pipeline.showControlPoints()) throw new Error('Unable to open control points. Select an editable curve, surface or PNurbs; see viewport status.')
          status = 'Control points on'
        } else if (message.command === 'points-off') {
          if (!pipeline.hideControlPoints()) throw new Error('Wait for the control point operation to finish.')
          status = 'Control points off'
        } else throw new Error('Unknown MNurbs command.')
        postToEditor({ type: 'pandaui-mnurbs-status', nodeId: String(message.nodeId), requestId: message.requestId, status })
      } catch (error) { postToEditor({ type: 'pandaui-mnurbs-status', nodeId: String(message.nodeId), requestId: message.requestId, error: error.message }) }
    },
    'pandaui-render-config': async message => {
      try { await PandaUIApp.getDisplayPipeline().getRenderEngine().setConfiguration(message.nodeId, message.descriptor) } catch (error) {
        postToEditor({ type: 'pandaui-render-status', nodeId: String(message.nodeId), state: 'error', error: error.message })
      }
    },
    'pandaui-render-selection-request': async message => {
      try { postToEditor({ type: 'pandaui-render-selection-result', nodeId: String(message.nodeId), requestId: message.requestId, targets: PandaUIApp.getDisplayPipeline().renderNodeSelection() }) } catch (error) {
        postToEditor({ type: 'pandaui-render-selection-result', nodeId: String(message.nodeId), requestId: message.requestId, targets: [], error: error.message })
      }
    },
    'pandaui-render-export': async message => {
      try {
        const engine = PandaUIApp.getDisplayPipeline().getRenderEngine()
        const blob = await engine.exportImage(message.nodeId, message)
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = Array.from(String(message.filename || 'render.png'), char => char.charCodeAt(0) < 32 || /[\\/]/.test(char) ? '_' : char).join('').replace(/(?:\.png)?$/i, '.png')
        document.body.appendChild(link); link.click(); link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        postToEditor({ type: 'pandaui-render-status', nodeId: String(message.nodeId), requestId: message.requestId, state: 'exported', backend: engine.lastExportBackend, message: `PNG exported using ${engine.lastExportBackend}.${engine.pathFailure ? ' ' + engine.pathFailure : ''}` })
      } catch (error) { postToEditor({ type: 'pandaui-render-status', nodeId: String(message.nodeId), requestId: message.requestId, state: 'error', error: error.message }) }
    },
    'pandaui-switch-editor-mode': async message => {
      editorMode.value = message.active === true
    },
    'pandaui-editor-pointerdown': async () => {
      closeAllPopupPanels()
    },
    'pandaui-clipping-plane': async message => {
      PandaUIApp.getDisplayPipeline().setClippingPlane(message.nodeId, message.descriptor)
    },
    'pandaui-clipping-plane-clear': async message => {
      PandaUIApp.getDisplayPipeline().removeClippingPlane(message.nodeId)
    },
    'pandaui-kuka-robot': async message => {
      const frame = document.getElementById('editorFrame')
      const nodeId = String(message.nodeId || '')
      const robotName = String(message.robotName || 'Kuka 2700')
      const graph = frame?.contentWindow?.graph
      const node = graph?.getNodeById(nodeId)
      if (!node) return
      const done = graph.scheduler.trackPreviewTask(node, () => PandaUIApp.cancelKukaRobotPreview(nodeId))
      if (frame?.contentWindow != null) frame.contentWindow.postMessage({ type: 'pandaui-kuka-robot-status', nodeId, revision: message.revision, status: `Loading ${robotName}...` }, window.location.origin)
      try {
        if (!await PandaUIApp.setKukaRobotPreview(nodeId, message)) return
        const transformStatus = String(message.transformSummary || '').trim()
        if (frame?.contentWindow != null) frame.contentWindow.postMessage({ type: 'pandaui-kuka-robot-status', nodeId, revision: message.revision, status: transformStatus ? `${robotName} ready · ${transformStatus}` : `${robotName} ready`, loaded: true }, window.location.origin)
      } catch (error) {
        console.error('Unable to load Kuka 2700 preview:', error)
        if (frame?.contentWindow != null) frame.contentWindow.postMessage({ type: 'pandaui-kuka-robot-status', nodeId, revision: message.revision, status: error.message || String(error), loaded: false }, window.location.origin)
      } finally { done() }
    },
    'pandaui-kuka-robot-clear': async message => {
      PandaUIApp.clearKukaRobotPreview(message.nodeId)
    },
    'pandaui-draw-point': message => {
      PandaUIApp.setGraphPoint(message.id, message)
    },
    'pandaui-parameter-pick': async message => {
      const pipeline = PandaUIApp.getDisplayPipeline()
      pipeline.beginParameterPick(message, result => {
        document.getElementById('editorFrame')?.contentWindow?.postMessage({ type: 'pandaui-parameter-picked', ...result }, window.location.origin)
        editorMode.value = true
      })
      editorMode.value = false
    },
    'pandaui-parameter-pick-cancel': async message => {
      const picker = PandaUIApp.getDisplayPipeline()?.parameterPicker
      if (picker?.options.token === message.token) picker.finish(true)
    },
    'pandaui-pick-curve': async message => {
      editorMode.value = false
      PandaUIApp.pickCurve((curveId, sourceObject, points) => {
        document.getElementById('editorFrame').contentWindow.postMessage({ type: 'pandaui-curve-picked', nodeId: message.nodeId, curveId, sourceObject, points }, window.location.origin)
        editorMode.value = true
      })
    },
    'pandaui-pick-object': async message => {
      editorMode.value = false
      PandaUIApp.pickObject(marker => {
        document.getElementById('editorFrame').contentWindow.postMessage({ type: 'pandaui-object-picked', nodeId: message.nodeId, marker }, window.location.origin)
        editorMode.value = true
      })
    },
    'pandaui-transform-display-buffer': transformDisplayBuffer,
    'pandaui-transform-display-buffer-matrix': transformDisplayBuffer,
    'pandaui-transform-object': async message => {
      let marker = null
      let error = ''
      if (message.mode === 'view' || message.marker?.geometryId == null || message.marker?.documentId == null) {
        marker = PandaUIApp.transformSceneObject(message.marker, message.operation, message.values, message.relative === true)
        if (marker == null) error = 'Scene object was not found or the transform is invalid.'
      } else {
        try {
          const matrix = PandaUIApp.createModelTransformMatrix(message.marker, message.operation, message.values, message.relative === true)
          if (matrix == null) throw new Error('Transform matrix is invalid.')
          const pipeline = PandaUIApp.getDisplayPipeline()
          const display = pipeline.captureTransformDisplay(message.marker, matrix)
          const result = await PandaUIApp.getOperations().executeModeling({
            documentId: message.marker.documentId,
            command: 'modeling.transform_geometry',
            geometryRef: message.marker.geometryRef,
            matrix
          }, display)
          marker = pipeline.createSceneObjectMarker(pipeline.resolveSceneObjects(message.marker)[0])
          marker.geometryRef = result.value.geometryRef
        } catch (transformError) {
          error = transformError.message || String(transformError)
        }
      }
      document.getElementById('editorFrame').contentWindow.postMessage({
        type: 'pandaui-object-transformed',
        nodeId: message.nodeId,
        marker,
        error
      }, window.location.origin)
    },
    'pandaui-highlight-curve': async message => {
      PandaUIApp.highlightCurve(message.curveId)
    },
    'pandaui-clear-curve-highlight': async () => {
      PandaUIApp.clearCurveHighlight()
    },
    'pandaui-editor-exit': async () => {
      editorMode.value = false
    },
    'pandaui-editor-save': async () => {
      saveEditorGraphToFile()
    },
    'pandaui-editor-load': async () => {
      loadEditorGraphFromFile()
    },
    'pandaui-node-document-command': async message => {
      requestNodeDocumentCommand(message.command)
    },
    'pandaui-editor-status': async message => {
      editorSaveMessage.value = message.status || ''
      if (message.error) PandaUIApp.getViewportUi().state.status = editorSaveMessage.value
    },
    'pandaui-collaboration-status': async message => {
      const status = message.status || {}
      if (status.state === 'conflict' || status.state === 'error' || status.state === 'sync-error') {
        editorSaveMessage.value = status.message || status.state
        PandaUIApp.getViewportUi().state.status = editorSaveMessage.value
      }
    },
    'pandaui-editor-execution-state': async message => {
      editorExecutionState.value = {
        stepMode: message.stepMode === true,
        lastAction: typeof message.lastAction === 'string' ? message.lastAction : ''
      }
    },
    'pandaui-draw-point-cloud': message => {
      PandaUIApp.setGraphPointCloud(message.id, message)
    },
    'pandaui-set-geometry-buffer': message => {
      decodePortDisplayBuffer(message.buffer).forEach(item => {
        if (item.pointBatch && item.preview?.positions.length > 3) {
          PandaUIApp.setGraphPointCloud(item.id, { ...message.display, positions: item.preview.positions })
          return
        }
        if (item.geometryRef == null && item.preview?.type === 'points' && item.preview.positions.length === 3 && item.renderParts.length === 0 && !item.sceneGeometry?.length) {
          PandaUIApp.setGraphPoint(item.id, {
            id: item.id,
            x: item.preview.positions[0],
            y: item.preview.positions[1],
            z: item.preview.positions[2],
            color: message.display?.color,
            opacity: message.display?.opacity,
            visible: message.display?.previewVisibility?.visible !== false && message.display?.previewVisibility?.wireVisible !== false,
            nodeId: message.display?.nodeId,
            portIndex: message.display?.portIndex,
            portName: message.display?.portName,
            previewVisibility: message.display?.previewVisibility
          })
          return
        }
        const payload = item.geometryRef != null
          ? { geometryRef: item.geometryRef, preview: item.preview, renderParts: item.renderParts }
          : { __geo: item.geometryType, preview: item.preview, renderParts: item.renderParts, pickValues: item.pickValues, segmentPick: item.segmentPick }
        const style = annotationPreviewStyle(item)
        PandaUIApp.setGraphGeometry(item.id, { ...payload, sceneGeometry: item.sceneGeometry, pickAmbiguous: item.pickAmbiguous }, { ...message.display, ...style, type: item.geometryType })
      })
    },
    'pandaui-draw-param-preview': message => {
      const keep = new Set()
      decodePortDisplayBuffer(message.buffer).forEach(item => {
        const previewId = `${item.id}:preview:${message.role}`
        keep.add(previewId)
        if (item.pointBatch && item.preview?.positions.length > 3) {
          PandaUIApp.setGraphPointCloud(previewId, { ...message.display, positions: item.preview.positions, previewRole: message.role })
          return
        }
        if (item.geometryRef == null && item.preview?.type === 'points' && item.preview.positions.length === 3 && item.renderParts.length === 0 && !item.sceneGeometry?.length) {
          PandaUIApp.setGraphPoint(previewId, {
            id: previewId,
            x: item.preview.positions[0],
            y: item.preview.positions[1],
            z: item.preview.positions[2],
            color: message.display?.color,
            opacity: message.display?.opacity,
            visible: true,
            nodeId: message.marker?.nodeId,
            portIndex: message.marker?.portIndex,
            portName: message.marker?.portName,
            previewRole: message.role,
            previewVisibility: message.display?.previewVisibility
          })
          return
        }
        const payload = item.geometryRef != null
          ? { geometryRef: item.geometryRef, preview: item.preview, renderParts: item.renderParts }
          : { __geo: item.geometryType, preview: item.preview, renderParts: item.renderParts, pickValues: item.pickValues, segmentPick: item.segmentPick }
        const style = annotationPreviewStyle(item)
        PandaUIApp.setGraphGeometry(previewId, { ...payload, sceneGeometry: item.sceneGeometry, pickAmbiguous: item.pickAmbiguous }, { ...message.display, ...style, type: item.geometryType, previewRole: message.role })
      })
      if (!message.previewContinuation) PandaUIApp.clearGraphPreview(message.marker, message.role, keep)
    },
    'pandaui-set-geometry': message => {
      const payload = message.geometryRef != null
        ? { geometryRef: message.geometryRef, preview: message.preview, renderParts: message.renderParts }
        : (message.preview ? { ...message.raw, preview: message.preview } : message.raw)
      return PandaUIApp.setGraphGeometry(message.id, payload, message.display)
    },
    'pandaui-set-param-preview-visibility': async message => {
      PandaUIApp.setGraphPreviewVisibility(message.marker, message.role, message.visible, message.attributes)
    },
    'pandaui-set-node-preview-visibility': async message => {
      PandaUIApp.setGraphNodePreviewVisibility(message.nodeId, message.visible)
    },
    'pandaui-node-preview-selection': async message => {
      PandaUIApp.setGraphNodeSelection(message.nodeIds)
    },
    'pandaui-clear-param-preview': async message => {
      PandaUIApp.clearGraphPreview(message.marker, message.role)
    },
    'pandaui-bake-param-preview': async message => {
      if (message.annotations?.length) {
        const doc = PandaUIApp.getActiveModel() || await PandaUIApp.createLocalPrivateDocument()
        if (doc.renderOnly) throw new Error('Open an editable model document to add annotations.')
        const module = await PandaUIApp.getNodeRuntime()
        for (const spec of message.annotations) writeAnnotation(doc, module, spec)
        PandaUIApp.clearGraphPreview(message.marker)
        PandaUIApp.getDisplayPipeline().setDirtyFlag()
        window.PandaUISceneWorkspace?.notify()
        return
      }
      const count = await PandaUIApp.bakeGraphPreview(message.marker, message.archives, message.values)
      if (!count) throw new Error('This parameter has no geometry to add to the scene.')
    },
    'pandaui-zoom-param-preview': async message => {
      PandaUIApp.zoomGraphPreview(message.marker, message.bounds, message.sources)
    },
    'pandaui-release-geometry': async message => {
      PandaUIApp.releaseGeometry(message.documentId, message.geometryId)
    },
    'pandaui-node-plugin-catalog': async message => {
      onPluginCatalog(message)
    },
    'pandaui-node-plugin-installed': async message => {
      onPluginInstalled(message)
    }
  }

  const syncEditorEvent = createEditorMessageRouter(handlers, {
    getFrame: () => document.getElementById('editorFrame'),
    getOrigin: () => window.location.origin,
    onError: error => { editorSaveMessage.value = error.message || String(error) }
  })

  const showOperationError = event => {
    editorSaveMessage.value = event.detail?.message || 'Document operation failed.'
    PandaUIApp.getViewportUi().state.status = editorSaveMessage.value
  }

  watch(editorMode, active => {
    const graph = document.getElementById('editorFrame')?.contentWindow?.graphcanvas
    if (graph) graph.setEditorMode(active)
    else if (editorFrameLoaded.value) postToEditor({ type: 'pandaui-editor-mode', active })
  }, { flush: 'sync' })
  onMounted(() => {
    window.PandaUIBuildAnnotation = async spec => annotationPacket(await PandaUIApp.getNodeRuntime(), spec)
    window.PandaUIClearNodePreview = marker => {
      PandaUIApp.clearKukaRobotPreview(marker.nodeId)
      PandaUIApp.clearGraphPreview(marker)
    }
    window.PandaUISampleArchiveCurve = sampleArchivedPreviewCurve
    window.PandaUIReadSurfaceDomain = archive => PandaUIApp.getNodeC()?.nodecSurfaceDomain2D(archive)
    window.PandaUIGetNodeRuntime = () => PandaUIApp.getNodeRuntime()
    stopMaterialSelection = PandaUIApp.onSelectionChanged((_selection, detail = {}) => {
      syncMake2DScene()
      const object = PandaUIApp.getDisplayPipeline()?.getSelectedObjectRoot()
      if (object === lastMaterialObject && detail.reason !== 'object-selection') return
      lastMaterialObject = object
      const keys = PandaUIApp.getDisplayPipeline()?.importedMaterialSelection() || []
      postToEditor({ type: 'pandaui-scene-material-selection', keys })
    })
    window.addEventListener('message', syncEditorEvent)
    window.addEventListener('pandaui-scene-view-changed', syncMake2DView)
    window.addEventListener('pandaui-scene-content-changed', syncMake2DScene)
    window.addEventListener('pandaui-switch-editor-mode', switchEditorMode)
    window.addEventListener('pandaui-operation-error', showOperationError)
  })
  onUnmounted(() => {
    delete window.PandaUIBuildAnnotation
    delete window.PandaUIClearNodePreview
    delete window.PandaUISampleArchiveCurve
    delete window.PandaUIReadSurfaceDomain
    delete window.PandaUIGetNodeRuntime
    if (previewFrame !== null) cancelAnimationFrame(previewFrame)
    clearTimeout(make2DViewTimer)
    clearTimeout(make2DSceneTimer)
    window.removeEventListener('pandaui-scene-view-changed', syncMake2DView)
    window.removeEventListener('pandaui-scene-content-changed', syncMake2DScene)
    for (const controller of packageRequests.values()) controller.abort()
    packageRequests.clear()
    stopMaterialSelection?.(); previewRequests.forEach(clearTimeout); previewRequests.clear()
    PandaUIApp.getDisplayPipeline()?.clearRenderNodes()
    window.removeEventListener('message', syncEditorEvent)
    window.removeEventListener('pandaui-switch-editor-mode', switchEditorMode)
    window.removeEventListener('pandaui-operation-error', showOperationError)
    PandaUIApp.getOperations().bind(null)
  })

  return { editorMode, editorSaveMessage, editorExecutionState, editorFrameLoaded, runEditorCommand, postToEditor }
}
