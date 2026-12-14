import { Color, ShapeUtils, Vector2 } from 'three'

export function setTextDotColor (element, color) {
  const ink = new Color(color).convertSRGBToLinear()
  const luminance = 0.2126 * ink.r + 0.7152 * ink.g + 0.0722 * ink.b
  element.style.color = color
  element.style.backgroundColor = luminance > 0.18 ? 'rgba(0, 0, 0, 0.62)' : 'rgba(255, 255, 255, 0.72)'
}

export function textDotElement ({ text, color, fontSize, fontFamily }) {
  const element = document.createElement('div')
  element.textContent = text
  Object.assign(element.style, {
    fontFamily, fontSize, whiteSpace: 'pre', lineHeight: '1.2', padding: '0.12em 0.42em',
    border: '1px solid currentColor', borderRadius: '0.45em'
  })
  setTextDotColor(element, color)
  return element
}

export function plainCadText (source) {
  return source.replace(/%%([dpcuo])/gi, (_, code) => ({ d: '°', p: '±', c: 'Ø', u: '', o: '' })[code.toLowerCase()])
    .replace(/\\(U\+[\da-fA-F]{4}|[\\{}P~LlOoKk]|[Ss][^;]*;|[ACcFfHhQqTtWwp][^;]*;)|[{}]/g, (_, command) => {
      if (!command) return ''
      if (command.startsWith('U+')) return String.fromCharCode(parseInt(command.slice(2), 16))
      if (command === 'P') return '\n'
      if (command === '~') return ' '
      if ('\\{}'.includes(command)) return command
      if (/^[Ss]/.test(command)) return command.slice(1, -1).replace(/[#^]/g, '/')
      return ''
    })
}

// Interpolate the 50% ink-coverage contour. Shared cell-edge IDs join the
// crossings exactly even when adjacent cells traverse an edge in reverse.
function glyphContours (pixels, width, height) {
  const vertices = new Map(), neighbors = new Map()
  const alpha = index => pixels[index * 4 + 3]
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x
      const a = alpha(i), b = alpha(i + 1), c = alpha(i + width + 1), d = alpha(i + width)
      const mask = (a >= 128) + 2 * (b >= 128) + 4 * (c >= 128) + 8 * (d >= 128)
      if (!mask || mask === 15) continue
      const crossing = []
      const edge = (id, left, right, px, py, dx, dy) => {
        if ((left >= 128) === (right >= 128)) return
        if (!vertices.has(id)) {
          const t = (127.5 - left) / (right - left)
          vertices.set(id, new Vector2(px + dx * t + 0.5, py + dy * t + 0.5))
          neighbors.set(id, [])
        }
        crossing.push(id)
      }
      edge(i * 2, a, b, x, y, 1, 0)
      edge((i + 1) * 2 + 1, b, c, x + 1, y, 0, 1)
      edge((i + width) * 2, d, c, x, y + 1, 1, 0)
      edge(i * 2 + 1, a, d, x, y, 0, 1)
      if (crossing.length === 4 && ((a + b + c + d >= 510) === (mask === 10))) crossing.push(crossing.shift())
      for (let k = 0; k < crossing.length; k += 2) {
        neighbors.get(crossing[k]).push(crossing[k + 1])
        neighbors.get(crossing[k + 1]).push(crossing[k])
      }
    }
  }
  const rings = []
  for (const first of neighbors.keys()) {
    const ring = []
    let previous = -1, current = first
    do {
      ring.push(vertices.get(current))
      const [a, b] = neighbors.get(current)
      neighbors.delete(current)
      const next = a === previous ? b : a
      previous = current
      current = next
    } while (current !== first)
    rings.push(simplifyRing(ring))
  }
  return rings
}

