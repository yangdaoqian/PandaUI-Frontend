// Read only the ZIP directory and the selected member from the local File.
const utf8 = new TextDecoder()
const dataView = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
async function slice (file, offset, size) {
  if (offset < 0 || size < 0 || offset + size > file.size) throw new Error('Invalid 3DXML archive extent.')
  return new Uint8Array(await file.slice(offset, offset + size).arrayBuffer())
}

export async function openThreeXmlArchive (file) {
  const tail = await slice(file, Math.max(0, file.size - 65557), Math.min(file.size, 65557))
  const footer = dataView(tail)
  let end = tail.length - 22
  while (end >= 0 && !(footer.getUint32(end, true) === 0x06054b50 && end + 22 + footer.getUint16(end + 20, true) === tail.length)) end--
  if (end < 0) throw new Error('Expected a ZIP-packaged 3DXML document.')
  const directory = await slice(file, footer.getUint32(end + 16, true), footer.getUint32(end + 12, true))
  const view = dataView(directory), entries = new Map()
  let cursor = 0
  while (cursor < directory.length) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Invalid 3DXML ZIP directory.')
    const nameSize = view.getUint16(cursor + 28, true)
    const name = utf8.decode(directory.subarray(cursor + 46, cursor + 46 + nameSize))
    entries.set(name, {
      method: view.getUint16(cursor + 10, true), packed: view.getUint32(cursor + 20, true),
      size: view.getUint32(cursor + 24, true), offset: view.getUint32(cursor + 42, true)
    })
    cursor += 46 + nameSize + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true)
  }
  return async name => {
    const entry = entries.get(name)
    if (!entry) throw new Error('Missing archive member ' + name)
    const local = dataView(await slice(file, entry.offset, 30))
    if (local.getUint32(0, true) !== 0x04034b50) throw new Error('Invalid ZIP member header.')
    const offset = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true)
    if (offset + entry.packed > file.size) throw new Error('Truncated ZIP member.')
    const blob = file.slice(offset, offset + entry.packed)
    if (entry.method === 0 && entry.packed === entry.size) return new Uint8Array(await blob.arrayBuffer())
    if (entry.method !== 8) throw new Error('Unsupported ZIP compression.')
    const stream = blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    if (bytes.length !== entry.size) throw new Error('Incomplete ZIP member.')
    return bytes
  }
}
