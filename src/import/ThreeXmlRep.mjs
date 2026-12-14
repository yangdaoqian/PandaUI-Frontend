// V5_CFV3 stores the UVR Skeleton as a table of logical extents.
const blockTag = [255, 255, 2, 0, 1]
const lodTag = [205, 204, 76, 62]
const wireEnd = [16, 36, 4, 255, 255, 0, 0, 0]
function atWireEnd (data, pos) {
  return data[pos] === 16 && (data[pos + 1] === 36 || data[pos + 1] === 20) &&
    (data[pos + 2] === 4 || data[pos + 2] === 20) && same(data, pos + 3, [255, 255, 0, 0, 0])
}
const same = (bytes, pos, pattern) => pos >= 0 && pos + pattern.length <= bytes.length && pattern.every((byte, i) => bytes[pos + i] === byte)
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
function find (bytes, pattern, start) {
  for (let p = bytes.indexOf(pattern[0], start); p >= 0; p = bytes.indexOf(pattern[0], p + 1)) {
    if (same(bytes, p, pattern)) return p
  }
  return -1
}

export function skeletonStream (bytes) {
  const view = viewOf(bytes)
  if (!same(bytes, 0, [86, 53, 95, 67, 70, 86, 51, 0])) throw new Error('Unsupported binary 3DRep container.')
  const directory = view.getUint32(8)
  if (directory + view.getUint32(12) !== bytes.length) throw new Error('Invalid 3DRep directory.')
  const name = Array.from('Skeleton\0').flatMap(c => [0, c.charCodeAt(0)])
  const match = find(bytes, name, directory)
  if (match < 0) throw new Error('Missing Skeleton stream.')
  const table = match + name.length
  const count = view.getUint32(table + 30)
  if (view.getUint32(table) !== 34 + 20 * count || table + 34 + 20 * count > bytes.length) throw new Error('Invalid Skeleton extent table.')
  const parts = []
  let length = 0
  for (let i = 0; i < count; i++) {
    const row = table + 34 + 20 * i
    const offset = view.getUint32(row), size = view.getUint32(row + 4)
    if (view.getUint32(row + 8) !== size || view.getUint32(row + 12) !== length || offset + size > directory || length + size > bytes.length) throw new Error('Invalid Skeleton extent.')
    parts.push(bytes.subarray(offset, offset + size))
    length += size
  }
  const result = new Uint8Array(length)
  let cursor = 0
  for (const part of parts) { result.set(part, cursor); cursor += part.length }
  return result
}

class Cursor {
  constructor (data, pos) {
    this.data = data
    this.view = viewOf(data)
    this.pos = pos
  }

  count () {
    const n = this.view.getUint8(this.pos++)
    if (n !== 255) return n
    this.pos += 4
    return this.view.getUint32(this.pos - 4, true)
  }

  // Raw attributes and count fields advance the byte cursor independently of
  // the packed 32-bit word. The partially consumed word survives packet changes.
  bits (width) {
    if (this.used === 32) {
      this.word = this.view.getUint32(this.pos, true)
      this.pos += 4
      this.used = 0
    }
    const take = Math.min(width, 32 - this.used)
    const low = (this.word >>> this.used) % (2 ** take)
    this.used += take
    return take === width ? low : low + this.bits(width - take) * 2 ** take
  }
}

function withinBounds (positions, sphere) {
  const limit = (sphere.radius * 1.01 + 0.001) ** 2
  for (let i = 0; i < positions.length; i += 3) {
    const dx = positions[i] - sphere.x, dy = positions[i + 1] - sphere.y, dz = positions[i + 2] - sphere.z
    if (!(dx * dx + dy * dy + dz * dz <= limit)) return false
  }
  return true
}

function vertexTable (data, sphere) {
  const r = new Cursor(data, 5), n = r.count()
  if (n < 2 || n > data.length * 4) return
  const normalSlots = r.count()
  const rawStart = r.pos + 3
  // Uncompressed positions, optionally preceded by a packed attribute word.
  if (normalSlots <= n) {
    for (const offset of [rawStart, rawStart + 4]) {
      r.pos = offset + n * 12
      if (r.pos >= data.length) continue
      const normalScalars = normalSlots ? r.count() : 0
      if (normalScalars > 2 * normalSlots) continue
      const lod = r.pos + normalScalars * 2 + Math.ceil(normalSlots / 2)
      if (!same(data, lod, lodTag)) continue
      const positions = Float32Array.from({ length: n * 3 }, (_, i) => r.view.getFloat32(offset + i * 4, true))
      if (withinBounds(positions, sphere)) return { positions, header: lod + 5, prefix: offset > rawStart ? offset - 4 : null }
    }
  }
  const start = new Cursor(data, 5)
  start.count()
  if (start.count() > n) return
  const flagsSize = Math.ceil(n / 4)
  const suffix = [3, 0, 1, 2]
  for (let flags = start.pos; flags < start.pos + 24; flags++) {
    r.pos = flags + flagsSize
    if (r.pos + 5 > data.length) break
    const scalars = r.count(), values = r.pos
    r.pos += scalars * 4
    if (scalars < 3 || scalars > n * 3 || r.pos + 5 > data.length) continue
    const normals = normalSlots ? r.count() : 0, lod = r.pos + normals * 2 + Math.ceil(normalSlots / 2)
    if (!same(data, lod, lodTag)) continue
    let scalarCount = 0
    for (let i = 0; i < n; i++) scalarCount += suffix[(data[flags + (i >> 2)] >> (2 * (i % 4))) & 3]
    if (scalarCount !== scalars) continue
    const positions = new Float32Array(n * 3)
    let pos = values
    for (let i = 0; i < n; i++) {
      const changed = suffix[(data[flags + (i >> 2)] >> (2 * (i % 4))) & 3]
      for (let axis = 0; axis < 3; axis++) {
        if (axis < 3 - changed) positions[3 * i + axis] = i ? positions[3 * i + axis - 3] : 0
        else {
          positions[3 * i + axis] = r.view.getFloat32(pos, true)
          pos += 4
        }
      }
    }
    if (pos === values + scalars * 4 && withinBounds(positions, sphere)) return { positions, header: lod + 5, prefix: flags >= rawStart + 4 ? flags - 4 : null }
  }
}

