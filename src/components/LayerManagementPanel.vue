<template>
  <div class="layer-management" @keydown.stop @contextmenu.prevent>
    <q-btn v-if="!documents.length" flat dense icon="add" label="New layer" @click="prompt('', '', 'new')" />
    <div v-for="group in documents" :key="group.id">
      <div class="row items-center q-px-xs">
        <strong class="col ellipsis" :title="group.name">{{ group.name }}</strong>
        <q-btn flat round dense icon="add" aria-label="New root layer" :disable="!group.editable" @click="prompt(group.id, '', 'new')" />
      </div>
      <q-item v-for="row in group.rows" :key="row.path" dense clickable :data-layer-path="row.path"
        :style="{ paddingLeft: (4 + row.depth * 14) + 'px' }" @click="toggle(group.id, row)">
        <q-icon :name="row.branch ? (row.open ? 'arrow_drop_down' : 'arrow_right') : 'layers'" class="self-center" />
        <q-btn flat round dense size="sm" :icon="row.visible ? 'visibility' : 'visibility_off'" :aria-label="row.visible ? 'Hide layer' : 'Show layer'" @click.stop="run(group.id, row.path, 'visibility')" />
        <q-item-section>{{ row.label }}</q-item-section>
        <q-icon v-if="row.locked" name="lock" class="self-center" />
        <q-menu context-menu touch-position @before-show="prepare(group.id)">
          <q-list dense style="min-width: 190px">
            <q-item v-for="entry in commands(group, row)" :key="entry[0]" clickable v-close-popup :disable="!!entry[2]" @click="run(group.id, row.path, entry[0])">
              <q-item-section>{{ entry[1] }}</q-item-section>
            </q-item>
          </q-list>
        </q-menu>
      </q-item>
    </div>
    <div v-if="message" class="q-pa-xs" role="status">{{ message }}</div>
    <q-dialog v-model="dialog">
      <q-card style="min-width: 300px" class="q-pa-md" @keydown.stop>
        <form @submit.prevent="submit">
          <strong>{{ title }}</strong>
          <p v-if="action === 'delete'">Delete this layer and its sublayers? Their objects will move to {{ destination }}.</p>
          <q-input v-else v-model="name" autofocus dense label="Layer name" />
          <div v-if="error" role="alert" class="text-negative">{{ error }}</div>
          <q-card-actions align="right"><q-btn flat label="Cancel" v-close-popup /><q-btn type="submit" color="primary" :label="action === 'delete' ? 'Delete' : 'OK'" :disable="saving" /></q-card-actions>
        </form>
      </q-card>
    </q-dialog>
  </div>
</template>

<script>
import app from '../PandaUIApp'
import { copyToClipboard } from 'quasar'
import { documentGeometryLocked, documentItemLocked, documentIsolationActive } from '../GeometryDocumentViewState'
import { editableLayers, editLayer, findLayer, layerObjects, layerReference, selectedLayerObjects } from '../display/LayerCommands'

const titles = { new: 'New layer', child: 'New sublayer', rename: 'Rename layer', delete: 'Delete layer' }
const docById = id => app.modelDocuments().find(doc => doc.documentId === id)
const rowKey = (id, path) => JSON.stringify([id, path])

