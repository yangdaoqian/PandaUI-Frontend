// Regression for a wrong-answer bug in Solid Intersection.
//
// The node had a containment fallback for when the CSG engine returns nothing:
// if one operand was inside the other, that operand IS the intersection. It
// tested a SINGLE interior point of A against B. Two r=6 spheres 4 apart overlap
// only partially, yet A's interior point lies inside B, so the node returned the
// whole of A — the preview showed the unmodified first sphere.
//
// The fallback now requires every vertex of the candidate to be inside the
// container. This test pins that: a partial overlap must not return an operand.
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
    const started = process.hrtime.bigint()
    const result = global.PandaUIPackageExecution.execute(module, { version: 1, operation: 'native.solve', nodeId: entry.id, inputs })
    return {
      ms: Number(process.hrtime.bigint() - started) / 1e6,
      warnings: (result.runtimeMessages && result.runtimeMessages.warnings) || [],
      values: Object.values(result.outputs[0] || {}).flatMap(branch => branch[1])
    }
  }

  const bboxOf = packet => {
    if (!packet || !packet.data) return null
    const geometry = module.CommonObject.decode(packet.data)
    const box = geometry.getBoundingBox()
    const result = { minX: box.min[0], maxX: box.max[0], minY: box.min[1], maxY: box.max[1] }
    geometry.delete()
    return result
  }

  const sphere = (x, r) => solve('Sphere', [tree([planeAt(x)]), tree([r])]).values[0]
  const cylinder = x => solve('Cylinder', [tree([planeAt(x)]), tree([4]), tree([10])]).values[0]

  const report = {}

  // Partial overlap: the bug. A∩B is a lens around x -2..6, so returning all of A
  // (x -6..6) is wrong. Any result that spans A's full extent is the old bug.
  let result = solve('Solid Intersection', [tree([sphere(0, 6)]), tree([sphere(4, 6)])])
  report.partialOverlap = {
    warnings: result.warnings,
    ms: result.ms,
    bbox: bboxOf(result.values[0])
  }

  // Full containment: the fallback's legitimate case, which must still work.
  result = solve('Solid Intersection', [tree([sphere(0, 6)]), tree([sphere(0, 2)])])
  report.containment = { warnings: result.warnings, bbox: bboxOf(result.values[0]) }

  // Disjoint solids intersect to nothing.
  result = solve('Solid Intersection', [tree([cylinder(0)]), tree([cylinder(60)])])
  report.disjoint = { warnings: result.warnings, bbox: bboxOf(result.values[0]) }

  // The control that must keep working.
  result = solve('Solid Intersection', [tree([cylinder(0)]), tree([cylinder(3)])])
  report.cylinderPair = { warnings: result.warnings, bbox: bboxOf(result.values[0]) }

  process.stdout.write(JSON.stringify(report))
}

const watchdog = setTimeout(() => {
  process.stderr.write('HANG: boolean containment test did not finish within 240 s\\n')
  process.exit(2)
}, 240000)
main().then(() => { clearTimeout(watchdog) }).catch(error => {
  clearTimeout(watchdog)
  process.stderr.write(String((error && error.stack) || error) + '\\n')
  process.exit(1)
})
`

function run () {
  const workDir = path.join(root, '.tmp', 'boolean-containment-test')
  fs.mkdirSync(workDir, { recursive: true })
  const runner = path.join(workDir, 'run.cjs')
  fs.writeFileSync(runner, RUNNER)
  const stdout = execFileSync(process.execPath, [runner], { cwd: root, encoding: 'utf8', timeout: 300000 })
  return JSON.parse(stdout)
}

const report = run()

// The bug: a partial overlap must never return operand A unchanged.
const partial = report.partialOverlap
if (partial.bbox) {
  assert.ok(!(Math.abs(partial.bbox.minX - -6) < 0.05 && Math.abs(partial.bbox.maxX - 6) < 0.05),
    'Solid Intersection returned operand A unchanged for a partial overlap (' +
    partial.bbox.minX.toFixed(2) + '..' + partial.bbox.maxX.toFixed(2) + '); ' +
    'the intersection of two r=6 spheres 4 apart is a lens around x -2..6')
} else {
  // Returning nothing is an honest failure; the requirement is that it does not
  // hand back a wrong solid.
  assert.ok(partial.warnings.some(warning => /empty|failed/i.test(warning)),
    'Solid Intersection must explain an empty result: ' + JSON.stringify(partial.warnings))
}
// A hopeless operation must fail fast rather than grinding for tens of seconds.
assert.ok(partial.ms < 15000, 'a failed sphere intersection should not take ' + partial.ms.toFixed(0) + ' ms')

// Real containment still resolves to the inner solid.
assert.ok(report.containment.bbox, 'concentric containment produced no result')
assert.ok(Math.abs(report.containment.bbox.minX - -2) < 0.1 && Math.abs(report.containment.bbox.maxX - 2) < 0.1,
  'a r=2 sphere inside a r=6 sphere must intersect to x -2..2, got ' +
  report.containment.bbox.minX.toFixed(2) + '..' + report.containment.bbox.maxX.toFixed(2))

// Disjoint solids must not report a whole operand either.
assert.equal(report.disjoint.bbox, null, 'disjoint solids must intersect to nothing')

// The working control.
assert.ok(report.cylinderPair.bbox, 'cylinder pair intersection produced no result')
assert.ok(Math.abs(report.cylinderPair.bbox.minX - -1.12) < 0.15,
  'cylinder pair intersection must start near x=-1.12, got ' + report.cylinderPair.bbox.minX.toFixed(2))

console.log('PASS: Solid Intersection no longer returns an operand for a partial overlap ' +
  '(two r=6 spheres 4 apart: ' +
  (partial.bbox ? 'x ' + partial.bbox.minX.toFixed(2) + '..' + partial.bbox.maxX.toFixed(2) : 'empty with an explanation') +
  ', ' + partial.ms.toFixed(0) + ' ms); full containment still resolves to the inner solid (x ' +
  report.containment.bbox.minX.toFixed(2) + '..' + report.containment.bbox.maxX.toFixed(2) +
  '), disjoint solids give nothing, and a cylinder pair still intersects at x ' +
  report.cylinderPair.bbox.minX.toFixed(2) + '..' + report.cylinderPair.bbox.maxX.toFixed(2))
