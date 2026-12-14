<template>
  <form class="object-properties" @submit.prevent="apply" @keydown.stop>
    <p v-if="!form">{{ count > 1 ? count + ' objects selected. Select one to edit its properties.' : 'Select an object in the 3D scene.' }}</p>
    <template v-else>
      <strong>{{ form.type }}</strong>
      <small v-if="form.blockMember">Edits apply to this member in every instance of the block definition.</small>
      <small v-if="!editable">This selection is read-only.</small>
      <fieldset :disabled="!editable || saving">
        <label>Name<input v-model="form.name" type="text"></label>
        <label>Layer<select v-model="form.layer" aria-label="Layer"><option v-for="layer in layers" :key="layer">{{ layer }}</option></select></label>
        <label>Display color<input v-model="form.color" type="color"></label>
        <section v-if="form.annotation">
          <strong>Annotation</strong>
          <small v-if="form.annotation.style">Style · {{ form.annotation.style }}</small>
          <fieldset :disabled="!annotationEditable">
            <small v-if="!annotationEditable">Open the full document to edit annotation geometry.</small>
            <label v-if="!['Centermark', 'Hatch'].includes(form.annotation.kind)">Content<textarea v-model="form.annotation.text" rows="3" /></label>
            <label v-if="!['Centermark', 'Hatch'].includes(form.annotation.kind)">{{ form.annotation.kind === 'TextDot' ? 'Font height (pixels)' : 'Text height (model units before scaling)' }}<input v-model.number="form.annotation.height" type="number" min="0.000001" step="any"></label>
            <template v-if="!['Centermark', 'Hatch'].includes(form.annotation.kind)">
              <label>Font family
                <select aria-label="Font family" :value="customFont ? '' : form.annotation.fontFamily" @change="chooseFont($event.target.value)">
                  <option v-for="family in fontFamilies" :key="family" :value="family">{{ family }}</option>
                  <option value="">Other font…</option>
                </select>
              </label>
              <label v-if="customFont">Custom font family<input v-model.trim="form.annotation.fontFamily" type="text" required></label>
            </template>
            <label v-if="!['TextDot', 'Hatch'].includes(form.annotation.kind)">Model-space scale<input v-model.number="form.annotation.scale" :disabled="form.annotation.scaleEnabled === false" type="number" min="0.000001" step="any"></label>
          </fieldset>
        </section>
        <section v-if="form.block">
          <strong>Block instance</strong>
          <small v-if="form.block.definition">Definition · {{ form.block.definition }}</small>
          <div v-for="(label, key) in transformLabels" :key="key">
            <span>{{ label }}</span>
            <div class="axes"><label v-for="(axis, i) in axes" :key="axis">{{ axis }}<input v-model.number="form.block[key][i]" type="number" step="any" :aria-label="key + ' ' + axis"></label></div>
          </div>
        </section>
        <label>User text (JSON key/value pairs)<textarea v-model="form.userText" rows="3" spellcheck="false" /></label>
        <button type="submit" :disabled="!dirty">Apply changes</button>
      </fieldset>
      <small>Object ID · {{ objectId }}</small>
    </template>
    <output aria-live="polite">{{ message }}</output>
  </form>
</template>

<script setup>
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import app from '../PandaUIApp'
import { applyObjectProperties, describeObject, propertySelection, readArchivedAnnotation } from '../display/ObjectProperties'

const form = ref(null), count = ref(0), layers = ref([]), editable = ref(false), annotationEditable = ref(false)
const objectId = ref(''), message = ref(''), saving = ref(false), baseline = ref('')
const axes = ['X', 'Y', 'Z']
const transformLabels = { position: 'Position in parent space', rotation: 'Rotation (degrees)', scale: 'Instance scale' }
const dirty = computed(() => form.value && JSON.stringify(form.value) !== baseline.value)
const commonFonts = ['Arial', 'Calibri', 'Cambria', 'Consolas', 'Courier New', 'Georgia', 'Microsoft YaHei', 'Segoe UI', 'SimHei', 'SimSun', 'Times New Roman', 'Verdana']
const originalFont = ref(''), customFont = ref(false)
const fontFamilies = computed(() => originalFont.value && !commonFonts.includes(originalFont.value) ? [originalFont.value, ...commonFonts] : commonFonts)
function chooseFont (family) {
  customFont.value = !family
  form.value.annotation.fontFamily = family
}
const inspected = new WeakSet()
let target, doc, unsubscribe
function refresh (force = false) {
  const selection = propertySelection()
  count.value = selection.count
  editable.value = selection.editable === true
  annotationEditable.value = !!selection.doc && !selection.doc.renderOnly
  if (!force && target === selection.root && doc === selection.doc && dirty.value) return
  target = selection.root
  doc = selection.doc
  const next = target ? describeObject(target) : null
  form.value = next
  originalFont.value = next?.annotation?.fontFamily || ''
  customFont.value = false
  baseline.value = JSON.stringify(next)
  objectId.value = target?.userData.pandauiObjectId || target?.uuid || ''
  const paths = new Set()
  const visit = nodes => nodes?.forEach(node => { paths.add(node.fullPath); visit(node.children) })
  visit(doc?.layers)
  if (next) paths.add(next.layer)
  layers.value = [...paths]
  message.value = ''
  if (target && doc?.localFileLoaded && !doc.renderOnly && !target.userData.modelAnnotation && !target.userData.annotationProperties?.fontFamily && !inspected.has(target) &&
      /^(Text|TextDot|Leader|Dimension|DimLinear|DimAngular|DimOrdinate|DimRadial|Centermark)$/.test(next.type)) {
    const root = target
    inspected.add(root)
    readArchivedAnnotation(doc, root).then(fields => {
      root.userData.annotationProperties = fields
      if (target === root && !dirty.value) refresh(true)
    }).catch(error => { if (target === root) message.value = error.message })
  }
}
async function apply () {
  if (saving.value || !dirty.value) return
  const original = target
  saving.value = true
  try {
    await applyObjectProperties(doc, target, JSON.parse(baseline.value), JSON.parse(JSON.stringify(form.value)))
    refresh(true)
    if (target === original) message.value = 'Changes applied.'
  } catch (error) { message.value = error.message } finally { saving.value = false }
}
const update = () => refresh()
onMounted(() => {
  unsubscribe = app.onSelectionChanged(update)
  window.addEventListener('pandaui-document-view-changed', update)
  window.addEventListener('pandaui-scene-content-changed', update)
})
onBeforeUnmount(() => {
  unsubscribe?.()
  window.removeEventListener('pandaui-document-view-changed', update)
  window.removeEventListener('pandaui-scene-content-changed', update)
})
</script>

<style scoped>
.object-properties, .object-properties fieldset, .object-properties section { display: grid; gap: 8px; }
.object-properties { padding: 10px; }
.object-properties fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
.object-properties label { display: grid; gap: 2px; min-width: 0; }
.object-properties input, .object-properties textarea, .object-properties select, .object-properties button { font: inherit; min-width: 0; }
.object-properties .axes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
.object-properties small, .object-properties output { overflow-wrap: anywhere; }
</style>
