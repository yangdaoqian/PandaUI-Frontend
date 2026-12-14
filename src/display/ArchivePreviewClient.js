// A single reusable NodeC heap bounds concurrent preview meshing across graphs.
// Terminating the active worker also interrupts synchronous native code.
const pending = new Set()
let worker = null
let active = null
let sequence = 0

function abortError () {
  return new DOMException('Archive preview cancelled.', 'AbortError')
}

export function throwIfPreviewAborted (signal) {
  if (signal?.aborted) throw abortError()
}

function finish (job, error, parts) {
  pending.delete(job)
  job.signal?.removeEventListener('abort', job.abort)
  if (active === job) {
    active = null
    if (worker) worker.onmessage = worker.onerror = worker.onmessageerror = null
    if (error) {
      worker?.terminate()
      worker = null
    }
  }
  if (error) job.reject(error)
  else job.resolve(parts)
  // A solve may abort many jobs in the same event. Let all cancellations
  // complete before starting the next native call.
  if (pending.size && !active) queueMicrotask(dispatch)
}

function dispatch () {
  if (active || !pending.size) return
  const job = pending.values().next().value
  pending.delete(job)
  active = job
  try {
    worker ??= new Worker(new URL('./ArchivePreview.worker.js', import.meta.url))
    worker.onmessage = ({ data }) => {
      if (active !== job || data.id !== job.id) return
      finish(job, data.error ? new Error(data.error) : null, data.parts)
    }
    worker.onerror = event => {
      if (active === job) finish(job, new Error(event.message || 'Archive preview worker stopped.'))
    }
    worker.onmessageerror = () => {
      if (active === job) finish(job, new Error('Unable to read archive preview buffers.'))
    }
    worker.postMessage({ id: job.id, archive: job.archive })
  } catch (error) {
    finish(job, error)
  }
}

export function requestArchivePreview (archive, signal) {
  return new Promise((resolve, reject) => {
    throwIfPreviewAborted(signal)
    const job = { id: ++sequence, archive, signal, resolve, reject }
    job.abort = () => finish(job, abortError())
    signal?.addEventListener('abort', job.abort, { once: true })
    pending.add(job)
    dispatch()
  })
}
