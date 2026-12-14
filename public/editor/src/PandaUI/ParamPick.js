(function (global) {
  'use strict'
  // Bridge from the node editor to the host's 3D scene picker.
  //
  // The editor runs in an iframe. Picking is done by the host display pipeline:
  // the editor sends `pandaui-parameter-pick`, the host hides the editor, runs
  // the picker against the scene and replies with
  // `pandaui-parameter-picked`. Coordinates and geometry packets are produced by
  // the host, so the editor never guesses a scene position.
  var PandaUI = global.PandaUI
  if (!PandaUI) throw new Error('PandaUI runtime is not loaded.')

  // Types the host picker can read off scene geometry.
  var pickTypes = { rectangle: 'rectangle', point: 'point', line: 'line', circle: 'circle', curve: 'curve', surface: 'surface', brep: 'brep', mesh: 'mesh', pnurbs: 'pnurbs', geometry: 'geometry' }
  // Types the host can construct from mouse clicks on a construction plane.
  var drawTypes = { point: 'point', line: 'line', circle: 'circle', curve: 'curve', rectangle: 'rectangle' }

  var sessions = Object.create(null)
  var sequence = 0

  function parentWindow () {
    try { return global.parent && global.parent !== global ? global.parent : null } catch (_) { return null }
  }

  function normalize (type) {
    var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
    return Cast ? Cast.parse(type).key : String(type || '').toLowerCase()
  }

  function canPick (type) { return !!pickTypes[normalize(type)] }
  function canDraw (type) { return !!drawTypes[normalize(type)] }
  function pickTypeOf (type) { return pickTypes[normalize(type)] || null }

  function settle (token, result) {
    var session = sessions[token]
    if (!session) return false
    delete sessions[token]
    if (session.timer) clearTimeout(session.timer)
    session.resolve(result)
    return true
  }

  global.addEventListener('message', function (event) {
    var message = event.data
    if (!message || message.type !== 'pandaui-parameter-picked') return
    if (event.source !== parentWindow()) return
    settle(message.token, { cancelled: message.cancelled === true, values: Array.isArray(message.values) ? message.values : [] })
  })

  // Ask the host to run a pick or draw session. Resolves with the picked
  // geometry packets, or `{ cancelled: true }` when the user backs out.
  function request (options) {
    options = options || {}
    var type = normalize(options.type)
    var mode = options.mode === 'draw' ? 'draw' : 'pick'
    var available = mode === 'draw' ? drawTypes[type] : pickTypes[type]
    if (!available) return Promise.reject(new Error('The scene picker cannot ' + (mode === 'draw' ? 'draw ' : 'pick ') + 'a ' + (type || 'value') + '.'))
    var parent = parentWindow()
    if (!parent) return Promise.reject(new Error('Picking needs the 3D scene. Open the editor inside PandaUI.'))

    var token = 'param-' + (++sequence) + '-' + Date.now().toString(36)
    return new Promise(function (resolve, reject) {
      // A stalled host must not leave the dialog waiting forever.
      var timer = setTimeout(function () {
        delete sessions[token]
        reject(new Error('The scene picker did not respond.'))
      }, options.timeout || 300000)
      sessions[token] = { resolve: resolve, reject: reject, timer: timer }
      parent.postMessage({
        type: 'pandaui-parameter-pick',
        nodeId: options.nodeId == null ? '' : String(options.nodeId),
        token: token,
        pickType: available,
        mode: mode
      }, global.location.origin)
    })
  }

  function cancel (token) {
    var parent = parentWindow()
    if (!parent) return
    parent.postMessage({ type: 'pandaui-parameter-pick-cancel', token: token }, global.location.origin)
  }

  PandaUI.ParamPick = {
    canPick: canPick,
    canDraw: canDraw,
    pickTypeOf: pickTypeOf,
    request: request,
    cancel: cancel,
    // True when the host scene is reachable, so menus can say why it is disabled.
    available: function () { return !!parentWindow() },
    pickTypes: Object.keys(pickTypes),
    drawTypes: Object.keys(drawTypes)
  }
  global.PandaUIParamPick = PandaUI.ParamPick
})(typeof window !== 'undefined' ? window : globalThis)
