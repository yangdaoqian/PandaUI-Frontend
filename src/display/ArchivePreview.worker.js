/* global importScripts */
import { archivePreviewParts } from './ArchivePreviewParts.js'
import collectTransferables from '../import/collectTransferables.js'

importScripts('/nodec/NodeC.js')
let runtime
self.onmessage = async ({ data: { id, archive } }) => {
  let geometry
  try {
    runtime ??= self.createNodeC({ locateFile: name => '/nodec/' + name })
    const module = await runtime
    geometry = module.CommonObject.decode(archive)
    const parts = archivePreviewParts(module, geometry)
    self.postMessage({ id, parts }, collectTransferables(parts))
  } catch (error) {
    self.postMessage({ id, error: error.message || String(error) })
  } finally {
    geometry?.delete()
  }
}
