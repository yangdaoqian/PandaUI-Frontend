// Browser regression: real IndexedDB, page reload, isolated static host (no backend).
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const webpack = require('webpack')
const { chromium } = require('playwright')
const root = path.resolve(__dirname, '..')
const output = path.join(root, '.tmp/robot-cache-test')
const real = process.argv.includes('--real')

async function main () {
  fs.mkdirSync(output, { recursive: true })
  const imports = [
    `import KukaPreview from ${JSON.stringify(path.join(root, 'src/plugins/KukaPreview.js'))};`,
    `import * as cache from ${JSON.stringify(path.join(root, 'src/plugins/RobotRenderCache.js'))};`,
    `import * as settings from ${JSON.stringify(path.join(root, 'src/DisplayMaterialSettings.js'))};`,
    "import * as THREE from 'three'; window.fixture = {KukaPreview, ...cache, ...settings, THREE};"
  ].join('\n')
  fs.writeFileSync(path.join(output, 'entry.js'), imports)
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', devtool: false, entry: path.join(output, 'entry.js'), output: { path: output, filename: 'bundle.js' } })
    compiler.run((error, stats) => compiler.close(() => error || stats.hasErrors() ? reject(error || new Error(stats.toString('errors-only'))) : resolve()))
  })
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (pathname === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<script src="/bundle.js"></script>'); return }
    const publicRoot = path.join(root, 'public')
    const file = pathname === '/bundle.js' ? path.join(output, 'bundle.js') : path.resolve(publicRoot, '.' + pathname)
    if ((pathname !== '/bundle.js' && !file.startsWith(publicRoot + path.sep)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return }
    const stat = fs.statSync(file)
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
    res.setHeader('Content-Length', stat.size)
    res.setHeader('ETag', `"${stat.size}-${stat.mtimeMs}"`)
    if (req.method === 'HEAD') res.end()
    else fs.createReadStream(file).pipe(res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'warning') console.log('Browser:', message.text()) })
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    async function load (warm) {
      return page.evaluate(async ({ real, warm }) => {
        const F = window.fixture
        const scene = new F.THREE.Scene()
        const settings = { shadingSettings: F.createDefaultShadingSettings(), renderSettings: F.createDefaultRenderSettings(), model1: { displayMode: 'shading', edgesVisible: true, nonSharpEdgesVisible: true } }
        const names = real ? ['PIX_A0', 'PIX_A1', 'PIX_A2', 'PIX_A3', 'PIX_A4', 'PIX_A5', 'PIX_A6', 'PIX_A1G', 'PIX_A2G', 'PIX_A12G'] : ['base', 'arm']
        const sourceUrl = real ? '/editor/plugins/data/KR_120_210_R2700-2.3dm' : '/synthetic.3dm'
        const counts = { workers: 0, get: 0, head: 0 }
        const services = {
          getPipeline: () => ({ addPreviewObject: object => scene.add(object), setDirtyFlag () {}, zoomExtentsWithoutRhino () {}, getShadingEnvironment: () => null, getRenderEnvironment: () => null }),
          getSettings: () => settings, requestRender () {}, isVisible: () => true,
          fetchAsset: async (url, options) => {
            counts[options.method === 'HEAD' ? 'head' : 'get']++
            return real ? fetch(url, options) : new Response(new Uint8Array(8), { headers: { etag: 'v1', 'content-length': '8' } })
          },
          createWorker: url => {
            counts.workers++
            if (warm) throw new Error('Warm load must not create a geometry worker')
            if (real) return new Worker(url)
            return {
              terminate () {},
              postMessage (request) {
                setTimeout(() => {
                  names.forEach((name, index) => this.onmessage({ data: {
                    type: 'definition', jobId: request.jobId, index, name,
                    meshes: [0, 1].map(offset => ({ position: new Float32Array([offset, 0, 0, 1, 0, 0, 0, 1, 0]), index: new Uint16Array([0, 1, 2]), color: [0.2, 0.3, 0.4], materialKey: 'original' })),
                    edgeGroups: [{ position: new Float32Array([0, 0, 0, 1, 0, 0]), color: [0.1, 0.1, 0.1], materialKey: 'edge' }]
                  } }))
                  this.onmessage({ data: { type: 'done', jobId: request.jobId } })
                }, 0)
              }
            }
          }
        }
        const cache = new F.RobotRenderCache()
        const key = F.robotRenderKey(sourceUrl, names)
        const preview = new F.KukaPreview(services)
        const captured = []
        const capture = preview.captureDefinition.bind(preview)
        preview.captureDefinition = (group, index) => { const data = capture(group, index); captured.push(data); return data }
        const start = performance.now()
        await preview.set('robot', { definitionNames: names, assetUrl: sourceUrl, revision: 1, colors: [[1, 0, 0]], transforms: [new F.THREE.Matrix4().makeTranslation(123, 0, 0).toArray()] })
        const ms = performance.now() - start
        const record = await cache.get(key)
        if (!F.validRobotRender(record, names)) throw new Error('Complete render record missing; definitions received: ' + captured.length)
        // Snapshot geometry/materials before node overrides: independent of runtime poses.
        const descriptor = record.definitions.map(d => ({ name: d.name, index: d.index, meshes: d.meshes.map(m => [m.position.length, m.normal.length, m.color, m.materialKey, m.groups]), edges: d.edgeGroups.map(e => [e.position.length, e.color, e.materialKey]) }))
        const buffers = record.definitions.flatMap(d => d.meshes.flatMap(m => [m.position, m.normal]).concat(d.edgeGroups.map(e => e.position)))
        const digests = await Promise.all(buffers.map(async a => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', a))).join(',')))
        const result = { ms, counts, source: scene.children[0].userData.robotRenderSource, descriptor, digests, bytes: buffers.reduce((sum, a) => sum + a.byteLength, 0) }
        if (scene.children[0].children[0].matrix.elements[12] !== 123) throw new Error('Pose lost')
        await preview.set('robot', { definitionNames: names, assetUrl: sourceUrl, revision: 2 })
        if (scene.children[0].children[0].matrix.elements[12] !== 0) throw new Error('Pose did not reset')
        const firstInvalid = real ? 7 : 0
        const before = scene.children[0].children.map(group => group.matrix.toArray())
        const transforms = names.map((_, i) => i >= firstInvalid ? Array(16).fill(-1.23432101234321e308) : new F.THREE.Matrix4().toArray())
        await preview.set('robot', { definitionNames: names, assetUrl: sourceUrl, revision: 3, transforms })
        scene.children[0].children.forEach((group, i) => {
          if (i >= firstInvalid && (!group.userData.kukaInvalidTransform || JSON.stringify(group.matrix.toArray()) !== JSON.stringify(before[i]))) throw new Error('Unset changed part pose: ' + group.name)
          const bounds = new F.THREE.Box3().setFromObject(group)
          if (![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)) throw new Error('Invalid render bounds: ' + group.name)
        })
        const recovered = names.map(() => new F.THREE.Matrix4().makeTranslation(10, 20, 30).toArray())
        await preview.set('robot', { definitionNames: names, assetUrl: sourceUrl, revision: 4, transforms: recovered })
        if (scene.children[0].children.some(group => group.userData.kukaInvalidTransform || group.matrix.elements[12] !== 10)) throw new Error('Valid transforms did not recover')
        await preview.set('robot', { definitionNames: names, assetUrl: sourceUrl, revision: 5, transforms })
        if (scene.children[0].children.slice(firstInvalid).some(group => group.matrix.elements[12] !== 10)) throw new Error('Invalid transform did not retain last valid pose')
        preview.dispose()
        if (scene.children.length) throw new Error('Preview not released')
        window.robotTest = { services, cache, key, names, sourceUrl, scene }
        return result
      }, { real, warm })
    }
    const cold = await load(false)
    await page.reload()
    const warm = await load(true)
    assert.equal(cold.source, '3dm'); assert.equal(warm.source, 'cache')
    assert.deepEqual(warm.counts, { workers: 0, get: 0, head: 1 })
    assert.deepEqual(warm.descriptor, cold.descriptor)
    assert.deepEqual(warm.digests, cold.digests)
    if (!real) {
      const checks = await page.evaluate(async () => {
        const F = window.fixture
        const T = window.robotTest
        let builds = 0
        const services = { ...T.services, createWorker: () => {
          builds++
          return { terminate () {}, postMessage (request) {
            queueMicrotask(() => this.onmessage({ data: { type: 'error', jobId: request.jobId, error: 'test generation failure' } }))
          } }
        } }
        const runFallback = async () => {
          const preview = new F.KukaPreview(services)
          try { await preview.set('robot', { definitionNames: T.names, assetUrl: T.sourceUrl }); throw new Error('Expected fallback') } catch (error) {
            if (!error.message.includes('test generation failure')) throw error
          }
          if (T.scene.children.length) throw new Error('Failed preview leaked')
        }
        const original = await T.cache.get(T.key)
        await T.cache.put(T.key, { ...original, definitions: [original.definitions[0]] })
        await runFallback()
        await T.cache.put(T.key, { ...original, source: { etag: 'old' } })
        await runFallback()
        if ((await T.cache.get(T.key)).source.etag !== 'old') throw new Error('Failure saved incomplete cache')
        await T.cache.put(T.key, original)
        let resume
        const staged = new F.KukaPreview({ ...T.services, renderCache: { get: async key => {
          if (key !== T.key) await new Promise(resolve => { resume = resolve })
          return original
        } } })
        const base = { definitionNames: T.names, assetUrl: T.sourceUrl }
        await staged.set('swap', base)
        const firstRoot = T.scene.children[0]
        const interrupted = staged.set('swap', { ...base, assetVersion: 'interrupted' })
        staged.cancel('swap')
        resume()
        if (await interrupted || firstRoot.parent !== T.scene) throw new Error('Cancellation removed the visible robot')
        const replacement = staged.set('swap', { ...base, assetVersion: 'replacement' })
        if (T.scene.children.length !== 1 || T.scene.children[0] !== firstRoot) throw new Error('Robot vanished before replacement')
        resume()
        if (!await replacement || T.scene.children.length !== 1 || firstRoot.parent || !T.scene.children[0].children.length) throw new Error('Robot handover failed')
        staged.dispose()
        const blockedCache = { get: async () => { throw new Error('denied') }, put: async () => { throw new Error('quota') } }
        const unavailable = new F.KukaPreview({ ...services, renderCache: blockedCache })
        try { await unavailable.set('robot', { definitionNames: T.names, assetUrl: T.sourceUrl }) } catch (error) { if (!error.message.includes('test generation failure')) throw error }
        const quota = new F.KukaPreview({ ...T.services, renderCache: blockedCache, createWorker: () => ({
          terminate () {},
          postMessage (request) {
            queueMicrotask(() => {
              original.definitions.forEach(data => this.onmessage({ data: { ...data, type: 'definition', jobId: request.jobId } }))
              this.onmessage({ data: { type: 'done', jobId: request.jobId } })
            })
          }
        }) })
        if (!await quota.set('quota', { definitionNames: T.names, assetUrl: T.sourceUrl })) throw new Error('Quota failure blocked rendering')
        quota.dispose()
        const pending = new F.KukaPreview(T.services)
        const promise = pending.set('cancelled', { definitionNames: T.names, assetUrl: T.sourceUrl })
        pending.clear('cancelled')
        if (await promise !== false || T.scene.children.length) throw new Error('Cancelled cache load leaked')
        if (F.robotRenderKey(T.sourceUrl, ['arm', 'base']) === T.key) throw new Error('Definition order not isolated')
        if (F.robotRenderKey('/other.3dm', T.names) === T.key) throw new Error('Robot names not isolated')
        return builds
      })
      assert.equal(checks, 3)
    }
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ real, coldMs: cold.ms, warmMs: warm.ms, bytes: cold.bytes, definitions: cold.descriptor.length, coldRequests: cold.counts, warmRequests: warm.counts, result: 'PASS: persistent cache after reload, geometry/structure equality, independent pose, cleanup' }, null, 2))
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
