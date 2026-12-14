(function (global) {
  'use strict'
  function PandaUINamespace () { return (global.PandaUI = global.PandaUI || {}) }
  var active = null

  function ParamCast () { return global.PandaUIKernel && global.PandaUIKernel.ParamCast }
  function documentOf () { return global.document }

  function rawText (value) {
    if (value === undefined) return ''
    if (value === null) return 'null'
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') return String(value)
    if (Array.isArray(value) && value.every(function (item) { return typeof item === 'number' })) return value.join(',')
    try { return JSON.stringify(value) } catch (_) { return String(value) }
  }

  function treeText (value) {
    if (!value || !Array.isArray(value.datas)) return ''
    var paths = Array.isArray(value.path) ? value.path : []
    return value.datas.map(function (item, index) { return String(paths[index] || '{0}') + ' ' + rawText(item) }).join('\n')
  }

  function listText (value) {
    if (!Array.isArray(value)) return value === undefined ? '' : rawText(value)
    return value.map(rawText).join('\n')
  }

  function close () {
    if (!active) return
    var current = active
    active = null
    if (current.previousFocus && typeof current.previousFocus.focus === 'function') {
      try { current.previousFocus.focus({ preventScroll: true }) } catch (_) { current.previousFocus.focus() }
    }
    if (current.element && current.element.parentNode) current.element.parentNode.removeChild(current.element)
  }

  // Open a value dialog. Geometry types have no text form, so when a pick bridge
  // is available they skip the dialog entirely: the request goes straight to the
  // 3D scene. Returns a Promise for those, or the dialog element otherwise.
  function open (options) {
    options = options || {}
    var Cast = ParamCast()
    var document = documentOf()
    if (!document || !document.body) return null
    var mode = options.mode === 'tree' ? 'tree' : options.mode === 'list' ? 'list' : 'single'
    var type = options.type
    var typeLabel = Cast ? Cast.label(type) : String(type || 'Value')
    var pick = options.pick || null
    var typed = Cast && typeof Cast.canType === 'function' ? Cast.canType(type) : true
    // A geometry value only exists in the scene. Go straight there: a text field
    // could only ever store a string, and would look like a valid shape.
    if (!typed && pick && typeof pick.request === 'function') {
      var direct = pick.canPick ? 'pick' : (pick.canDraw ? 'draw' : null)
      if (direct) {
        close()
        return Promise.resolve()
          .then(function () { return pick.request(direct) })
          .then(function (result) {
            if (!result || result.cancelled || !result.values || !result.values.length) return null
            if (typeof pick.onPicked === 'function') pick.onPicked(result.values, { mode: direct, type: type })
            return result.values
          })
          .catch(function (failure) {
            if (typeof pick.onError === 'function') pick.onError(failure)
            return null
          })
      }
    }
    var title = options.title || ('Set ' + (mode === 'tree' ? typeLabel + ' Data' : mode === 'list' ? Cast ? Cast.pluralLabel(type) : typeLabel : typeLabel))

    var overlay = document.createElement('div')
    overlay.className = 'pandaui-param-dialog'
    overlay.setAttribute('role', 'presentation')
    var panel = document.createElement('div')
    panel.className = 'pandaui-param-dialog__panel'
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    panel.setAttribute('aria-labelledby', 'pandaui-param-dialog-title')
    overlay.appendChild(panel)

    var head = document.createElement('div')
    head.className = 'pandaui-param-dialog__head'
    var icon = document.createElement('canvas')
    icon.className = 'pandaui-param-dialog__icon'
    icon.width = 28
    icon.height = 28
    head.appendChild(icon)
    var heading = document.createElement('h2')
    heading.className = 'pandaui-param-dialog__title'
    heading.id = 'pandaui-param-dialog-title'
    heading.textContent = title
    head.appendChild(heading)
    var closeButton = document.createElement('button')
    closeButton.type = 'button'
    closeButton.className = 'pandaui-param-dialog__close'
    closeButton.setAttribute('aria-label', 'Close')
    closeButton.textContent = '×'
    head.appendChild(closeButton)
    panel.appendChild(head)

    var hint = document.createElement('p')
    hint.className = 'pandaui-param-dialog__hint'
    hint.textContent = options.hint || (mode === 'tree'
      ? 'One entry per line: {branch;path} value. Branches are kept as tree data.'
      : mode === 'list'
        ? 'One value per line. The list is used while the input is disconnected.'
        : 'The value is stored on the parameter and used while the input is disconnected.')
    panel.appendChild(hint)

    var field = document.createElement('label')
    field.className = 'pandaui-param-dialog__field'
    var fieldLabel = document.createElement('span')
    fieldLabel.className = 'pandaui-param-dialog__field-label'
    fieldLabel.textContent = typeLabel
    field.appendChild(fieldLabel)
    var editor
    if (mode === 'single' && !(options.multiline || (typeof options.value === 'string' && options.value.length > 60))) {
      editor = document.createElement('input')
      editor.type = 'text'
      editor.className = 'pandaui-param-dialog__input'
      editor.value = options.value === undefined || options.value === null ? '' : rawText(options.value)
    } else {
      editor = document.createElement('textarea')
      editor.className = 'pandaui-param-dialog__input'
      editor.rows = mode === 'single' ? 3 : 6
      editor.spellcheck = false
      editor.value = mode === 'tree' ? treeText(options.value) : mode === 'list' ? listText(options.value) : (options.value == null ? '' : rawText(options.value))
    }
    editor.setAttribute('aria-label', typeLabel)
    if (options.placeholder) editor.placeholder = options.placeholder
    field.appendChild(editor)
    panel.appendChild(field)

    var error = document.createElement('div')
    error.className = 'pandaui-param-dialog__error'
    error.setAttribute('role', 'alert')
    panel.appendChild(error)

    var actions = document.createElement('div')
    actions.className = 'pandaui-param-dialog__actions'
    var clearButton = document.createElement('button')
    clearButton.type = 'button'
    clearButton.className = 'pandaui-param-dialog__button'
    clearButton.textContent = 'Clear'
    clearButton.disabled = typeof options.onClear !== 'function'
    actions.appendChild(clearButton)
    // Geometry values come from the 3D scene: pick existing geometry or draw new
    // geometry with the mouse. The dialog closes first so the host can hand the
    // scene over, then reopens with the result.
    var pick = options.pick || null
    var pickButton = null
    var drawButton = null
    if (pick && typeof pick.request === 'function') {
      if (pick.canPick) {
        pickButton = document.createElement('button')
        pickButton.type = 'button'
        pickButton.className = 'pandaui-param-dialog__button'
        pickButton.textContent = 'Pick from Scene'
        pickButton.title = 'Choose ' + typeLabel + ' geometry in the 3D scene'
        actions.appendChild(pickButton)
      }
      if (pick.canDraw) {
        drawButton = document.createElement('button')
        drawButton.type = 'button'
        drawButton.className = 'pandaui-param-dialog__button'
        drawButton.textContent = 'Draw ' + typeLabel
        drawButton.title = 'Draw ' + typeLabel + ' with the mouse on a construction plane'
        actions.appendChild(drawButton)
      }
    }
    var spacer = document.createElement('span')
    spacer.className = 'pandaui-param-dialog__spacer'
    actions.appendChild(spacer)
    var cancelButton = document.createElement('button')
    cancelButton.type = 'button'
    cancelButton.className = 'pandaui-param-dialog__button'
    cancelButton.textContent = 'Cancel'
    actions.appendChild(cancelButton)
    var applyButton = document.createElement('button')
    applyButton.type = 'button'
    applyButton.className = 'pandaui-param-dialog__button pandaui-param-dialog__button--primary'
    applyButton.textContent = options.applyLabel || (mode === 'single' ? 'Set Value' : 'Set Values')
    actions.appendChild(applyButton)
    panel.appendChild(actions)

    document.body.appendChild(overlay)

    function paintIcon () {
      var context = icon.getContext && icon.getContext('2d')
      var Icons = PandaUINamespace().ParamIcons
      if (!context || !Icons) return
      context.clearRect(0, 0, icon.width, icon.height)
      Icons.drawChip(context, type, 14, 14, 18, { fill: options.color || '#4b6a7d', persistent: options.persistent === true, scale: 1 })
    }

    function apply () {
      var Parser = ParamCast()
      if (!Parser) { finish(); return }
      var result
      if (mode === 'tree') result = Parser.parseTreeText(editor.value, type)
      else if (mode === 'list') result = Parser.parseListText(editor.value, type)
      else result = Parser.parseText(editor.value, type)
      if (!result.ok) {
        error.textContent = result.error
        editor.setAttribute('aria-invalid', 'true')
        editor.focus()
        return
      }
      editor.removeAttribute('aria-invalid')
      error.textContent = ''
      if (typeof options.onCommit === 'function') options.onCommit(result.value, { mode: mode, type: type })
      finish()
    }

    function finish () {
      cleanup()
      close()
    }

    function onKeydown (event) {
      if (event.key === 'Escape') { event.preventDefault(); finish(); return }
      if (event.key === 'Enter' && !event.shiftKey && (event.ctrlKey || event.metaKey || editor.tagName === 'INPUT')) {
        event.preventDefault()
        apply()
      }
    }

    function onOverlayPointer (event) { if (event.target === overlay) finish() }
    function cleanup () {
      overlay.removeEventListener('pointerdown', onOverlayPointer)
      panel.removeEventListener('keydown', onKeydown)
      applyButton.removeEventListener('click', apply)
      cancelButton.removeEventListener('click', finish)
      clearButton.removeEventListener('click', clear)
      closeButton.removeEventListener('click', finish)
      if (pickButton) pickButton.removeEventListener('click', startPick)
      if (drawButton) drawButton.removeEventListener('click', startDraw)
    }
    function clear () {
      if (typeof options.onClear !== 'function') return
      options.onClear()
      finish()
    }
    // Close before asking the host, so the editor does not sit in front of the
    // scene while the user is picking.
    function runPick (mode) {
      finish()
      Promise.resolve()
        .then(function () { return pick.request(mode) })
        .then(function (result) {
          if (!result || result.cancelled) return
          if (!result.values || !result.values.length) return
          if (typeof pick.onPicked === 'function') pick.onPicked(result.values, { mode: mode, type: type })
        })
        .catch(function (failure) {
          if (typeof pick.onError === 'function') pick.onError(failure)
        })
    }
    function startPick () { runPick('pick') }
    function startDraw () { runPick('draw') }

    overlay.addEventListener('pointerdown', onOverlayPointer)
    panel.addEventListener('keydown', onKeydown)
    applyButton.addEventListener('click', apply)
    cancelButton.addEventListener('click', finish)
    clearButton.addEventListener('click', clear)
    closeButton.addEventListener('click', finish)
    if (pickButton) pickButton.addEventListener('click', startPick)
    if (drawButton) drawButton.addEventListener('click', startDraw)

    paintIcon()
    active = { element: overlay, previousFocus: document.activeElement }
    editor.focus()
    if (typeof editor.select === 'function') editor.select()
    return { close: finish, apply: apply }
  }

  PandaUINamespace().ParamDataDialog = { open: open, close: close }
  global.PandaUIParamDataDialog = PandaUINamespace().ParamDataDialog
})(typeof window !== 'undefined' ? window : globalThis)
