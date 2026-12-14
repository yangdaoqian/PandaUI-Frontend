(function (root, factory) {
  var dependency = root.PandaUIKernel && root.PandaUIKernel.DataTree
  if (typeof module === 'object' && module.exports) dependency = require('./DataTree').DataTree
  var api = factory(root, dependency)
  if (typeof module === 'object' && module.exports) module.exports = api
  root.PandaUIKernel = root.PandaUIKernel || {}
  root.PandaUIKernel.ParamTree = api
})(typeof window !== 'undefined' ? window : globalThis, function (global, DataTree) {
  'use strict'

  var accesses = ['', 'item', 'list', 'tree']
  var ops = ['', 'flatten', 'graft', 'simplify']
  var accessLabels = { '': 'Always (tree)', item: 'Item', list: 'List', tree: 'Tree' }
  var opLabels = { '': 'None', flatten: 'Flatten', graft: 'Graft', simplify: 'Simplify' }

  function normalizeAccess (value) { return accesses.indexOf(value) === -1 ? '' : value }
  function normalizeOp (value) { return ops.indexOf(value) === -1 ? '' : value }
  function accessLabel (value) { return accessLabels[normalizeAccess(value)] }
  function opLabel (value) { return opLabels[normalizeOp(value)] }

  // Resolve lazily: the kernel modules load in dependency order, and this file
  // may be evaluated before DataTree is registered on some hosts.
  function dataTree () {
    if (DataTree) return DataTree
    return global.PandaUIKernel && global.PandaUIKernel.DataTree
  }

  function toTree (value) {
    var Tree = dataTree()
    return typeof Tree === 'function' ? Tree.from(value) : null
  }

  function flatten (value) {
    var tree = toTree(value)
    if (!tree) return value
    var flat = new (dataTree())()
    flat.ensurePath('{0}')
    tree.values().forEach(function (item) { flat.add('{0}', item) })
    return flat.toLegacy()
  }

  function graft (value) {
    var tree = toTree(value)
    if (!tree) return value
    var grafted = new (dataTree())()
    tree.paths().forEach(function (path) {
      tree.getBranch(path).forEach(function (item, index) {
        grafted.add(path.append(index), item)
      })
    })
    if (!grafted.paths().length) grafted.ensurePath('{0}')
    return grafted.toLegacy()
  }

  // Simplify removes the indices every branch shares, then merges duplicate
  // paths, matching Grasshopper's "remove overlapping indices" behaviour.
  function simplify (value) {
    var tree = toTree(value)
    if (!tree) return value
    var paths = tree.paths()
    if (paths.length < 2) return tree.toLegacy()
    var indices = paths.map(function (path) { return path.toArray() })
    var shared = 0
    var shortest = indices.reduce(function (minimum, list) { return Math.min(minimum, list.length) }, Infinity)
    while (shared < shortest && indices.every(function (list) { return list[shared] === indices[0][shared] })) shared++
    var result = new (dataTree())()
    paths.forEach(function (path) {
      var trimmed = path.toArray().slice(shared)
      var key = trimmed.length ? trimmed : [0]
      tree.getBranch(path).forEach(function (item, index) {
        result.add(key, item, tree._branches.get(path.toString()).previews[index])
      })
    })
    if (!result.paths().length) result.ensurePath('{0}')
    return result.toLegacy()
  }

  function applyOp (value, op) {
    op = normalizeOp(op)
    if (!op) return value
    if (!dataTree()) return value
    if (op === 'flatten') return flatten(value)
    if (op === 'graft') return graft(value)
    if (op === 'simplify') return simplify(value)
    return value
  }

  function applyAccess (value, access) {
    access = normalizeAccess(access)
    if (!access) return value
    if (!dataTree()) return value
    var tree = toTree(value)
    if (!tree) return value
    if (access === 'tree') return tree.toLegacy()
    if (access === 'list') return tree.values()
    var first = tree.first()
    return first
  }

  function process (value, options) {
    if (value === undefined) return undefined
    options = options || {}
    var result = applyOp(value, options.op)
    return applyAccess(result, options.access)
  }

  function describe (options) {
    options = options || {}
    var parts = []
    if (normalizeOp(options.op)) parts.push(opLabel(options.op))
    if (normalizeAccess(options.access)) parts.push(accessLabel(options.access) + ' access')
    return parts.join(' \u00b7 ')
  }

  return {
    accesses: accesses,
    ops: ops,
    normalizeAccess: normalizeAccess,
    normalizeOp: normalizeOp,
    accessLabel: accessLabel,
    opLabel: opLabel,
    flatten: flatten,
    graft: graft,
    simplify: simplify,
    applyOp: applyOp,
    applyAccess: applyAccess,
    process: process,
    describe: describe
  }
})
