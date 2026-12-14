import { validateManifest, packageURL, fetchPackageFile } from './NodePackageProtocol.mjs'

const listItemId = '59daf374-bc21-4a5e-8282-5504fb7ae9ae'
function meshAttributes (item) {
  if (item.__geo !== 'panda.mesh') return null
  const fields = {}
  for (const key of ['vertexColors', 'vertexNormals', 'faceNormals', 'textureCoordinates', 'ngons']) {
    if (Object.hasOwn(item, key)) fields[key] = item[key]
  }
  return Object.keys(fields).length ? fields : null
}
function sameAttributes (left, right) {
  if (Object.is(left, right)) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((v, i) => sameAttributes(v, right[i]))
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(k => Object.hasOwn(right, k) && sameAttributes(left[k], right[k]))
}
async function selectListItem (inputs, send) {
  const [list, indices, wrap] = inputs
  const branches = Object.values(list || {})
  const singleRootItem = tree => {
    const branches = Object.values(tree || {})
    const tuple = branches[0]
    return branches.length === 1 && tuple[0] === '{0}' && tuple[1].length === 1 ? tuple[1][0] : undefined
  }
  const index = singleRootItem(indices), wrapping = singleRootItem(wrap)
  if (branches.length === 1 && Number.isInteger(index) && index >= -2147483648 && index <= 2147483647 && typeof wrapping === 'boolean') {
    const [path, items, previews] = branches[0]
    const n = items.length
    const i = wrapping && n ? ((index % n) + n) % n : index
    if (items[i] != null) {
      const tuple = [path, [items[i]]]
      if (previews?.[i] != null) tuple.push([previews[i]])
      return { status: 'completed', outputs: [{ path0: tuple }], componentMessage: '', componentPreviews: [],
        runtimeMessages: { errors: [], warnings: [], remarks: [] } }
    }
  }
  // Let NodeBase match complex branches, nulls, wrap and invalid indices, using
  // integer positions in place of payloads. Restore the original item identity.
  const values = [], previews = []
  const tokens = list && Object.fromEntries(Object.entries(list).map(([key, [path, items, preview]]) => {
    return [key, [path, items.map((item, i) => {
      if (item == null) return null
      previews.push(preview?.[i])
      return values.push(item) - 1
    })]]
  }))
  const result = await send([tokens, indices, wrap])
  for (const tree of result.outputs || []) for (const tuple of Object.values(tree)) {
    const selected = tuple[1]
    tuple[1] = selected.map(i => i == null ? null : values[i])
    if (selected.some(i => i != null && previews[i] != null)) tuple[2] = selected.map(i => previews[i])
  }
  return result
}

export class NodePackageLoader {
  constructor ({ workerFactory = () => new Worker('/nodec/NodePackage.worker.mjs'), timeout, solveTimeout = timeout ?? 0 } = {}) {
    this.workerFactory = workerFactory
    this.timeout = timeout ?? 30000
    this.solveTimeout = solveTimeout
    this.packages = new Map()
    this.pending = new Map()
    this.geometryRefs = new WeakMap()
    this.workerPackages = new WeakSet()
    this.sequence = 0
    this.worker = null
    this.active = null
    this.disposed = false
  }

  request (operation, manifest, url, nodeIndex, signal, inputs, settings, context, geometry) {
    if (this.disposed) return Promise.reject(new Error('WASM package loader is disposed.'))
    if (signal?.aborted) return Promise.reject(new DOMException('Node cancelled.', 'AbortError'))
    const requestId = ++this.sequence
    return new Promise((resolve, reject) => {
      const data = { requestId, operation, manifest, url, nodeIndex, inputs, settings, context, geometry }
      const abort = () => {
        // The active worker can be blocked inside a synchronous native solve.
        // Queued requests have never entered that worker and can run after restart.
        if (this.active === job) this.stopWorker()
        this.finish(job, new DOMException('Node cancelled.', 'AbortError'))
      }
      const job = { data, resolve, reject, cleanup: () => signal?.removeEventListener('abort', abort) }
      this.pending.set(requestId, job)
      signal?.addEventListener('abort', abort, { once: true })
      if (this.pending.size === 1) queueMicrotask(() => this.dispatch())
    })
  }

