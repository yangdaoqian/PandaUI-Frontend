// The client dispatches one solve at a time and owns termination. Keep the
// package entry point, geometry handles and synchronous NodeC call in this worker.
const protocol = import('./NodePackageProtocol.mjs')
const packages = new Map()
let runtime

function getRuntime () {
  if (!runtime) {
    importScripts('NodeC.js', 'NodePackageExecution.js')
    runtime = self.createNodeC({ locateFile: name => new URL(name, self.location.href).href })
      .catch(error => { runtime = null; throw error })
  }
  return runtime
}

async function load (manifest, url) {
  const { validateManifest, packageURL, fetchPackageFile, instantiatePackage } = await protocol
  validateManifest(manifest)
  url = packageURL(url, self.location.href)
  const existing = packages.get(manifest.id)
  if (existing) {
    if (existing.url !== url || JSON.stringify(existing.manifest) !== JSON.stringify(manifest)) throw new Error('Conflicting WASM package id: ' + manifest.id)
    return existing
  }
  const api = await instantiatePackage(await fetchPackageFile(url), manifest)
  const record = { manifest, api, url }
  packages.set(manifest.id, record)
  return record
}

self.onmessage = async ({ data }) => {
  const { requestId, operation, packageId, url, nodeIndex, inputs, settings, context, geometry } = data
  try {
    if (!['load', 'solve'].includes(operation)) throw new Error('Unknown WASM package operation.')
    const record = data.manifest ? await load(data.manifest, url) : packages.get(packageId)
    if (!record) throw new Error('WASM package has not been loaded: ' + packageId)
    const { manifest, api } = record
    let result = { id: manifest.id, count: manifest.nodes.length, status: 'loaded' }
    if (operation === 'solve') {
      if (!Number.isInteger(nodeIndex) || nodeIndex < 0 || nodeIndex >= manifest.nodes.length) throw new Error('Invalid WASM node index.')
      const status = api.panda_solve(nodeIndex)
      const node = manifest.nodes[nodeIndex]
      if (status === 2 && node.status === 'implemented') {
        const module = await getRuntime()
        result = await self.PandaUIPackageExecution.executeAsync(module, {
          version: 1, operation: node.execution.operation, nodeId: node.id, inputs, settings, context, geometry
        })
      } else if (status === 1 && ['unavailable', 'pending'].includes(node.status)) {
        result = { status: 'unavailable', message: node.name + ': ' + (node.unavailableReason || 'No frontend solver is connected (' + manifest.name + ').') }
      } else throw new Error('Unexpected package execution status: ' + status)
    }
    self.postMessage({ requestId, result })
  } catch (error) { self.postMessage({ requestId, error: error.message || String(error) }) }
}
