import * as THREE from 'three'
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { applyRenderMaterialSettings, applyShadingMaterialSettings } from '../DisplayMaterialSettings'
import { createRobotToolPreview, releaseRobotPreview } from './RobotToolPreview'
import { RobotRenderCache, ROBOT_RENDER_VERSION, robotRenderKey, sourceStamp, sourceChanged, validRobotRender } from './RobotRenderCache'

function normalizeKukaColor (value) {
  if (value == null || value === '') return null
  if (Array.isArray(value) && value.length >= 3) {
    const components = value.slice(0, 3).map(Number)
    if (!components.every(Number.isFinite)) return null
    const scale = components.some(component => Math.abs(component) > 1) ? 255 : 1
    return new THREE.Color(
      THREE.MathUtils.clamp(components[0] / scale, 0, 1),
      THREE.MathUtils.clamp(components[1] / scale, 0, 1),
      THREE.MathUtils.clamp(components[2] / scale, 0, 1)
    )
  }
  if (typeof value === 'string' && value.trim()) return new THREE.Color(value.trim())
  return null
}

function previewMatrix (input) {
  if (!Array.isArray(input) || input.length !== 16) return null
  const values = input.map(Number)
  // OpenNURBS Unset is finite as a double but overflows GPU float matrices.
  if (!values.every(value => Number.isFinite(value) && Number.isFinite(Math.fround(value)))) return null
  if ([3, 7, 11].some(i => Math.abs(values[i]) > 1e-8) || Math.abs(values[15] - 1) > 1e-8) return null
  const matrix = new THREE.Matrix4().fromArray(values)
  const determinant = matrix.determinant()
  return Number.isFinite(determinant) && determinant !== 0 ? matrix : null
}

export default class KukaPreview {
  #entries = new Map()
  #displayed = new Map()
  #services

  constructor (services) {
    this.#services = { fetchAsset: (...args) => fetch(...args), createWorker: url => new Worker(url), renderCache: new RobotRenderCache(), ...services }
  }

  attachEntry (entry) {
    if (entry?.root == null) return false
    const pipeline = this.#services.getPipeline()
    if (entry.root.parent == null) pipeline.addPreviewObject(entry.root)
    return entry.root.parent != null
  }

  applyTransforms (entry, transforms) {
    if (entry == null || entry.groups == null) return 0
    const values = Array.isArray(transforms) ? transforms : []
    let applied = 0
    entry.groups.forEach((group, index) => {
      if (group == null) return
      const baseMatrix = entry.baseMatrices[index]
      const input = values[index]
      const matrix = input == null ? new THREE.Matrix4() : previewMatrix(input)
      group.userData.kukaInvalidTransform = matrix == null
      // Keep the previous pose (or original pose on first load). Do not shift
      // subsequent slots or claim an unavailable calibration is an identity pose.
      if (matrix == null) return
      group.matrix.copy(baseMatrix).multiply(matrix)
      group.matrixAutoUpdate = false
      group.matrixWorldNeedsUpdate = true
      group.updateMatrixWorld(true)
      applied++
    })
    if (entry.toolRoot) {
      const input = values[10]
      const matrix = input == null ? new THREE.Matrix4() : previewMatrix(input)
      entry.toolRoot.userData.kukaInvalidTransform = matrix == null
      if (matrix) entry.toolRoot.matrix.copy(matrix)
      entry.toolRoot.matrixAutoUpdate = false
      entry.toolRoot.matrixWorldNeedsUpdate = true
    }
    entry.root?.updateMatrixWorld?.(true)
    return applied
  }

  updateTool (entry, references) {
    const key = JSON.stringify(references || [])
    if (entry.toolKey === key) return
    const pipeline = this.#services.getPipeline()
    const tool = createRobotToolPreview(pipeline, references)
    releaseRobotPreview(entry.toolRoot)
    entry.toolRoot = tool
    entry.toolKey = key
    if (tool) {
      entry.root.add(tool)
      const settings = this.#services.getSettings()
      pipeline.applyDisplaySettings?.(settings.shadingSettings, settings.renderSettings, settings.model1.displayMode === 'render')
    }
  }

