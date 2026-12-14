(function (global) {
  'use strict'
  var kernel = global.PandaUIKernel = global.PandaUIKernel || {}
  function SolutionScheduler (document) {
    this.document = document
    this.pendingPreviews = new Map()
    this.previewGeneration = 0
    this.abortGeneration = 0
    this.previewsReady = false
    this.awaitingPreview = false
    this.widgetNotifications = new Map()
    this.previewTasks = new Map()
    this.previewByteLimit = previewTransportLimit
  }

  // Stage viewport work alongside the owning node's output transaction.
  function stagePreview (node, key, command) {
    var transaction = node && node._outputRefreshTransaction
    if (!transaction || node.graph !== global.graph || global.parent === global) return false
    if (transaction.token !== node.graph._solutionToken) return true
    var commands = transaction.previews.get(key)
    if (!commands) transaction.previews.set(key, commands = [])
    commands.push(command)
    return true
  }
  global.PandaUIDeferNodePreview = stagePreview
  var expandedCommands = null
  var previewTransportLimit = 10 * 1024 * 1024

  function payloadBytes (value) {
    if (!value || typeof value !== 'object') return typeof value === 'string' ? value.length : 0
    if (typeof value.byteLength === 'number') return value.byteLength
    if (Array.isArray(value) && typeof value[0] === 'number') return value.length * 8
    return Object.values(value).reduce(function (total, child) { return total + payloadBytes(child) }, 0)
  }
  function descriptorBytes (preview) {
    return preview ? 4 * ((preview.positionCount || 0) + (preview.normalCount || 0) + (preview.indexCount || 0)) : 0
  }
  function itemBytes (item) {
    var bytes = descriptorBytes(item.preview) + payloadBytes(item.sceneGeometry)
    if (item.renderParts) item.renderParts.forEach(function (part) { bytes += descriptorBytes(part.preview) })
    return Math.max(1, bytes)
  }

  SolutionScheduler.prototype.trackPreviewTask = function (node, cancel, meshing) {
    var tasks = this.previewTasks.get(node)
    if (!tasks) this.previewTasks.set(node, tasks = new Set())
    tasks.add(cancel)
    var timing
    if (meshing) {
      timing = node._meshTiming
      if (!timing || timing.generation !== this.previewGeneration) {
        timing = node._meshTiming = { generation: this.previewGeneration, started: performance.now(), pending: 0, elapsed: 0, outcome: 'complete' }
      }
      if (timing.pending++ === 0) {
        node.setDirtyCanvas()
        timing.timer = global.setInterval(function () { node.setDirtyCanvas() }, 100)
      }
    }
    return function (outcome) {
      if (!tasks.delete(cancel)) return
      if (timing) {
        if (outcome && outcome !== 'complete') timing.outcome = outcome
        if (--timing.pending === 0) {
          global.clearInterval(timing.timer)
          timing.elapsed = performance.now() - timing.started
          node.setDirtyCanvas()
        }
      }
      if (!tasks.size && this.previewTasks.get(node) === tasks) this.previewTasks.delete(node)
    }.bind(this)
  }
  SolutionScheduler.prototype.discardNodePreviews = function (node, removed) {
    var ports = this.pendingPreviews.get(node)
    if (!removed && ports) ports.forEach(function (_, port) {
      if (typeof port === 'number') (node._interruptedPreviewPorts || (node._interruptedPreviewPorts = new Set())).add(port)
    })
    this.pendingPreviews.delete(node)
    var tasks = this.previewTasks.get(node)
    this.previewTasks.delete(node)
    if (tasks) tasks.forEach(function (cancel) { cancel(removed) })
    if (removed && this.document === global.graph && global.parent && global.parent !== global) {
      var marker = { nodeId: String(node.id) }
      if (global.parent.PandaUIClearNodePreview) global.parent.PandaUIClearNodePreview(marker)
      else global.parent.postMessage({ type: 'pandaui-clear-param-preview', marker: marker }, global.location.origin)
    }
  }
  SolutionScheduler.prototype.beginPreviewGeneration = function () {
    this.previewGeneration++
    this.previewsReady = this.awaitingPreview = false
    this.lastPreviewJob = null
    // Unchanged branches can rebuild their incomplete buffer from the last
    // committed output. Never run their geometry solver or replay transforms
    // that have already been applied. Dirty branches are discarded before solve.
    this.pendingPreviews.forEach(function (ports) {
      ports.forEach(function (job, port) {
        if (typeof port === 'number') ports.set(port, { commands: job.commands, command: 0, item: 0 })
        else job.item = 0
      })
    })
    Array.from(this.previewTasks.keys()).forEach(function (node) {
      this.discardNodePreviews(node)
      if (node.graph === this.document) this.document._dirty.add(String(node.id))
    }, this)
  }

  SolutionScheduler.prototype.abortPreviews = function () {
    this.previewGeneration++
    this.previewsReady = this.awaitingPreview = false
    this.lastPreviewJob = null
    var owners = new Set([...this.pendingPreviews.keys(), ...this.previewTasks.keys()])
    owners.forEach(function (node) {
      this.discardNodePreviews(node, false)
      if (node.graph === this.document) this.document._dirty.add(String(node.id))
    }, this)
  }

  // Keep each viewport message within one preview pack. The previous path
  // sent one item at a time while retaining the complete pack array, which
  // repeatedly cloned the same packed bytes for large output trees. Items
  // keep their ids, source indices and node metadata, so picking and node
  // highlighting remain independent after batching.
  function previewBatch (buffer, start, remainingBytes) {
    var items = buffer && buffer.items
    if (!Array.isArray(items) || start >= items.length) return { buffer: buffer, end: start }
    var packs = Array.isArray(buffer.packs) && buffer.packs.length ? buffer.packs : null
    var used = new Map()
    var bytes = 0
    var end = start
    while (end < items.length) {
      var item = items[end]
      var sourcePack = Number.isInteger(item && item.packIndex) ? item.packIndex : -1
      var pack = packs && sourcePack >= 0 ? packs[sourcePack] : { data: buffer.data }
      var itemSize = itemBytes(item)
      if (bytes + itemSize > remainingBytes && (end > start || remainingBytes < previewTransportLimit)) break
      used.set(sourcePack, pack)
      bytes += itemSize
      end++
    }
    if (end === start) return null

    if (!packs || used.size === 1 && used.has(-1)) {
      return {
        buffer: Object.assign({}, buffer, { items: items.slice(start, end) }),
        end: end, bytes: bytes
      }
    }

    var selectedPacks = Array.from(used.values())
    var packIndexes = new Map()
    Array.from(used.keys()).forEach(function (sourcePack, index) { packIndexes.set(sourcePack, index) })
    var selectedItems = items.slice(start, end).map(function (item) {
      var copy = Object.assign({}, item)
      copy.packIndex = packIndexes.get(Number.isInteger(item && item.packIndex) ? item.packIndex : -1)
      return copy
    })
    return {
      buffer: Object.assign({}, buffer, {
        data: selectedPacks[0] && selectedPacks[0].data ? selectedPacks[0].data : buffer.data,
        packs: selectedPacks,
        items: selectedItems,
        byteLength: bytes
      }),
      end: end, bytes: bytes
    }
  }

  global.PandaUIPostNodePreview = function (node, message) {
    if (!node || !node.graph || node.graph.getNodeById(node.id) !== node) return
    if (expandedCommands) { expandedCommands.push(message); return }
    var port = message.marker || message.display || message
    var key = message.type.indexOf('pandaui-transform-display-buffer') === 0 || port.portIndex == null ? message.type : port.portIndex
    if (!stagePreview(node, key, message) && global.parent && global.parent !== global) {
      global.parent.postMessage(Object.assign({}, message, { previewOwner: String(node.id), previewOwnerSerial: node._previewOwnerSerial, previewGeneration: node.graph.scheduler.previewGeneration, previewDocument: node.graph.documentId }), global.location.origin)
    }
  }
  SolutionScheduler.prototype.commitPreviews = function (node, groups) {
    if (node._interruptedPreviewPorts) node._interruptedPreviewPorts.forEach(function (port) {
      var commands = groups.get(port) || []
      commands.push({ type: 'pandaui-clear-param-preview', marker: { nodeId: String(node.id), portIndex: port } })
      groups.set(port, commands)
    })
    delete node._interruptedPreviewPorts
    if (!groups.size || node.graph !== this.document) return
    var ports = this.pendingPreviews.get(node)
    // Touched nodes follow the current solution's topological commit order.
    this.pendingPreviews.delete(node)
    this.pendingPreviews.set(node, ports || (ports = new Map()))
    groups.forEach(function (commands, port) {
      ports.set(port, { commands: commands, command: 0, item: 0 })
    })
  }
  SolutionScheduler.prototype.nextPreview = function (generation, remainingBytes) {
    this.lastPreviewBytes = 0
    if (!this.previewsReady || generation !== this.previewGeneration) return null
    var node = this.pendingPreviews.keys().next().value
    if (!node) return null
    var ports = this.pendingPreviews.get(node)
    var port = ports.keys().next().value
    var job = ports.get(port)
    this.lastPreviewJob = job
    var command = job.commands[job.command]
    if (typeof command === 'function' && !job.expanded) {
      expandedCommands = []
      try { command() } catch (error) { console.error('Unable to prepare node preview', error) } finally {
        job.expanded = expandedCommands
        expandedCommands = null
      }
      job.part = 0
      if (generation !== this.previewGeneration) return null
    }
    var message = job.expanded ? job.expanded[job.part] : command
    if (message && message.display) {
      var param = port >= 0 ? node.outputs[port] : node.inputs[-1000 - port]
      if (param && param.getPreviewAttributes) {
        message = Object.assign({}, message, { display: Object.assign({}, message.display, { previewVisibility: param.getPreviewAttributes() }) })
      }
    }
    var buffer = message && message.buffer
    if (buffer && buffer.items && buffer.items.length) {
      // Share one immutable batch with the same-origin viewport. A batch is
      // limited to the existing 10 MiB pack boundary and can contain all
      // items that use the same pack. This avoids cloning the same packed
      // bytes once per object while preserving every item id for picking.
      var index = job.item
      var batch = previewBatch(buffer, index, remainingBytes == null ? previewTransportLimit : remainingBytes)
      if (!batch) return null
      message = Object.assign({}, message, {
        buffer: batch.buffer,
        previewContinuation: index > 0
      })
    }
    if (remainingBytes != null) {
      this.lastPreviewBytes = batch ? batch.bytes : Math.max(1, payloadBytes(message))
      if (remainingBytes < this.previewByteLimit && this.lastPreviewBytes > remainingBytes) return null
    }
    if (batch) job.item = batch.end
    if (!buffer || !buffer.items || job.item >= buffer.items.length) {
      job.item = 0
      if (job.expanded && ++job.part < job.expanded.length) {
        job.expanded[job.part - 1] = null
        return message
      }
      job.expanded = null
      job.command++
      if (job.command === job.commands.length) {
        ports.delete(port)
        job.complete = true
      }
      if (!ports.size) this.pendingPreviews.delete(node)
    }
    return message || false
  }
  SolutionScheduler.prototype.finishPreviews = function (generation) {
    if (generation !== this.previewGeneration || !this.awaitingPreview) return
    this.lastPreviewJob = null
    this.awaitingPreview = false
    var graph = this.document
    if (graph.stepMode && graph._sliderSteps.length && !graph._isSolving) graph.requestSolution()
  }
  SolutionScheduler.prototype.publishPreviews = function () {
    this.previewsReady = true
    if (this.pendingPreviews.size && global.parent && global.parent !== global) {
      this.awaitingPreview = true
      global.parent.postMessage({ type: 'pandaui-solution-previews-ready', generation: this.previewGeneration }, global.location.origin)
    }
  }
  var methods = {}
  methods.interactiveEdit = function (callback) {
    this._interactionDepth++
    try { return callback() } finally { this._interactionDepth-- }
  }
  methods.notifyWidgetChange = function (node, key, notify) {
    if (!this.stepMode || (!this._isSolving && !this.scheduler.awaitingPreview)) { notify(); return }
    var notifications = this.scheduler.widgetNotifications
    var changes = notifications.get(node)
    if (!changes) notifications.set(node, changes = new Map())
    changes.set(key, notify)
  }
  methods.enqueueSliderValue = function (node, value) {
    if (!node || node.graph !== this || !Number.isFinite(value)) return
    return this.enqueueInteraction(node, value)
  }
  methods.enqueueInteraction = function (node, value) {
    if (!node || node.graph !== this) return
    if (!this.stepMode) {
      this.invalidateNode(node, { propagate: true, schedule: false, reason: 'interaction-input' })
      return
    }
    // Fixed 30 ms windows, not a trailing debounce: continuous drags still run.
    // Keep at most one pending update per node even if the solver is slower.
    if (!this._sliderSteps.length) this._interactionDue = Math.max(Date.now() + 30, this._lastInteractionStarted + 30)
    var existing = this._sliderSteps.find(function (step) { return step.node === node })
    if (existing) existing.value = value
    else this._sliderSteps.push({ node: node, value: value })
    if (!this._isSolving) this.requestSolution()
  }
  methods.requestSolution = function () {
    if (this._isSolving) interruptSolution.call(this)
    if (!this.stepMode || this._batchDepth > 0) return this._solutionPromise || this._flushPromise
    this._solutionRequested = true
    if (this._flushPromise) return this._flushPromise
    var pending = Promise.resolve().then(async function () {
      try {
        if (this._solutionPromise) await this._solutionPromise
        while (this._solutionRequested && this.stepMode && this._batchDepth === 0) {
          await this.flushDirty()
        }
      } finally {
        this._flushPromise = null
      }
    }.bind(this))
    this._flushPromise = pending
    return pending
  }
  methods.flushDirty = function () {
    if (this._isSolving) return this._solutionPromise || Promise.resolve()
    // Install the completion promise before a synchronous node or hook can abort.
    var finish, fail
    var pending = new Promise(function (resolve, reject) { finish = resolve; fail = reject })
    this._solutionPromise = pending
    var clear = function () { if (this._solutionPromise === pending) this._solutionPromise = null }.bind(this)
    pending.then(clear, clear)
    this.runDirtySolution().then(finish, fail)
    return pending
  }
  function waitForTimer (graph, delay) {
    return new Promise(function (resolve) {
      var timer = setTimeout(finish, delay)
      function finish () {
        clearTimeout(timer)
        graph._solutionWake = null
        resolve()
      }
      graph._solutionWake = finish
    })
  }
  function yieldToHost (graph) {
    if (global.scheduler && global.scheduler.yield) return global.scheduler.yield()
    return waitForTimer(graph, 0)
  }
  methods.runDirtySolution = async function () {
    this._isSolving = true
    this._solutionRequested = false
    var token = ++this._solutionToken
    var startedAt = Date.now()
    try {
      do {
        this.scheduler.beginPreviewGeneration()
        if (this._sliderSteps.length && this._interactionDue > Date.now()) {
          await waitForTimer(this, Math.max(0, this._interactionDue - Date.now()))
        }
        if (token !== this._solutionToken) break
        var notifications = this.scheduler.widgetNotifications
        this.scheduler.widgetNotifications = new Map()
        this.interactiveEdit(function () {
          notifications.forEach(function (changes, node) {
            if (node.graph === this) changes.forEach(function (notify) {
              if (token === this._solutionToken) notify()
            }, this)
          }, this)
        }.bind(this))
        if (token !== this._solutionToken) break
        var steps = this._sliderSteps.splice(0).filter(function (step) { return step.node.graph === this }, this)
        this._activeInteractionSteps = steps
        if (steps.length) {
          this._lastInteractionStarted = Date.now()
          this._solutionRequested = false
          steps.forEach(function (step) {
            if (step.value !== undefined) step.node._queuedSliderValue = step.value
            this.invalidateNode(step.node, { propagate: true, schedule: false, reason: 'interaction-batch' })
          }, this)
        }
        try {
          var dirty = new Set(this._dirty); this._dirty.clear()
          var nodes = this.topologicalNodes().filter(function (node) { return dirty.has(String(node.id)) })
          nodes.forEach(function (node) {
            if (this.scheduler.pendingPreviews.has(node)) this.scheduler.discardNodePreviews(node)
          }, this)
          var i = 0
          try {
            while (i < nodes.length && token === this._solutionToken) {
              await this.executeNode(nodes[i], token)
              if (token !== this._solutionToken) break
              i++
              if (i < nodes.length) await yieldToHost(this)
            }
          } finally {
            for (; i < nodes.length; i++) {
              if (nodes[i].graph === this) this._dirty.add(String(nodes[i].id))
            }
          }
          if (token === this._solutionToken) this.scheduler.publishPreviews()
        } finally {
          steps.forEach(function (step) { delete step.node._queuedSliderValue })
          this._activeInteractionSteps = []
        }
        if (this._sliderSteps.length && token === this._solutionToken && this.stepMode) await yieldToHost(this)
      } while (this._sliderSteps.length && token === this._solutionToken && this.stepMode)
    } finally {
      this.elapsed_time = (Date.now() - startedAt) / 1000
      this.globaltime += this.elapsed_time
      this._isSolving = false
      this._nodes.forEach(function (node) {
        if (node._executionState === 'aborting') {
          if (typeof node.setExecutionState === 'function') node.setExecutionState('ready')
          else node._executionState = 'ready'
        }
        node._executionCancellationRequested = false
      })
      if (this.stepMode && this._sliderSteps.length) this.requestSolution()
    }
  }
  methods.solveAll = async function () {
    if (this._isSolving && this._solutionPromise) {
      var generation = this.scheduler.abortGeneration
      var previousToken = this._solutionToken
      await this._solutionPromise
      if (previousToken !== this._solutionToken && this.stepMode && this._flushPromise) await this._flushPromise
      if (generation !== this.scheduler.abortGeneration) return
    }
    this._nodes.forEach(function (node) { this._dirty.add(String(node.id)) }, this)
    return this.flushDirty()
  }
  methods.newSolution = methods.solveAll
  methods.abortSolution = function () {
    this._solutionRequested = false
    this.scheduler.abortGeneration++
    this.scheduler.abortPreviews()
    interruptSolution.call(this)
    return this._solutionPromise || this._flushPromise || Promise.resolve()
  }
  function interruptSolution () {
    this._solutionToken++
    // Explicit stop, graph edits and undo discard obsolete drag events. Retain
    // a dirty latest value so resuming cannot leave an intermediate output.
    this.scheduler.widgetNotifications.clear()
    var steps = this._sliderSteps.splice(0)
    steps = steps.concat(this._activeInteractionSteps)
    if (this._solutionWake) this._solutionWake()
    var sources = new Set(steps.map(function (step) { return step.node }))
    sources.forEach(function (node) {
      if (node.graph === this) this.invalidateNode(node, { propagate: true, schedule: false, reason: 'slider-cancelled' })
    }, this)
    this._nodes.forEach(function (node) {
      var active = node._activeExecutionContext || node._executionAbort || node._executionState === 'running'
      if (!active || node._executionCancellationRequested) return
      node._executionCancellationRequested = true
      if (node._outputRefreshTransaction) node._outputRefreshTransaction.rollback()
      if (typeof node.setExecutionState === 'function') node.setExecutionState('aborting')
      if (node._activeExecutionContext && node._activeExecutionContext.abortController) node._activeExecutionContext.abortController.abort()
      if (node._executionAbort && !node._executionAbort.signal.aborted) node._executionAbort.abort()
      if (node._executionContext && node._executionContext.cancel) node._executionContext.cancel('document-changed')
      if (typeof node.onExecutionCancelled === 'function') node.onExecutionCancelled()
    })
  }
  Object.keys(methods).forEach(function (name) {
    SolutionScheduler.prototype[name] = function () { return methods[name].apply(this.document, arguments) }
  })
  kernel.SolutionScheduler = SolutionScheduler
  kernel.installSolutionScheduler = function (GraphDocument) {
    Object.keys(methods).forEach(function (name) {
      GraphDocument.prototype[name] = function () { return this.scheduler[name].apply(this.scheduler, arguments) }
    })
  }
})(typeof window !== 'undefined' ? window : globalThis)
