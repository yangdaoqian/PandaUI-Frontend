// A Brep input accepts a Surface value. The Sphere node outputs a surface, so
// before this fix every brep consumer rejected it with
// "Input 'Breps A' has an incompatible value."
//
// This checks the type bridging only. It does NOT claim the boolean result is
// geometrically correct for a sphere: see docs/solid-boolean-notes.md.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')

const RUNNER = `
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve('.')

async function main () {
  const module = await require(path.join(root, 'public/nodec/NodeC.js'))()
  require(path.join(root, 'public/nodec/NodePackageExecution.js'))
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/nodec/packages/nodesurfacec/manifest.json'), 'utf8'))
  const tree = value => JSON.parse(JSON.stringify({ path0: ['{0}', value] }))
  const planeAt = x => ({ __geo: 'panda.plane', data: [x, 0, 0, 1, 0, 0, 0, 1, 0] })

  const solve = (name, inputs) => {
    const entry = manifest.nodes.find(node => node.name === name)
    const result = global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId: entry.id, inputs })
    return {
      status: result.status,
      errors: (result.runtimeMessages && result.runtimeMessages.errors) || [],
      values: Object.values(result.outputs[0] || {}).flatMap(branch => branch[1])
    }
  }

  const report = { sphere: {}, cylinder: {}, booleans: [] }

  // A surface-typed output feeds a brep-typed input.
  const sphere = solve('Sphere', [tree([planeAt(0)]), tree([6])]).values[0]
  report.sphere.kind = sphere && sphere.__geo
  const cylinder = solve('Cylinder', [tree([planeAt(0)]), tree([4]), tree([10])]).values[0]
  report.cylinder.kind = cylinder && cylinder.__geo

  // Boolean nodes must accept the surface where they declare Brep.
  for (const name of ['Solid Union', 'Solid Intersection', 'Solid Difference', 'Trim Solid']) {
    const entry = manifest.nodes.find(node => node.name === name)
    const inputs = entry.inputs.map(() => tree([cylinder]))
    let outcome
    try {
      const result = solve(name, inputs)
      outcome = { name, status: result.status, errors: result.errors }
    } catch (error) {
      outcome = { name, threw: String(error.message) }
    }
    report.booleans.push(outcome)
  }

  // A cylinder pair is a clean solid, so it must produce real geometry.
  const offsetCylinder = solve('Cylinder', [tree([planeAt(3)]), tree([4]), tree([10])]).values[0]
  for (const name of ['Solid Intersection', 'Solid Difference']) {
    const result = solve(name, [tree([cylinder]), tree([offsetCylinder])])
    const out = result.values[0]
    let bbox = null
    if (out && out.data) {
      const geometry = module.CommonObject.decode(out.data)
      const box = geometry.getBoundingBox()
      bbox = [box.min[0], box.max[0]]
      geometry.delete()
    }
    report[name === 'Solid Intersection' ? 'cylIntersect' : 'cylDifference'] = { status: result.status, errors: result.errors, bbox }
  }

  process.stdout.write(JSON.stringify(report))
}

const watchdog = setTimeout(() => {
  process.stderr.write('HANG: boolean bridge did not complete within 180 s\\n')
  process.exit(2)
}, 180000)
main().then(() => { clearTimeout(watchdog) }).catch(error => {
  clearTimeout(watchdog)
  process.stderr.write(String((error && error.stack) || error) + '\\n')
  process.exit(1)
})
`

function run () {
  const workDir = path.join(root, '.tmp', 'boolean-bridge-test')
  fs.mkdirSync(workDir, { recursive: true })
  const runner = path.join(workDir, 'run.cjs')
  fs.writeFileSync(runner, RUNNER)
  const stdout = execFileSync(process.execPath, [runner], { cwd: root, encoding: 'utf8', timeout: 240000 })
  return JSON.parse(stdout)
}

const report = run()

// The surface really is a surface; that is the mismatch this fix bridges.
assert.equal(report.sphere.kind, 'panda.surface')
assert.equal(report.cylinder.kind, 'panda.surface')

// No boolean may report the old incompatibility.
for (const outcome of report.booleans) {
  const text = JSON.stringify(outcome)
  assert.ok(!/incompatible value/i.test(text), outcome.name + ' still rejects a surface: ' + text)
  assert.ok(!outcome.threw, outcome.name + ' threw: ' + outcome.threw)
}

// A clean solid pair must still compute a real result, not merely stop failing.
assert.deepEqual(report.cylIntersect.errors, [], 'Solid Intersection reported errors')
assert.ok(report.cylIntersect.bbox, 'Solid Intersection produced no geometry')
assert.ok(Math.abs(report.cylIntersect.bbox[0] - -1.12) < 0.15,
  'intersection of two r=4 cylinders 3 apart should start near x=-1.12, got ' + report.cylIntersect.bbox[0].toFixed(2))
assert.deepEqual(report.cylDifference.errors, [], 'Solid Difference reported errors')
assert.ok(report.cylDifference.bbox, 'Solid Difference produced no geometry')

console.log('PASS: a surface value now feeds a Brep input — ' +
  report.booleans.map(o => o.name).join(', ') + ' accept it with no incompatibility; ' +
  'a cylinder pair still computes real geometry (intersection x ' +
  report.cylIntersect.bbox[0].toFixed(2) + '..' + report.cylIntersect.bbox[1].toFixed(2) +
  ', difference x ' + report.cylDifference.bbox[0].toFixed(2) + '..' + report.cylDifference.bbox[1].toFixed(2) + ')')