  applyColors (entry, colors) {
    if (entry == null || entry.groups == null) return 0
    const values = Array.isArray(colors) ? colors : []
    let applied = 0
    entry.groups.forEach((group, index) => {
      if (group == null) return
      const override = normalizeKukaColor(values[index])
      group.traverse(object => {
        const displayMaterials = object.userData?.displayMaterials
        const materials = displayMaterials != null
          ? [displayMaterials.shading, displayMaterials.render]
          : [object.material]
        materials.flat().filter(Boolean).forEach(material => {
          if (material.userData.kukaOriginalColor == null) material.userData.kukaOriginalColor = material.color.clone()
          material.color.copy(override || material.userData.kukaOriginalColor)
          if (material.isMeshPhongMaterial) material.emissive.copy(material.color).multiplyScalar(0.045)
          material.needsUpdate = true
        })
      })
      applied++
    })
    return applied
  }

  createDefinitionGroup (data, overrideColor = null) {
    const group = new THREE.Group()
    group.name = String(data.name || 'Kuka Definition')
    group.userData.kukaPreview = true
    group.userData.kukaNonSelectable = true
    const materialGroups = new Map()
    ;(data.meshes || []).forEach(item => {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(item.position, 3))
      if (item.index != null && item.index.length > 0) geometry.setIndex(new THREE.BufferAttribute(item.index, 1))
      if (item.normal != null && item.normal.length === item.position.length) geometry.setAttribute('normal', new THREE.BufferAttribute(item.normal, 3))
      else geometry.computeVertexNormals()
      const mergeGeometry = geometry.index ? geometry.toNonIndexed() : geometry
      if (mergeGeometry !== geometry) geometry.dispose()
      const materialKey = String(item.materialKey || `color:${(item.color || []).join(',')}`)
      if (!materialGroups.has(materialKey)) materialGroups.set(materialKey, { geometries: [], color: item.color })
      materialGroups.get(materialKey).geometries.push(mergeGeometry)
      if (data.prepared) (item.groups || []).forEach(part => mergeGeometry.addGroup(part.start, part.count, part.materialIndex))
    })
    materialGroups.forEach((materialGroup, materialKey) => {
      const merged = materialGroup.geometries.length === 1 ? materialGroup.geometries[0] : BufferGeometryUtils.mergeBufferGeometries(materialGroup.geometries, true)
      materialGroup.geometries.forEach(geometry => { if (geometry !== merged) geometry.dispose() })
      if (merged == null) return
      const rgb = Array.isArray(materialGroup.color) && materialGroup.color.length === 3 ? materialGroup.color : [0.72, 0.72, 0.72]
      const originalColor = new THREE.Color(rgb[0], rgb[1], rgb[2])
      const materialColor = normalizeKukaColor(overrideColor) || originalColor
      const shadingMaterial = new THREE.MeshPhongMaterial({ color: materialColor, emissive: materialColor.clone().multiplyScalar(0.045), specular: 0x8a949c, shininess: 42, side: THREE.DoubleSide, toneMapped: false, transparent: false, opacity: 1, depthTest: true, depthWrite: true })
      const renderMaterial = new THREE.MeshPhysicalMaterial({ color: materialColor, metalness: 0.08, roughness: 0.52, clearcoat: 0.08, clearcoatRoughness: 0.3, side: THREE.DoubleSide, transparent: false, opacity: 1, depthTest: true, depthWrite: true })
      shadingMaterial.userData.kukaOriginalColor = originalColor.clone()
      renderMaterial.userData.kukaOriginalColor = originalColor.clone()
      applyShadingMaterialSettings(shadingMaterial, this.#services.getSettings().shadingSettings, this.#services.getPipeline()?.getShadingEnvironment())
      applyRenderMaterialSettings(renderMaterial, this.#services.getSettings().renderSettings, this.#services.getPipeline()?.getRenderEnvironment(), this.#services.getSettings().model1.displayMode === 'render')
      const displayMaterials = { shading: shadingMaterial, render: renderMaterial }
      const mesh = new THREE.Mesh(merged, this.#services.getSettings().model1.displayMode === 'render' ? renderMaterial : shadingMaterial)
      mesh.name = `${group.name} Mesh ${materialKey}`
      mesh.userData.kukaPreview = true
      mesh.userData.kukaNonSelectable = true
      mesh.userData.materialKey = materialKey
      mesh.userData.displayMaterials = displayMaterials
      group.add(mesh)
    })
    ;(data.edgeGroups || []).forEach(item => {
      if (item.position == null || item.position.length < 6) return
      const rgb = Array.isArray(item.color) && item.color.length === 3 ? item.color : [0.2, 0.2, 0.2]
      const originalColor = new THREE.Color(rgb[0], rgb[1], rgb[2])
      const edgeColor = normalizeKukaColor(overrideColor) || originalColor
      const edgeGeometry = new THREE.BufferGeometry()
      edgeGeometry.setAttribute('position', new THREE.BufferAttribute(item.position, 3))
      const edgeMaterial = new THREE.LineBasicMaterial({ color: edgeColor, linewidth: 1, transparent: false, opacity: 1, depthTest: true, depthWrite: true })
      edgeMaterial.userData.kukaOriginalColor = originalColor.clone()
      const edgeLines = new THREE.LineSegments(edgeGeometry, edgeMaterial)
      edgeLines.frustumCulled = false
      edgeLines.renderOrder = 1
      edgeLines.userData.edgeLines = true
      edgeLines.userData.sharpEdge = false
      edgeLines.userData.kukaPreview = true
      edgeLines.userData.kukaNonSelectable = true
      edgeLines.userData.materialKey = item.materialKey
      group.add(edgeLines)
    })
    return group
  }

  captureDefinition (group, index) {
    const meshes = []; const edgeGroups = []
    group.children.forEach(object => {
      const material = object.userData.displayMaterials?.shading || object.material
      const color = material.userData.kukaOriginalColor.toArray()
      const item = { position: object.geometry.attributes.position.array, color, materialKey: object.userData.materialKey }
      if (object.isMesh) {
        item.normal = object.geometry.attributes.normal.array
        item.groups = object.geometry.groups.map(part => ({ ...part }))
        meshes.push(item)
      } else if (object.isLineSegments) edgeGroups.push(item)
    })
    return { prepared: true, index, name: group.name, meshes, edgeGroups }
  }

  addDefinition (entry, data) {
    const group = this.createDefinitionGroup(data, entry.latestPayload?.colors?.[data.index])
    group.userData.pandauiObjectId = `kuka-definition-${data.name}`
    entry.root.add(group)
    entry.groups[data.index] = group
    entry.baseMatrices[data.index] = group.matrix.clone()
    this.applyTransforms(entry, entry.latestPayload?.transforms)
    return group
  }

  showEntry (entry) {
    const previous = this.#displayed.get(entry.nodeId)
    if (!this.attachEntry(entry)) return
    this.#displayed.set(entry.nodeId, entry)
    if (previous && previous !== entry) this.releaseEntry(previous)
    this.#services.getPipeline()?.setDirtyFlag()
    if (!entry.hasAutoFramed) {
      entry.root.updateWorldMatrix(true, true)
      const bounds = new THREE.Box3().setFromObject(entry.root)
      if (!bounds.isEmpty()) { entry.hasAutoFramed = true; this.#services.getPipeline().zoomExtentsWithoutRhino(true, bounds) }
    }
  }

  async cachedDefinitions (cacheKey, names, sourceUrl, signal) {
    try {
      const record = await this.#services.renderCache.get(cacheKey)
      if (!validRobotRender(record, names)) return null
      // Validate without downloading the 3DM body. Offline/HEAD-unsupported hosts
      // may still use a complete cached asset; assetVersion can pin a deployment.
      try {
        const response = await this.#services.fetchAsset(sourceUrl, { method: 'HEAD', cache: 'no-cache', signal })
        if (response.status === 404 || response.status === 410) return null
        if (response.ok && sourceChanged(record.source, sourceStamp(response))) return null
      } catch (error) { if (signal.aborted) return null }
      return record.definitions
    } catch (error) {
      console.warn('Robot render cache unavailable; loading source model.', error)
      return null
    }
  }
  async set (nodeId, payload) {
    const key = String(nodeId || '')
    if (!key) throw new Error('Kuka node id is missing.')
    const names = Array.isArray(payload?.definitionNames) && payload.definitionNames.length > 0 ? payload.definitionNames.map(name => String(name)) : ['PIX_A0', 'PIX_A1', 'PIX_A2', 'PIX_A3', 'PIX_A4', 'PIX_A5', 'PIX_A6', 'PIX_A1G', 'PIX_A2G', 'PIX_A12G']
    let entry = this.#entries.get(key)
    const revision = Number(payload?.revision) || 0
    if (entry != null && revision > 0 && revision < (entry.latestRevision || 0)) return false
    const robotName = String(payload?.robotName || 'KR_120_210_R2700-2')
    const sourceUrl = String(payload?.assetUrl || `/editor/plugins/data/${encodeURIComponent(robotName)}.3dm`)
    const cacheKey = robotRenderKey(sourceUrl, names, payload?.assetVersion)
    if (entry != null && entry.cacheKey !== cacheKey) { this.cancel(key); entry = null }
    if (entry == null) {
      entry = { nodeId: key, sourceUrl, cacheKey, loading: true, request: 0, latestRevision: revision, latestPayload: payload, root: new THREE.Group(), groups: [], baseMatrices: [] }
      entry.root.name = `${robotName} Preview`
      entry.root.userData.kukaPreview = true
      entry.root.userData.kukaNonSelectable = true
      entry.root.userData.nodePreview = true
      entry.root.userData.nonselectable = true
      entry.root.visible = this.#services.isVisible(key)
      this.#entries.set(key, entry)
      entry.abort = new AbortController()
      const request = ++entry.request
      let worker = null
      try {
        this.updateTool(entry, payload?.tools)
        this.applyTransforms(entry, payload?.transforms)
        const cached = await this.cachedDefinitions(cacheKey, names, sourceUrl, entry.abort.signal)
        if (this.#entries.get(key) !== entry) return false
        const replacing = this.#displayed.has(key)
        const byteLimit = 10 * 1024 * 1024
        let bytes = 0
        const queued = []
        const definitions = []
        const flush = () => {
          for (const definition of queued) {
            const group = this.addDefinition(entry, definition)
            if (!cached) definitions[definition.index] = this.captureDefinition(group, definition.index)
          }
          queued.length = 0
          bytes = 0
          if (!replacing) this.showEntry(entry)
        }
        const enqueue = definition => {
          let size = 0
          for (const part of [...(definition.meshes || []), ...(definition.edgeGroups || [])]) {
            size += (part.position?.byteLength || 0) + (part.normal?.byteLength || 0) + (part.index?.byteLength || 0)
          }
          const full = queued.length > 0 && bytes + size > byteLimit
          if (full) flush()
          queued.push(definition)
          bytes += size
          if (bytes < byteLimit) return full
          flush()
          return true
        }
        if (cached) {
          for (const definition of cached) {
            if (this.#entries.get(key) !== entry) return false
            if (enqueue(definition)) await new Promise(resolve => setTimeout(resolve, 0))
          }
          if (this.#entries.get(key) !== entry) return false
          if (queued.length) flush()
          entry.loading = false
          entry.root.userData.robotRenderSource = 'cache'
        } else {
          const response = await this.#services.fetchAsset(sourceUrl, { cache: 'no-store', signal: entry.abort.signal })
          if (!response.ok) throw new Error(`Kuka asset request failed (${response.status}).`)
          const buffer = await response.arrayBuffer()
          if (this.#entries.get(key) !== entry) return false
          worker = this.#services.createWorker('/editor/workers/kuka-rhino-worker.js')
          entry.worker = worker
          await new Promise((resolve, reject) => {
            entry.cancel = () => resolve()
            worker.onmessage = event => {
              const message = event.data || {}
              if (message.jobId !== request || this.#entries.get(key) !== entry) return
              try {
                if (message.type === 'definition') {
                  enqueue(message)
                } else if (message.type === 'done') {
                  if (queued.length) flush()
                  entry.loading = false; worker.terminate(); entry.worker = null; resolve()
                } else if (message.type === 'error') reject(new Error(message.error || 'Rhino3dm worker failed.'))
              } catch (error) { reject(error) }
            }
            worker.onerror = error => reject(error)
            worker.postMessage({ type: 'load', jobId: request, buffer, definitionNames: names }, [buffer])
          })
          if (this.#entries.get(key) !== entry || entry.request !== request) return false
          entry.root.userData.robotRenderSource = '3dm'
          const record = { version: ROBOT_RENDER_VERSION, source: sourceStamp(response), definitions }
          if (validRobotRender(record, names)) {
            try { await this.#services.renderCache.put(cacheKey, record) } catch (error) {
            // Storage denial/quota must not turn a successful preview into a failure.
              console.warn('Robot rendered, but render cache could not be saved.', error)
            }
          }
        }
        if (this.#entries.get(key) !== entry) return false
      } catch (error) {
        worker?.terminate?.()
        const cancelled = this.#entries.get(key) !== entry
        if (cancelled) return false
        entry.loadingReject?.(error)
        this.cancel(key)
        throw new Error(`Kuka preview failed: ${error.message || error}`)
      }
    } else if (entry.loading) {
      this.updateTool(entry, payload?.tools)
      entry.latestRevision = revision
      entry.latestPayload = payload
      this.applyTransforms(entry, payload?.transforms)
      this.applyColors(entry, payload?.colors)
      this.#services.getPipeline()?.setDirtyFlag()
      entry.loadingResolve?.(false)
      return new Promise((resolve, reject) => { entry.loadingResolve = resolve; entry.loadingReject = reject })
    } else {
      this.updateTool(entry, payload?.tools)
      entry.latestRevision = revision; entry.latestPayload = payload
    }
    this.applyTransforms(entry, (entry.latestPayload || payload)?.transforms)
    this.applyColors(entry, (entry.latestPayload || payload)?.colors)
    this.showEntry(entry)
    this.updateDisplaySettings()
    this.#services.getPipeline()?.setDirtyFlag()
    this.#services.requestRender()
    entry.loadingResolve?.(true)
    entry.loadingResolve = null
    entry.loadingReject = null
    return true
  }
  cancel (nodeId) {
    const key = String(nodeId || '')
    const entry = this.#entries.get(key)
    if (entry == null) return false
    entry.request++
    entry.abort?.abort()
    entry.cancel?.()
    entry.worker?.postMessage({ type: 'cancel' })
    entry.worker?.terminate?.()
    entry.worker = null
    this.#entries.delete(key)
    entry.loadingResolve?.(false)
    entry.loadingResolve = entry.loadingReject = entry.cancel = null
    if (this.#displayed.get(key) !== entry) this.releaseEntry(entry)
    return true
  }

  clear (nodeId) {
    const key = String(nodeId)
    const cancelled = this.cancel(key)
    const displayed = this.#displayed.get(key)
    if (!displayed) return cancelled
    this.#displayed.delete(key)
    this.releaseEntry(displayed)
    this.#services.getPipeline()?.setDirtyFlag()
    return true
  }

  clearAll () {
    new Set([...this.#entries.keys(), ...this.#displayed.keys()]).forEach(nodeId => this.clear(nodeId))
  }

  attach () { this.#displayed.forEach(entry => this.attachEntry(entry)) }

  detach () { this.#displayed.forEach(entry => entry.root?.parent?.remove(entry.root)) }

  setVisibility (id, visible) {
    const entry = this.#entries.get(String(id))
    if (entry) entry.root.visible = visible !== false
    const displayed = this.#displayed.get(String(id))
    if (displayed) displayed.root.visible = visible !== false
  }

  updateDisplaySettings () {
    const settings = this.#services.getSettings().model1
    this.#displayed.forEach(entry => entry.root.traverse(object => {
      if (object.userData?.edgeLines) object.visible = settings.edgesVisible && (object.userData.sharpEdge === true || settings.nonSharpEdgesVisible)
    }))
  }

  releaseEntry (entry) {
    entry.loadingResolve?.(false)
    entry.loadingResolve = null
    entry.loadingReject = null
    releaseRobotPreview(entry.root)
    entry.toolRoot = null
    entry.toolKey = null
    entry.groups = []
    entry.baseMatrices = []
    entry.latestPayload = null
    entry.cancel = null
  }

  dispose () { this.clearAll() }
}