  dispatch () {
    if (this.active || !this.pending.size) return
    const job = this.pending.values().next().value
    this.active = job
    try {
      if (!this.worker) {
        const worker = this.workerFactory()
        this.worker = worker
        worker.onmessage = ({ data }) => {
          if (worker !== this.worker || data.requestId !== this.active?.data.requestId) return
          if (!data.error) this.workerPackages.add(this.active.data.manifest)
          this.finish(this.active, data.error ? new Error(data.error) : null, data.result)
        }
        const failed = message => {
          if (worker !== this.worker) return
          this.stopWorker()
          if (this.active) this.finish(this.active, new Error(message))
        }
        worker.onerror = event => failed(event.message || 'WASM package worker failed.')
        worker.onmessageerror = () => failed('Invalid WASM package worker message.')
      }
      const timeout = job.data.operation === 'solve' ? this.solveTimeout : this.timeout
      if (timeout > 0) job.timer = setTimeout(() => {
        this.stopWorker()
        this.finish(job, new Error('WASM package worker timed out. Retry the request.'))
      }, timeout)
      const { manifest, ...message } = job.data
      if (this.workerPackages.has(manifest)) message.packageId = manifest.id
      else message.manifest = manifest
      this.worker.postMessage(message)
    } catch (error) { this.finish(job, error) }
  }

  finish (job, error, result) {
    clearTimeout(job.timer)
    job.cleanup()
    this.pending.delete(job.data.requestId)
    if (this.active === job) this.active = null
    if (error) job.reject(error)
    else job.resolve(result)
    if (this.pending.size) queueMicrotask(() => this.dispatch())
  }

  stopWorker () {
    this.worker?.terminate()
    this.worker = null
    this.geometryRefs = new WeakMap()
    this.workerPackages = new WeakSet()
  }

