/* global globalThis */
// Bump when the worker output, sampling policy or prepared geometry layout changes.
export const ROBOT_RENDER_VERSION = 1
const DATABASE = 'PandaUI-RobotRenderCache'

export function robotRenderKey (sourceUrl, names, assetVersion = '') {
  const url = new URL(sourceUrl, globalThis.location?.href || 'http://localhost/').href
  return JSON.stringify([ROBOT_RENDER_VERSION, url, names, assetVersion])
}

export function sourceStamp (response) {
  const get = name => response.headers?.get?.(name) || ''
  return { etag: get('etag'), modified: get('last-modified'), length: get('content-length') }
}

export function sourceChanged (saved, current) {
  return ['etag', 'modified', 'length'].some(key => saved?.[key] && current?.[key] && saved[key] !== current[key])
}

export function validRobotRender (record, names) {
  const positions = value => value instanceof Float32Array && value.length % 3 === 0
  return record?.version === ROBOT_RENDER_VERSION && Array.isArray(record.definitions) &&
    record.definitions.length === names.length && Array.from(record.definitions).every((data, index) =>
    data?.name === names[index] && data.index === index && data.prepared === true &&
      Array.isArray(data.meshes) && Array.isArray(data.edgeGroups) &&
      data.meshes.every(mesh => positions(mesh.position) && positions(mesh.normal) &&
        mesh.normal.length === mesh.position.length && mesh.index == null) &&
      data.edgeGroups.every(edge => positions(edge.position) && edge.position.length % 6 === 0))
}

// Typed arrays are stored directly (structured clone), never JSON/base64. A single
// transaction commits only a complete robot. Connections close after each operation.
export class RobotRenderCache {
  async access (mode, action) {
    if (!globalThis.indexedDB) return null
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('assets')
      let blocked = false
      request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result) }
      request.onerror = () => reject(request.error)
      request.onblocked = () => { blocked = true; reject(new Error('Robot render cache is blocked.')) }
    })
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('assets', mode)
        const request = action(tx.objectStore('assets'))
        tx.oncomplete = () => resolve(request.result)
        tx.onabort = () => reject(tx.error || new Error('Robot render cache transaction aborted.'))
        tx.onerror = () => reject(tx.error)
      })
    } finally { db.close() }
  }

  get (key) { return this.access('readonly', store => store.get(key)) }
  put (key, record) { return this.access('readwrite', store => store.put(record, key)) }
}