// Simplify between well-separated endpoints so both sides of a closed
// contour retain corners. The maximum deviation is in glyph-sampling pixels.
function simplifyRing (ring) {
  let split = 1
  for (let i = 2; i < ring.length; i++) {
    if (ring[0].distanceToSquared(ring[i]) > ring[0].distanceToSquared(ring[split])) split = i
  }
  const points = [...ring, ring[0]], result = []
  function span (from, to) {
    const a = points[from], b = points[to], dx = b.x - a.x, dy = b.y - a.y
    const length = dx * dx + dy * dy
    let error = 0.18 ** 2, pivot = -1
    for (let i = from + 1; i < to; i++) {
      const p = points[i]
      const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
      const distance = (p.x - a.x - dx * t) ** 2 + (p.y - a.y - dy * t) ** 2
      if (distance > error) { error = distance; pivot = i }
    }
    if (pivot < 0) result.push(a)
    else { span(from, pivot); span(pivot, to) }
  }
  span(0, split)
  span(split, ring.length)
  return result.length >= 3 ? result : ring
}

function contains (ring, point) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + (point.y - a.y) * (b.x - a.x) / (b.y - a.y)) inside = !inside
  }
  return inside
}

function fillContours (rings) {
  const shapes = rings.map(ring => ({ ring, area: Math.abs(ShapeUtils.area(ring)), holes: [], depth: 0 })).sort((a, b) => b.area - a.area)
  const positions = [], indices = []
  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i]
    for (let j = i - 1; j >= 0; j--) {
      if (!contains(shapes[j].ring, shape.ring[0])) continue
      shape.depth = shapes[j].depth + 1
      if (shape.depth % 2) shapes[j].holes.push(shape.ring)
      break
    }
  }
  for (const { ring, holes, depth } of shapes) {
    if (depth % 2) continue
    const base = positions.length / 2
    for (const face of ShapeUtils.triangulateShape(ring, holes)) indices.push(base + face[0], base + face[2], base + face[1])
    for (const loop of [ring, ...holes]) for (const p of loop) positions.push(p.x, p.y)
  }
  return { positions, indices }
}

export function createCadTextLayout () {
  let context
  const caches = new Map()
  function glyph (character, font, cache) {
    if (cache.has(character)) return cache.get(character)
    if (!context) {
      context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
    }
    context.font = font
    const metrics = context.measureText(character)
    const cap = context.measureText('H').actualBoundingBoxAscent || 138
    const origin = Math.ceil(metrics.actualBoundingBoxLeft) + 3
    const baseline = Math.ceil(metrics.actualBoundingBoxAscent) + 3
    const width = Math.max(6, origin + Math.ceil(metrics.actualBoundingBoxRight) + 3)
    const height = Math.max(6, baseline + Math.ceil(metrics.actualBoundingBoxDescent) + 3)
    context.canvas.width = width
    context.canvas.height = height
    context.font = font
    context.fillText(character, origin, baseline)
    const { positions, indices } = fillContours(glyphContours(context.getImageData(0, 0, width, height).data, width, height))
    for (let i = 0; i < positions.length; i += 2) {
      positions[i] = (positions[i] - origin) / cap
      positions[i + 1] = (baseline - positions[i + 1]) / cap
    }
    const result = { advance: metrics.width / cap, positions, indices }
    cache.set(character, result)
    return result
  }

  return (text, horizontal, vertical, spacing, maxWidth, family) => {
    const font = family ? '192px ' + JSON.stringify(family) + ', sans-serif' : '192px sans-serif'
    if (!caches.has(font)) caches.set(font, new Map())
    const cache = caches.get(font)
    const lines = []
    for (const paragraph of text.split('\n')) {
      let line = { glyphs: [], width: 0 }
      for (const char of paragraph) {
        const item = glyph(char, font, cache)
        if (maxWidth > 0 && line.width > 0 && line.width + item.advance > maxWidth) {
          lines.push(line)
          line = { glyphs: [], width: 0 }
        }
        line.glyphs.push(item)
        line.width += item.advance
      }
      lines.push(line)
    }
    const positions = [], indices = []
    const bottom = -(lines.length - 1) * spacing
    const baselineOffset = vertical === 'top' ? -1 : vertical === 'middle' ? -(1 + bottom) / 2 : vertical === 'bottom' ? -bottom : 0
    lines.forEach((line, index) => {
      let x = -line.width * horizontal
      for (const item of line.glyphs) {
        const offset = positions.length / 2
        for (const index of item.indices) indices.push(offset + index)
        for (let i = 0; i < item.positions.length; i += 2) {
          positions.push(x + item.positions[i], baselineOffset - index * spacing + item.positions[i + 1])
        }
        x += item.advance
      }
    })
    return { positions, indices }
  }
}
