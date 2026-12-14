(function (global) {
  'use strict'
  // Resolve PandaUI lazily: this file may load before or after the runtime and
  // must attach to whichever object ultimately owns the namespace.
  function PandaUI () { return (global.PandaUI = global.PandaUI || {}) }

  // Port glyphs follow the Grasshopper parameter language: a coloured tile per
  // parameter kind plus a compact symbol, so a graph reads at a glance without
  // opening menus. Everything is drawn from paths; no icon assets are required.
  // Types without a dedicated glyph are drawn as a neutral tile; the editor's
  // port-type spellings are covered by scripts/test-param-cast.js.
  var genericFallbacks = Object.assign(Object.create(null), {
    complex: true,
    culture: true,
    binding: true,
    config: true,
    display_buffer_marker: true,
    scene_object: true,
    pnurbs: true,
    subd: true
  })

  function keyOf (type) {
    var Cast = global.PandaUIKernel && global.PandaUIKernel.ParamCast
    var key = Cast ? Cast.parse(type).key : String(type || 'generic')
    // Legacy spellings that predate the parameter vocabulary.
    if (key === 'three_transform') return 'transform'
    if (genericFallbacks[key]) return 'generic'
    return key
  }

  function roundRect (context, x, y, width, height, radius) {
    var value = Math.max(0, Math.min(radius, width / 2, height / 2))
    if (typeof context.roundRect === 'function') { context.roundRect(x, y, width, height, value); return }
    context.moveTo(x + value, y)
    context.arcTo(x + width, y, x + width, y + height, value)
    context.arcTo(x + width, y + height, x, y + height, value)
    context.arcTo(x, y + height, x, y, value)
    context.arcTo(x, y, x + width, y, value)
  }

  function stroke (context, points, close) {
    context.beginPath()
    context.moveTo(points[0][0], points[0][1])
    for (var index = 1; index < points.length; index++) context.lineTo(points[index][0], points[index][1])
    if (close) context.closePath()
    context.stroke()
  }

  function line (context, x1, y1, x2, y2) { stroke(context, [[x1, y1], [x2, y2]], false) }

  // Stroke a quadratic from `from` to `to` that passes through `mid` halfway along.
  // The control point that makes a quadratic pass through M is 2M - (A + B) / 2.
  function curveThrough (context, from, mid, to) {
    context.quadraticCurveTo(
      2 * mid[0] - (from[0] + to[0]) / 2,
      2 * mid[1] - (from[1] + to[1]) / 2,
      to[0], to[1]
    )
  }

  function dot (context, x, y, radius) {
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.fill()
  }

  function text (context, value, fontSize) {
    context.font = '600 ' + fontSize + 'px Arial, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(value, 0, 0.5, 15)
  }

  // Each painter draws inside a 16 x 16 box centred on the origin.
  var painters = {
    number: function (context) { text(context, '1.5', 8.4) },
    integer: function (context) { text(context, '1', 11) },
    boolean: function (context) {
      stroke(context, [[-5.5, 0.5], [-1.8, 4], [5.5, -4.5]], false)
    },
    string: function (context) { text(context, 'A', 10.5) },
    point: function (context) {
      line(context, -5.5, 0, 5.5, 0)
      line(context, 0, -5.5, 0, 5.5)
      dot(context, 0, 0, 2)
    },
    vector: function (context) {
      line(context, -5.5, 4.5, 5, -4)
      stroke(context, [[5, -4], [1.2, -3], [4, -0.2]], false)
    },
    plane: function (context) {
      stroke(context, [[0, -5.5], [5.5, -2], [0, 1.5], [-5.5, -2]], true)
      line(context, 0, -5.5, 0, 1.5)
    },
    line: function (context) {
      line(context, -5.5, 4.5, 5.5, -4.5)
      dot(context, -5.5, 4.5, 1.3)
      dot(context, 5.5, -4.5, 1.3)
    },
    circle: function (context) {
      context.beginPath()
      context.arc(0, 0, 4.6, 0, Math.PI * 2)
      context.stroke()
      dot(context, 0, 0, 1.1)
    },
    curve: function (context) {
      context.beginPath()
      context.moveTo(-5.8, 2.8)
      context.bezierCurveTo(-3, -5.5, 2.4, 5.5, 5.8, -2.6)
      context.stroke()
    },
    // A curved 2x2 patch: four cells, a curved outline and one interior row plus one
    // interior column. The right, top and bottom edges bow outward while the left edge
    // bows inward, so the silhouette reads as a piece of a curved surface rather than a
    // flat rectangle. Corners and edge midpoints are shared between the fill, the
    // outline and the grid, so all three line up exactly.
    surface: function (context) {
      var topLeft = [-4.4, -3.8]
      var topRight = [3.2, -5.0]
      var bottomRight = [5.2, 2.4]
      var bottomLeft = [-2.4, 5.0]
      var topMid = [-0.6, -5.2]
      var rightMid = [5.2, -1.4]
      var bottomMid = [1.4, 4.6]
      var leftMid = [-2.7, 0.6] // concave: pulled toward the body
      var centre = [0.4, -0.3]

      function outline () {
        context.beginPath()
        context.moveTo(topLeft[0], topLeft[1])
        curveThrough(context, topLeft, topMid, topRight)
        curveThrough(context, topRight, rightMid, bottomRight)
        curveThrough(context, bottomRight, bottomMid, bottomLeft)
        curveThrough(context, bottomLeft, leftMid, topLeft)
        context.closePath()
      }

      // Body at reduced alpha, so the cells read as filled while the grid keeps full
      // contrast -- a glyph has one colour, so a solid fill would hide the grid.
      var alpha = typeof context.globalAlpha === 'number' ? context.globalAlpha : 1
      context.save()
      context.globalAlpha = alpha * 0.34
      outline()
      context.fill()
      context.restore()

      // Outline, heavier than the interior lines.
      var width = typeof context.lineWidth === 'number' ? context.lineWidth : 1.35
      context.save()
      context.lineWidth = width * 1.55
      outline()
      context.stroke()
      context.restore()

      // Interior grid: one line down the middle, one across it, meeting at the centre.
      context.beginPath()
      context.moveTo(topMid[0], topMid[1])
      curveThrough(context, topMid, centre, bottomMid)
      context.stroke()
      context.beginPath()
      context.moveTo(leftMid[0], leftMid[1])
      curveThrough(context, leftMid, centre, rightMid)
      context.stroke()
    },
    // A solid round pipe: a cylinder seen slightly from above, so the top face is an ellipse and the
    // hollow bore shows as a darker ellipse inside it.
    //
    // One glyph colour cannot shade, so alpha carries the three tones the reference reads in:
    //   top rim brightest, wall mid, bore darkest.
    // A round pipe: a cylinder seen slightly from above, so the top face is an ellipse and the bore
    // is a genuine hole through it.
    //
    // The bore is subtracted from both the wall and the top face with the even-odd fill rule, so no
    // paint lands inside it and the chip colour shows through. That is what makes it read hollow:
    // painting a low-alpha glyph colour there does NOT work, because canvas composites "over" and
    // faint white over bright white stays white, leaving a solid peg with a lid.
    brep: function (context) {
      var rx = 3.7
      var ry = 1.35
      var topY = -3.6
      var botY = 4.6
      var boreRx = 1.95
      var boreRy = 0.72

      var alpha = typeof context.globalAlpha === 'number' ? context.globalAlpha : 1
      var width = typeof context.lineWidth === 'number' ? context.lineWidth : 1.35

      // Outer boundary: down the left side, round the bottom front arc, up the right side, then the
      // full top ellipse. Anticlockwise from PI to 0 passes through PI/2, the bulge at the bottom,
      // which is the visible side of the body.
      //
      // No closePath() here. The top ellipse already returns the pen to (rx, topY) after passing
      // through (-rx, topY), so the loop is closed; a closePath() would add a straight chord from
      // (rx, topY) to (-rx, topY) -- the horizontal diameter -- which gets stroked straight across
      // the bore and makes the opening read as a white lid. Filling auto-closes the path, so the
      // fills are unaffected.
      function silhouettePath () {
        context.moveTo(-rx, topY)
        context.lineTo(-rx, botY)
        context.ellipse(0, botY, rx, ry, 0, Math.PI, 0, true)
        context.lineTo(rx, topY)
        context.ellipse(0, topY, rx, ry, 0, 0, Math.PI * 2, false)
      }

      function borePath () {
        context.ellipse(0, topY, boreRx, boreRy, 0, 0, Math.PI * 2, false)
      }

      // Wall, with the bore subtracted.
      context.save()
      context.globalAlpha = alpha * 0.55
      context.beginPath()
      silhouettePath()
      borePath()
      context.fill('evenodd')
      context.restore()

      // Top face, also with the bore subtracted: the annulus the light actually hits.
      context.save()
      context.globalAlpha = alpha * 0.95
      context.beginPath()
      context.ellipse(0, topY, rx, ry, 0, 0, Math.PI * 2, false)
      context.closePath()
      borePath()
      context.fill('evenodd')
      context.restore()

      // Outer silhouette, heavier, so the body holds its shape at small sizes.
      context.save()
      context.lineWidth = width * 1.45
      context.beginPath()
      silhouettePath()
      context.stroke()
      context.restore()

      // Inner lip. One closed ellipse at full strength separates "pipe" from "peg".
      context.save()
      context.beginPath()
      borePath()
      context.stroke()
      context.restore()
    },
    mesh: function (context) {
      stroke(context, [[0, -5.5], [5.5, 4.5], [-5.5, 4.5]], true)
      line(context, 0, 1.2, -2.6, 4.5)
      line(context, 0, 1.2, 2.6, 4.5)
      line(context, 0, 1.2, 0, -5.5)
    },
    geometry: function (context) {
      stroke(context, [[0, -5.5], [5.5, 0], [0, 5.5], [-5.5, 0]], true)
    },
    transform: function (context) {
      line(context, -5.5, 5, 5, 5)
      line(context, -5.5, 5, -5.5, -5)
      stroke(context, [[5, 5], [2.2, 4.2], [4.2, 2.2]], false)
      stroke(context, [[-5.5, -5], [-4.7, -2.2], [-2.7, -4.2]], false)
      dot(context, -5.5, 5, 1.4)
    },
    color: function (context) {
      context.beginPath()
      context.arc(0, 0, 4.4, 0, Math.PI * 2)
      context.fill()
    },
    event: function (context) {
      stroke(context, [[1.5, -6], [-4.5, 1], [-0.5, 1], [-1.5, 6], [4.5, -1], [0.5, -1]], true)
      context.fill()
    },
    array: function (context) {
      stroke(context, [[-5.5, -4.5], [-5.5, 4.5]], false)
      stroke(context, [[5.5, -4.5], [5.5, 4.5]], false)
      line(context, -2.4, 0, 2.4, 0)
      line(context, -2.4, 0, -4, -1.6)
      line(context, -2.4, 0, -4, 1.6)
      line(context, 2.4, 0, 4, -1.6)
      line(context, 2.4, 0, 4, 1.6)
    },
    interval: function (context) {
      line(context, -6, 0, 6, 0)
      line(context, -5, -3.4, -5, 3.4)
      line(context, 5, -3.4, 5, 3.4)
      dot(context, -5, 0, 1.3)
      dot(context, 5, 0, 1.3)
    },
    interval2d: function (context) {
      context.beginPath()
      roundRect(context, -5.8, -4.6, 11.6, 9.2, 1.2)
      context.stroke()
      line(context, -5.8, 0, 5.8, 0)
      line(context, 0, -4.6, 0, 4.6)
    },
    rectangle: function (context) {
      context.beginPath()
      roundRect(context, -5.8, -4.2, 11.6, 8.4, 0.8)
      context.stroke()
    },
    box: function (context) {
      stroke(context, [[-5, -1.4], [-5, 3.4], [1.4, 3.4], [1.4, -1.4]], true)
      stroke(context, [[-5, -1.4], [-2.4, -4.6], [4.4, -4.6], [1.4, -1.4]], true)
      stroke(context, [[1.4, 3.4], [4.4, 0.4], [4.4, -4.6]], false)
    },
    group: function (context) {
      var dashed = typeof context.setLineDash === 'function'
      if (dashed) context.setLineDash([2, 1.6])
      stroke(context, [[-5.6, -4.4], [5.6, -4.4], [5.6, 4.4], [-5.6, 4.4]], true)
      if (dashed) context.setLineDash([])
      dot(context, 0, 0, 1.5)
    },
    quat: function (context) {
      context.beginPath()
      context.arc(0, 0, 5, -0.6, Math.PI * 1.35)
      context.stroke()
      stroke(context, [[4.2, -1], [4.6, 2.6], [1.6, 2.2]], false)
    },
    path: function (context) {
      var points = [[-5.5, 3.5], [-1.8, -2.6], [1.8, 2.6], [5.5, -3.5]]
      for (var index = 0; index < points.length - 1; index++) {
        var start = points[index]
        var end = points[index + 1]
        for (var step = 0; step < 3; step++) {
          var t0 = step / 3
          var t1 = (step + 0.6) / 3
          stroke(context, [[start[0] + (end[0] - start[0]) * t0, start[1] + (end[1] - start[1]) * t0],
            [start[0] + (end[0] - start[0]) * t1, start[1] + (end[1] - start[1]) * t1]], false)
        }
      }
    },
    table: function (context) {
      context.beginPath()
      roundRect(context, -5.8, -4.4, 11.6, 8.8, 0.8)
      context.stroke()
      line(context, -5.8, -1.2, 5.8, -1.2)
      line(context, -5.8, 2, 5.8, 2)
      line(context, -1.6, -4.4, -1.6, 4.4)
      line(context, 2.2, -4.4, 2.2, 4.4)
    },
    material: function (context) {
      context.beginPath()
      context.arc(0, 0, 4.8, 0, Math.PI * 2)
      context.stroke()
      context.beginPath()
      context.arc(-1.6, -1.6, 1.5, 0, Math.PI * 2)
      context.fill()
    },
    texture: function (context) {
      context.beginPath()
      roundRect(context, -5.6, -5.6, 11.2, 11.2, 0.8)
      context.stroke()
      treePattern(context)
    },
    field: function (context) {
      ;[5.2, 3.4, 1.6].forEach(function (radius) {
        context.beginPath()
        context.arc(0, 0, radius, 0, Math.PI * 2)
        context.stroke()
      })
    },
    location: function (context) {
      line(context, -2.6, 4.6, 0, -5.4)
      line(context, 0, -5.4, 2.6, 4.6)
      context.beginPath()
      context.arc(0, -1.4, 2.4, 0, Math.PI * 2)
      context.stroke()
    },
    time: function (context) {
      context.beginPath()
      context.arc(0, 0, 5, 0, Math.PI * 2)
      context.stroke()
      line(context, 0, 0, 0, -3.2)
      line(context, 0, 0, 2.6, 1.2)
    },
    guid: function (context) {
      text(context, '#', 11)
    },
    clippingplane: function (context) {
      stroke(context, [[-5.5, 1.5], [1, -4.4], [5.5, -1.5], [-1, 4.4]], true)
      line(context, -3.4, 5.2, 3.4, 1.2)
    },
    generic: function (context) {
      context.beginPath()
      roundRect(context, -3.6, -3.6, 7.2, 7.2, 1.4)
      context.stroke()
    }
  }

  function treePattern (context) {
    line(context, -1.9, -5.6, -1.9, 5.6)
    line(context, 1.9, -5.6, 1.9, 5.6)
    line(context, -5.6, -1.9, 5.6, -1.9)
    line(context, -5.6, 1.9, 5.6, 1.9)
  }

  function draw (context, type, cx, cy, size, options) {
    options = options || {}
    var painter = painters[keyOf(type)] || painters.generic
    var scale = Math.max(0.01, (Number(size) || 12) / 16)
    context.save()
    context.translate(cx, cy)
    context.scale(scale, scale)
    context.strokeStyle = options.color || '#ffffff'
    context.fillStyle = options.color || '#ffffff'
    context.lineWidth = 1.35
    context.lineCap = 'round'
    context.lineJoin = 'round'
    painter(context)
    context.restore()
  }

  function drawChip (context, type, cx, cy, size, options) {
    options = options || {}
    var pixelScale = Number(options.scale) || 1
    var half = size / 2
    var radius = Math.max(2, size * 0.24)
    var fill = options.fill || '#5a6f7e'
    // A "3D-ish" top highlight keeps dense graphs readable at small sizes.
    context.save()
    context.beginPath()
    roundRect(context, cx - half, cy - half, size, size, radius)
    if (options.background !== false) {
      context.fillStyle = options.empty ? (options.emptyFill || 'rgba(18, 24, 30, 0.85)') : fill
      context.fill()
      context.save()
      context.clip()
      context.globalAlpha = 0.16
      context.fillStyle = '#ffffff'
      context.fillRect(cx - half, cy - half, size, size * 0.45)
      context.restore()
    }
    if (options.outline !== false) {
      context.strokeStyle = options.outlineColor || 'rgba(0, 0, 0, 0.32)'
      context.lineWidth = 1 / pixelScale
      context.stroke()
    }
    if (options.castColor) {
      context.beginPath()
      roundRect(context, cx - half - 2, cy - half - 2, size + 4, size + 4, radius + 2)
      context.strokeStyle = options.castColor
      context.lineWidth = 1.6 / pixelScale
      if (options.castDashed && typeof context.setLineDash === 'function') context.setLineDash([2.5, 2.5])
      context.stroke()
      if (typeof context.setLineDash === 'function') context.setLineDash([])
    }
    draw(context, type, cx, cy, size * 0.74, { color: options.glyph || 'rgba(255, 255, 255, 0.94)' })
    if (options.list) {
      var dotRadius = Math.max(0.8, size * 0.065)
      var y = cy + half - dotRadius - 1.4
      for (var index = -1; index <= 1; index++) {
        context.beginPath()
        context.arc(cx + index * (dotRadius * 3), y, dotRadius, 0, Math.PI * 2)
        context.fillStyle = options.glyph || 'rgba(255, 255, 255, 0.94)'
        context.fill()
      }
    }
    if (options.persistent) {
      var r = Math.max(1.4, size * 0.15)
      var px = cx + half - r - 1
      var py = cy + half - r - 1
      context.beginPath()
      context.arc(px, py, r, 0, Math.PI * 2)
      context.fillStyle = options.persistentColor || '#ffffff'
      context.fill()
      context.beginPath()
      context.arc(px, py, r, 0, Math.PI * 2)
      context.strokeStyle = 'rgba(0, 0, 0, 0.45)'
      context.lineWidth = 0.9 / pixelScale
      context.stroke()
    }
    context.restore()
  }

  PandaUI().ParamIcons = {
    painters: painters,
    keys: Object.keys(painters),
    draw: draw,
    drawChip: drawChip,
    roundRect: roundRect
  }
  global.PandaUIParamIcons = PandaUI().ParamIcons
})(typeof window !== 'undefined' ? window : globalThis)