function wireIndices (r, width, vertices) {
  if (r.data[r.pos++] !== 1) return
  r.pos++ // wire attributes
  const count = r.count(), pairs = []
  for (let i = 0; i < count; i++) {
    if (r.data[r.pos++] !== 2) return
    const n = r.count()
    if (n > 1 + ((r.data.length - r.pos) * 8 + 32) / width) return
    let previous
    for (let j = 0; j < n; j++) {
      const next = r.bits(width)
      if (next >= vertices) return
      if (j) pairs.push(previous, next)
      previous = next
    }
  }
  if (atWireEnd(r.data, r.pos)) return new Uint32Array(pairs)
}

function faceAppearance (data, pos) {
  return pos + 8 <= data.length && [0x20, 0x30, 0xa0, 0xb0].includes(data[pos]) &&
    same(data, pos + 1, [4, 4, 255]) && ((data[pos] & 0x80) !== 0 || data[pos + 4] === 255)
}

function packets (data, start, count, material, carry, used, vertices) {
  const r = new Cursor(data, start)
  r.word = carry
  r.used = used
  // The packed stream also contains strip lengths, which can equal vertices.
  const width = Math.floor(Math.log2(vertices)) + 1, faces = []
  const ends = []
  for (let i = 0; i < count; i++) {
    if (data[r.pos++] !== 1) return
    const mode = data[r.pos++]
    if (!(mode >= 0x40 && mode <= 0x4f)) return
    const direct = mode & 1 ? r.count() : 0
    const strips = mode & 2 ? r.count() : 0
    const fans = mode & 4 ? r.count() : 0
    const n = r.count()
    if (mode & 8) r.pos += 12
    if (n < 3 * (direct + strips + fans) || (strips + fans + n) * width > (data.length - r.pos) * 8 + 32 - r.used) return
    const sizes = []
    let expected = 3 * direct
    for (let j = 0; j < strips + fans; j++) {
      const length = r.bits(width)
      if (length < 3) return
      sizes.push(length)
      expected += length
    }
    if (expected !== n) return
    const ids = new Uint32Array(n)
    for (let j = 0; j < n; j++) {
      ids[j] = r.bits(width)
      if (ids[j] >= vertices) return
    }
    let first = direct * 3
    for (let j = 0; j < first; j++) faces.push(ids[j])
    for (let j = 0; j < sizes.length; j++) {
      for (let k = 2; k < sizes[j]; k++) {
        const a = ids[first + k - 2], b = ids[first + k - 1], c = ids[first + k]
        if (j >= strips) faces.push(ids[first], b, c)
        else if (k % 2) faces.push(b, a, c)
        else faces.push(a, b, c)
      }
      first += sizes[j]
    }
    ends.push(faces.length)
  }
  const groups = []
  for (let i = 0; i < count; i++, r.pos += 8) {
    if (!faceAppearance(data, r.pos)) return
    const appearance = data.subarray(r.pos, r.pos + 8)
    const first = i ? ends[i - 1] : 0
    if (ends[i] === first) continue
    const last = groups[groups.length - 1]
    if (last && same(appearance, 0, last.appearance)) last.count += ends[i] - first
    else groups.push({ start: first, count: ends[i] - first, appearance })
  }
  const firstAppearance = groups[0]?.appearance || material || data.subarray(r.pos - 8, r.pos)
  const rgb = bytes => Array.from(bytes.subarray(5), v => v / 255)
  let wires
  try { wires = wireIndices(r, width, vertices) } catch (error) { if (!(error instanceof RangeError)) throw error }
  let nextWord, nextUsed
  if (wires) {
    const runs = [wires]
    while (atWireEnd(data, r.pos)) {
      nextWord = r.word
      nextUsed = r.used
      r.pos += wireEnd.length
      if (data[r.pos] !== 1) break
      let run
      try { run = wireIndices(r, width, vertices) } catch (error) { if (!(error instanceof RangeError)) throw error }
      if (!run) break
      runs.push(run)
    }
    if (runs.length > 1) {
      const pairs = [], seen = new Set()
      for (const run of runs) {
        for (let j = 0; j < run.length; j += 2) {
          const a = run[j], b = run[j + 1]
          const key = Math.min(a, b) * vertices + Math.max(a, b)
          if (!seen.has(key)) { seen.add(key); pairs.push(a, b) }
        }
      }
      wires = new Uint32Array(pairs)
    }
  }
  return { indices: new Uint32Array(faces), wires, nextWord, nextUsed, color: rgb(firstAppearance),
    groups: groups.length > 1 ? groups.map(g => ({ start: g.start, count: g.count, color: rgb(g.appearance) })) : undefined }
}