  reset (error = new Error('WASM package worker stopped.')) {
    this.stopWorker()
    for (const job of this.pending.values()) this.finish(job, error)
  }
  rememberGeometry (archive, entry) {
    let variants = this.geometryRefs.get(archive)
    if (!variants) this.geometryRefs.set(archive, variants = new Map())
    variants.delete(entry.signature)
    variants.set(entry.signature, entry)
    if (variants.size > 8) variants.delete(variants.keys().next().value)
  }
  async loadManifest (manifestURL) {
    manifestURL = packageURL(manifestURL, globalThis.location.href)
    const manifest = validateManifest(await fetchPackageFile(manifestURL, true))
    const url = packageURL(manifest.module, manifestURL)
    const existing = this.packages.get(manifest.id)
    if (existing && (existing.url !== url || JSON.stringify(existing.manifest) !== JSON.stringify(manifest))) throw new Error('Conflicting WASM package id: ' + manifest.id)
    await this.request('load', manifest, url)
    const record = { manifest, url }
    this.packages.set(manifest.id, record)
    return record
  }
  async loadAll (indexURL = '/nodec/packages/index.json', onLoad = () => {}) {
    indexURL = packageURL(indexURL, globalThis.location.href)
    const index = await fetchPackageFile(indexURL, true)
    if (index.schemaVersion !== 1 || !Array.isArray(index.packages) || index.packages.length > 128 || index.packages.some(p => typeof p !== 'string')) throw new Error('Invalid WASM package index.')
    const queue = [...new Set(index.packages)]
    const results = []
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
      while (queue.length) {
        const path = queue.shift()
        try {
          const record = await this.loadManifest(packageURL(path, indexURL))
          await onLoad(record)
          results.push({ id: record.manifest.id, status: 'loaded' })
        } catch (error) { results.push({ path, status: 'failed', error: error.message }) }
      }
    }))
    return results
  }
  async solve (id, nodeId, { signal, inputs, settings, context } = {}) {
    const record = this.packages.get(id)
    if (!record) throw new Error('WASM package has not been loaded: ' + id)
    const index = record.manifest.nodes.findIndex(n => n.id === nodeId)
    if (index < 0) throw new Error('Unknown node in WASM package: ' + nodeId)
    const send = (trees, geometry) => this.request('solve', record.manifest, record.url, index, signal, trees, settings, context, geometry)
    if (this.disposed || signal?.aborted) return send(inputs)
    if (id === 'nodemathc' && nodeId === listItemId && inputs?.length === 3) return selectListItem(inputs, send)
    const operation = record.manifest.nodes[index].execution?.operation
    if (!['native.solve', 'kuka.solve'].includes(operation) || !inputs) return send(inputs)
    const resources = [], slots = new Map()
    const pack = item => {
      const value = item?.kind === 'structRef' ? item.data : item
      if (!value || value.__kuka || !['panda.geometry', 'panda.pnurbs', 'panda.subd', 'panda.mesh', 'panda.curve', 'panda.surface', 'panda.brep'].includes(value.__geo)) return item
      if (operation === 'kuka.solve' && !['panda.curve', 'panda.mesh'].includes(value.__geo)) return item
      // Make2D additionally classifies extrusions and unsupported scene items.
      const make2d = nodeId === '96e40f6b-ba46-4102-bf15-ebf90471f4a0'
      if (make2d && ['panda.geometry', 'panda.pnurbs', 'panda.subd'].includes(value.__geo)) return item
      const extrusionToBrep = make2d && value.__geo === 'panda.surface'
      const archive = value.__geo === 'panda.surface' && value.trimmedFace || value.data
      if (typeof archive?.data !== 'string') return item
      const placement = value.pickTransform
      if (placement && (!Array.isArray(placement) || placement.length !== 16 || !placement.every(Number.isFinite))) return item
      const signature = JSON.stringify([archive.version, archive.archive3dm, archive.opennurbs, placement || null, extrusionToBrep])
      const attributes = meshAttributes(value)
      let variants = slots.get(archive)
      if (!variants) slots.set(archive, variants = new Map())
      let slot = variants.get(signature)
      if (slot === undefined || !sameAttributes(attributes, resources[slot].attributes)) {
        slot = resources.length
        variants.set(signature, slot)
        const cached = this.geometryRefs.get(archive)?.get(signature)
        const hit = cached && cached.bytes === archive.data && sameAttributes(attributes, cached.attributes)
        resources.push({ archive, placement: placement?.slice(), extrusionToBrep, signature, bytes: archive.data,
          attributes: hit ? cached.attributes : structuredClone(attributes), ref: hit ? cached.ref : null })
      }
      return { __geo: value.__geo, __archiveSlot: slot }
    }
    const trees = inputs.map(tree => tree && Object.fromEntries(Object.entries(tree).map(([key, [path, items]]) => [key, [path, items.map(pack)]])))
    const payload = missing => resources.map(({ archive, placement, extrusionToBrep, attributes, ref }, i) =>
      ref && !missing?.has(i) ? { ref } : { archive, placement, extrusionToBrep, attributes, ref })
    let result = await send(trees, payload())
    if (result.status === 'geometry-missing') result = await send(trees, payload(new Set(result.missing)))
    // The worker may restart again while the retry is queued.
    if (result.status === 'geometry-missing') result = await send(trees, resources)
    if (result.geometrySession) {
      resources.forEach(({ archive, signature, bytes, attributes }, i) => {
        this.rememberGeometry(archive, { signature, bytes, attributes, ref: [result.geometrySession, result.geometryIds[i]] })
      })
      for (const tree of result.outputs) for (const [, items] of Object.values(tree)) for (const item of items) {
        if (item?.data?.__nodecId) {
          const archive = item.data
          const ref = [result.geometrySession, archive.__nodecId]
          delete archive.__nodecId
          this.rememberGeometry(archive, { bytes: archive.data, attributes: structuredClone(meshAttributes(item)), signature: JSON.stringify([archive.version, archive.archive3dm, archive.opennurbs, null, false]), ref })
        }
        if (item?.__kuka?.recipe) item.__kuka.recipe.inputs = inputs
      }
      delete result.geometryIds
      delete result.geometrySession
    }
    return result
  }
  dispose () { this.disposed = true; this.reset(); this.packages.clear() }
}
