<template>
  <section class="annotations" @keydown.stop>
    <label>Annotation
      <select v-model="kind"><option v-for="item in kinds" :key="item">{{ item }}</option></select>
    </label>
    <label v-if="kind !== 'Hatch'">Text
      <textarea v-model="text" rows="3" maxlength="2048" :placeholder="kind === 'Distance' ? '<> = measured distance' : 'Review note'" />
    </label>
    <label v-if="kind !== 'Hatch'">Height (model units) <input type="number" min="0.000001" step="any" v-model.number="height"></label>
    <label>Color <input type="color" v-model="color"></label>
    <label>Construction plane <select v-model="plane"><option>XY</option><option>XZ</option><option>YZ</option><option v-if="customPlane" value="custom">Annotation plane</option></select></label>
    <button type="button" @click="start">Place in model</button>
    <button type="button" @click="readSelection">Read selected annotation</button>
    <button type="button" @click="apply">Apply to selected annotation</button>
    <output aria-live="polite">{{ message }}</output>
  </section>
</template>
<script setup>
import { ref, onBeforeUnmount } from 'vue'
import { Vector3 } from 'three'
import app from '../PandaUIApp'
import { sceneObjectLocked } from '../GeometryDocumentViewState'
import { writeAnnotation } from '../modeling/ModelAnnotation'

const kinds = ['Distance', 'Text', 'Leader', 'Hatch']
const kind = ref('Distance'), text = ref(''), height = ref(2.5), color = ref('#ffb34d'), plane = ref('XY'), message = ref('')
const pipeline = () => app.getDisplayPipeline()
const customPlane = ref(null)
let pending = null

function selected () {
  const object = pipeline().getSelectedObjectRoot()
  if (!object?.userData.modelAnnotation) throw new Error('Select a model annotation created with this panel.')
  if (sceneObjectLocked(object) || object.userData.readOnly) throw new Error('This annotation is locked.')
  return object
}
function readSelection () {
  try {
    const spec = selected().userData.modelAnnotation
    kind.value = spec.kind; text.value = spec.text; height.value = spec.height; color.value = spec.color
    customPlane.value = typeof spec.plane === 'object' ? spec.plane : null
    plane.value = customPlane.value ? 'custom' : spec.plane
    message.value = 'Annotation loaded.'
  } catch (error) { message.value = error.message }
}
function style () {
  if (!Number.isFinite(height.value) || height.value <= 0) throw new Error('Enter a positive height.')
  return { text: text.value, height: height.value, color: color.value }
}
function changed (root) {
  pipeline().setSelectedObject(root)
  pipeline().refreshSelectionHighlight()
  pipeline().setDirtyFlag()
  window.PandaUISceneWorkspace?.notify()
  message.value = root.name
}
function apply () {
  try {
    const root = selected()
    const doc = app.modelDocuments().find(d => root.parent === d.three.middleground)
    if (!doc || doc.disposed || doc.renderOnly) throw new Error('Open the editable model document.')
    const spec = root.userData.modelAnnotation
    changed(writeAnnotation(doc, app.getNodeC(), { ...spec, ...style() }, root))
  } catch (error) { message.value = error.message }
}
async function start () {
  try {
    pending?.cancel()
    const spec = { kind: kind.value, plane: plane.value === 'custom' ? JSON.parse(JSON.stringify(customPlane.value)) : plane.value, ...style(), points: [] }
    if (['Text', 'Leader'].includes(spec.kind) && !spec.text.trim()) throw new Error('Enter the annotation text first.')
    const doc = app.getActiveModel() || await app.createLocalPrivateDocument()
    if (doc.renderOnly) throw new Error('Open an editable model document to add annotations.')
    const finish = () => { if (pending === tool) { pending = null; pipeline().setModelingTool(null) } }
    const tool = {
      title: spec.kind + ' · Pick ' + (spec.kind === 'Text' ? 'insertion point' : 'first point'),
      pickModelSurface: true,
      getConstructionPlane: () => typeof spec.plane === 'string' ? spec.plane : 'XY',
      setConstructionPlane (value) { spec.plane = value },
      getSnapSettings: () => ({ gridSnap: false }),
      getSnapAnchor: () => spec.points[spec.points.length - 1],
      pointerClick (point) {
        if (doc.disposed || !app.modelDocuments().includes(doc)) { finish(); return }
        spec.points.push(point.toArray())
        if (spec.kind !== 'Text' && spec.points.length === 1) {
          tool.title = spec.kind + ' · Pick second point'
          pipeline().updateModelingPanel()
          return
        }
        try { changed(writeAnnotation(doc, app.getNodeC(), spec)) } catch (error) { message.value = error.message }
        finish()
      },
      submitCoordinates (xyz) { if (xyz.length === 3 && xyz.every(Number.isFinite)) this.pointerClick(new Vector3(...xyz)) },
      cancel: finish, deactivate: finish
    }
    pending = tool
    pipeline().setModelingTool(tool)
    message.value = tool.title
  } catch (error) { message.value = error.message }
}
onBeforeUnmount(() => pending?.cancel())
</script>
<style scoped>
.annotations { display: grid; gap: 10px; padding: 12px; }
.annotations label { display: grid; gap: 3px; }
.annotations input,.annotations textarea,.annotations select,.annotations button { font: inherit; }
.annotations output { overflow-wrap: anywhere; }
</style>