export default {
  name: 'LayerManagementPanel',
  props: { state: { type: Object, required: true } },
  data: () => ({ expanded: new Set(), revision: 0, canTransfer: false, message: '', error: '', dialog: false, saving: false, id: '', path: '', action: '', name: '' }),
  computed: {
    documents () {
      // Documents and Three.js objects are deliberately outside Vue's reactive graph.
      void this.state
      void this.revision
      return app.modelDocuments().map(doc => {
        const rows = []
        const visit = (nodes, depth) => {
          for (const layer of nodes || []) {
            const path = layer.fullPath
            const open = this.expanded.has(rowKey(doc.documentId, path))
            rows.push({ path, label: layer.label, depth, open, branch: !!layer.children?.length, visible: layer.visible !== false, locked: documentGeometryLocked(layerReference(doc, path)) })
            if (open) visit(layer.children, depth + 1)
          }
        }
        visit(doc.layers, 0)
        return { id: doc.documentId, name: doc.name, rows, editable: editableLayers(doc) }
      })
    },
    title () { return titles[this.action] },
    destination () { return this.path.split('::').slice(0, -1).join('::') || (this.path === 'Default' ? 'Unlayered' : 'Default') }
  },
  mounted () { window.addEventListener('pandaui-document-view-changed', this.refresh) },
  beforeUnmount () { window.removeEventListener('pandaui-document-view-changed', this.refresh) },
  methods: {
    refresh () { this.revision++ },
    toggle (id, row) {
      const key = rowKey(id, row.path)
      if (row.branch) this.expanded.has(key) ? this.expanded.delete(key) : this.expanded.add(key)
    },
    prepare (id) {
      this.message = ''
      this.canTransfer = !!selectedLayerObjects(docById(id), app.getDisplayPipeline()).length
    },
    commands (group, row) {
      const disabled = !group.editable || row.locked
      return [
        ['visibility', row.visible ? 'Hide layer' : 'Show layer'], ['show', 'Show all children', !row.branch],
        ['lock', row.locked ? 'Unlock layer' : 'Lock layer'], ['isolate', 'Isolate layer'], ['end', 'End isolation', !documentIsolationActive()],
        ['select', 'Select layer objects'], ['select-all', 'Select layer and sublayer objects', !row.branch],
        ['move', 'Move selected objects here', disabled || !this.canTransfer], ['copy', 'Copy selected objects here', disabled || !this.canTransfer],
        ['new', titles.new, !group.editable], ['child', titles.child, disabled], ['rename', titles.rename, disabled], ['delete', titles.delete, disabled],
        ['path', 'Copy full path'], ['expand', row.open ? 'Collapse sublayers' : 'Expand sublayers', !row.branch]
      ]
    },
    prompt (id, path, action) {
      Object.assign(this, { id, path, action, name: action === 'rename' ? path.split('::').pop() : '', error: '', dialog: true })
    },
    async submit () {
      if (this.saving) return
      this.saving = true
      try {
        if (this.action !== 'delete' && (!this.name.trim() || this.name.includes('::'))) throw new Error('Enter a layer name without (::).')
        const doc = this.id ? docById(this.id) : await app.createLocalPrivateDocument()
        if (!doc) throw new Error('The document was closed.')
        editLayer(doc, this.path, this.action, this.name, app.getDisplayPipeline())
        if (this.action === 'child') this.expanded.add(rowKey(doc.documentId, this.path))
        app.refreshLayerTree()
        this.refresh()
        this.dialog = false
      } catch (e) { this.error = e.message } finally { this.saving = false }
    },
    async run (id, path, action) {
      const doc = docById(id)
      const node = findLayer(doc?.layers, path)
      if (!node) return
      if (titles[action]) return this.prompt(id, path, action)
      const pipeline = app.getDisplayPipeline()
      const ref = layerReference(doc, path)
      const walk = (layer, fn) => { fn(layer); (layer.children || []).forEach(child => walk(child, fn)) }
      try {
        this.message = ''
        if (action === 'path') await copyToClipboard(path)
        else if (action === 'expand') {
          const open = !this.expanded.has(rowKey(id, path))
          walk(node, layer => open ? this.expanded.add(rowKey(id, layer.fullPath)) : this.expanded.delete(rowKey(id, layer.fullPath)))
        } else if (action === 'lock') {
          if (documentGeometryLocked(ref) && !documentItemLocked(ref)) throw new Error('Unlock the parent layer first.')
          pipeline.setDocumentTreeLocked(ref, !documentItemLocked(ref))
        } else if (action === 'isolate' || action === 'end') pipeline.isolateDocumentTreeItem(action === 'end' ? null : ref)
        else if (action === 'select' || action === 'select-all') pipeline.setSelectedObjects(layerObjects(doc, path, action === 'select-all'))
        else if (action === 'visibility' || action === 'show') {
          if (action === 'visibility') node.visible = node.visible === false
          else walk(node, layer => { layer.visible = true })
          app.refreshLayerTree()
          if (action === 'show') pipeline.showDocumentTreeChildren(ref)
          else pipeline.setDocumentTreeVisibility(ref, node.visible)
        } else {
          editLayer(doc, path, action, '', pipeline)
          app.refreshLayerTree()
        }
        this.refresh()
      } catch (e) { this.message = e.message }
    }
  }
}
</script>