// Advance through the lower-detail index streams to locate the first detail
// bit. A partial word survives the intervening tolerance and material fields.
function detailBit (data, table, material, initialBit, detailStart) {
  const r = new Cursor(data, table.header)
  const width = Math.floor(Math.log2(table.positions.length / 3)) + 1
  let bit = initialBit
  for (let lod = 0; lod < data[table.header - 1]; lod++) {
    if (data[r.pos++] !== 1) return
    const mode = data[r.pos++]
    if (mode < 0x40 || mode > 0x4f) return
    if (mode & 1) r.count()
    const strips = mode & 2 ? r.count() : 0
    const fans = mode & 4 ? r.count() : 0
    const indices = r.count()
    if (mode & 8) r.pos += 12
    const bits = bit + width * (indices + strips + fans)
    const words = Math.ceil(bits / 32) - 1
    bit = bits - 32 * words
    r.pos += 4 * words + 4
    if (!same(data, r.pos, material)) return
    r.pos += material.length
  }
  if (r.pos + 3 === detailStart) return bit
}

function decodeBlock (data, previous, sphere, previousMesh) {
  const table = vertexTable(data, sphere)
  if (!table) return
  const { positions, header } = table
  let start, material, carry
  if (!data[header - 1]) {
    if (data[header + 1] !== 2 || data[header + 2] !== 10) return
    const end = previous ? find(previous, wireEnd, 0) : -1
    if (table.prefix != null) carry = viewOf(data).getUint32(table.prefix, true)
    else if (previousMesh?.nextWord != null) carry = previousMesh.nextWord
    else if (end >= 4) carry = viewOf(previous).getUint32(end - 4, true)
    else carry = 0
    start = header + 3
  } else {
    for (let mark = header + 8; mark + 12 <= data.length; mark++) {
      if (!faceAppearance(data, mark) ||
          ![2, 3, 4].includes(data[mark + 8]) || !same(data, mark + 9, [2, 10])) continue
      material = data.subarray(mark, mark + 8)
      carry = viewOf(data).getUint32(mark - 8, true)
      start = mark + 11
      break
    }
  }
  if (start === undefined) return
  const r = new Cursor(data, start), count = r.count()
  if (!count || count * 8 > data.length - r.pos) return
  if (previousMesh?.nextUsed != null || (!previous && table.prefix != null)) {
    // The position-table encoding flag precedes these packed draw fields.
    try {
      const initial = (previousMesh?.nextUsed ?? 0) % 32 + 1
      const bit = material ? detailBit(data, table, material, initial, start) : initial
      if (bit != null) {
        const result = packets(data, r.pos, count, material, carry, bit, positions.length / 3)
        if (result?.wires) return { ...result, positions }
      }
    } catch (error) { if (!(error instanceof RangeError)) throw error }
  }
  let match
  for (let bit = 1; bit <= 32; bit++) {
    let result
    try { result = packets(data, r.pos, count, material, carry, bit, positions.length / 3) } catch (error) { if (!(error instanceof RangeError)) throw error }
    if (!result) continue
    if (match) {
      if (match.wires && !result.wires) continue
      if (!!result.wires === !!match.wires) return
    }
    match = result
  }
  if (match) return { ...match, positions }
}

function nextGeometry (data, from) {
  const boundsTag = [253, 255, 0, 0, 0, 1, 0]
  for (let p = find(data, blockTag, from); p >= 0; p = find(data, blockTag, p + 5)) {
    if (same(data, p - 31, boundsTag)) return p
  }
  return -1
}

export function * representationMeshes (bytes) {
  const data = skeletonStream(bytes)
  const view = viewOf(data)
  let start = nextGeometry(data, 0), previous, previousMesh
  while (start >= 0) {
    const next = nextGeometry(data, start + blockTag.length)
    const block = data.subarray(start, next < 0 ? data.length : next)
    let mesh
    try {
      const sphere = { radius: view.getFloat32(start - 24, true), x: view.getFloat32(start - 16, true), y: view.getFloat32(start - 12, true), z: view.getFloat32(start - 8, true) }
      if (Number.isFinite(sphere.radius) && sphere.radius >= 0) mesh = decodeBlock(block, previous, sphere, previousMesh)
    } catch (error) { if (!(error instanceof RangeError)) throw error }
    yield { offset: start, mesh }
    previousMesh = mesh && { nextWord: mesh.nextWord, nextUsed: mesh.nextUsed }
    previous = block
    start = next
  }
}
