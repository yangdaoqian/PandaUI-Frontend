<template>
  <div class="viewport-overlay">
    <gpu-preference-notice :gpu="state.gpu" />
    <nav v-if="state.snaps && !state.menu" class="object-snaps" aria-label="Object snaps" @pointerdown.stop @pointerup.stop @contextmenu.prevent>
      <button v-for="(enabled, name) in state.snaps" :key="name" type="button" :title="snapTitles[name]"
        :aria-pressed="enabled" :disabled="state.snaps.Disable && name !== 'Disable'"
        @click="$emit('action', { type: 'toggle-snap', name })">{{ name }}</button>
    </nav>
    <span v-if="state.snapHit" class="snap-hit" :style="position(state.snapHit)">{{ state.snapHit.mode }}</span>
    <Teleport v-if="state.pnurbsEdit" to="#canvasParent">
    <div ref="editToolbar" class="pnurbs-edit" role="toolbar" aria-label="PNurbs Edit Mode"
      @pointerdown.stop @pointerup.stop @contextmenu.prevent>
      <button v-for="name in state.pnurbsEdit.tools || tools" :key="name" type="button"
        :disabled="state.pnurbsEdit.busy || state.pnurbsEdit.disabled.includes(name)"
        :aria-pressed="state.pnurbsEdit.active.includes(name)"
        @click.stop="$emit('action', { type: 'pnurbs-edit', name })">{{ name }}</button>
    </div>
    </Teleport>
    <div v-if="state.status" class="viewport-status" role="status">{{ state.status }}</div>
    <div v-if="state.selection" ref="selection" class="viewport-selection" :style="position(state.selection)">
      <div v-for="row in state.selection.rows" :key="row[0]"><span>{{ row[0] }}: </span>{{ row[1] }}</div>
    </div>
    <div v-if="state.menu" ref="menu" class="viewport-menu" data-viewport-menu :style="position(state.menu)" @pointerdown.stop @contextmenu.prevent>
      <button v-if="submenu" type="button" @click="submenu = null">‹ Back</button>
      <label v-if="submenu && optionCount > 40">Find option <input v-model.trim="search" type="search"></label>
      <template v-if="submenu?.filters">
        <strong>{{ submenu.label }}</strong>
        <label>Search in <select v-model="scope"><option value="selection">Current selection</option><option value="scene">Visible scene</option></select></label>
        <small>Left-click to toggle values. Right-click to use only one.</small>
        <div v-for="group in visibleFilters" :key="group.key">
          <div class="viewport-menu-heading">{{ group.key }}</div>
          <button v-for="value in group.values" :key="value" type="button" :aria-label="group.key + ' · ' + value" :aria-pressed="checked(group.key, value)"
            @click="toggle(group.key, value)" @contextmenu.stop.prevent="toggle(group.key, value, true)">{{ value || '(empty)' }}</button>
        </div>
        <button class="filter-apply" type="button" :disabled="!choices.length" @click="choose({ type: 'selection-filter', choices, scope })">Apply Filter</button>
      </template>
      <template v-for="(item, index) in visibleItems" :key="index">
        <hr v-if="item.separator">
        <div v-else-if="item.heading" class="viewport-menu-heading">{{ item.heading }}</div>
        <button v-else-if="item.filters || item.children" type="button" :disabled="item.disabled" @click="openSubmenu(item)">{{ item.label }} ›</button>
        <button v-else type="button" :disabled="item.disabled" @click="choose(item)">{{ item.label }}</button>
      </template>
      <button v-if="hasMore" type="button" @click="limit += 100">Show more</button>
    </div>
    <section v-if="state.modeling" class="viewport-modeling" data-viewport-modeling @pointerdown.stop @contextmenu.prevent>
      <strong>{{ state.modeling.title || 'Line · Modeling' }}</strong>
      <label>Plane <select :value="state.modeling.plane" @change="action('plane', $event.target.value)"><option>XY</option><option>XZ</option><option>YZ</option></select></label>
      <div v-if="!state.modeling.pickModelSurface" class="viewport-modeling-row">
        <label><input type="checkbox" :checked="state.modeling.gridSnap" @change="action('grid', $event.target.checked)">Grid</label>
        <input aria-label="Grid spacing" type="number" min="0.000001" step="any" :value="state.modeling.gridSize" @change="action('grid-size', Number($event.target.value))">
      </div>
      <form class="viewport-modeling-row" @submit.prevent="submitPoint">
        <input v-for="(axis, index) in ['X', 'Y', 'Z']" :key="axis" v-model="coordinates[index]" type="number" step="any" :aria-label="axis + ' coordinate'" :placeholder="axis" required>
        <button type="submit">Set Point</button>
      </form>
      <div>{{ state.pointer || 'Pointer: —' }}</div>
    </section>
  </div>
</template>

<script>
import { computed, ref, watch, nextTick } from 'vue'
import GpuPreferenceNotice from './GpuPreferenceNotice.vue'

export default {
  name: 'ViewportOverlay',
  components: { GpuPreferenceNotice },
  props: { state: { type: Object, required: true } },
  emits: ['action'],
  setup (props, { emit }) {
    const menu = ref(null)
    const submenu = ref(null), choices = ref([]), scope = ref('selection')
    const search = ref(''), limit = ref(100)
    const optionCount = computed(() => submenu.value?.filters?.reduce((sum, group) => sum + group.values.length, 0) || submenu.value?.children?.length || 0)
    const matches = value => !search.value || value.toLowerCase().includes(search.value.toLowerCase())
    const matchingGroups = computed(() => (submenu.value?.filters || []).map(group => ({
      key: group.key, values: matches(group.key) ? group.values : group.values.filter(matches)
    })))
    const visibleFilters = computed(() => {
      let remaining = limit.value
      return matchingGroups.value.flatMap(group => {
        if (!remaining) return []
        const values = group.values.slice(0, remaining)
        remaining -= values.length
        return values.length ? [{ key: group.key, values }] : []
      })
    })
    const matchingItems = computed(() => (submenu.value?.children || []).filter(item => matches(item.label)))
    const visibleItems = computed(() => submenu.value ? matchingItems.value.slice(0, limit.value) : props.state.menu?.items)
    const hasMore = computed(() => matchingItems.value.length + matchingGroups.value.reduce((sum, group) => sum + group.values.length, 0) > limit.value)
    watch(() => props.state.menu, () => { submenu.value = null })
    const openSubmenu = item => {
      submenu.value = item
      choices.value = []
      search.value = ''
      limit.value = 100
      scope.value = item.scope || 'selection'
    }
    const checked = (key, value) => choices.value.some(([k, v]) => k === key && v === value)
    const toggle = (key, value, only = false) => {
      if (only) choices.value = [[key, value]]
      else if (checked(key, value)) choices.value = choices.value.filter(([k, v]) => k !== key || v !== value)
      else choices.value.push([key, value])
    }
    const selection = ref(null)
    const editToolbar = ref(null)
    watch(editToolbar, (element, previous, cleanup) => {
      if (!element) return
      const viewport = element.parentElement
      const resize = () => viewport.style.setProperty('--pnurbs-toolbar-bottom', (element.offsetHeight + 18) + 'px')
      resize()
      const observer = new ResizeObserver(resize)
      observer.observe(element)
      cleanup(() => { observer.disconnect(); viewport.style.removeProperty('--pnurbs-toolbar-bottom') })
    })
    const coordinates = ref(['', '', ''])
    const position = value => ({ left: value.x + 'px', top: value.y + 'px' })
    const clamp = element => {
      if (!element) return
      const rect = element.getBoundingClientRect()
      element.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - rect.width - 6)) + 'px'
      element.style.top = Math.max(6, Math.min(rect.top, window.innerHeight - rect.height - 6)) + 'px'
    }
    watch(() => [props.state.menu, props.state.selection, submenu.value], async () => { await nextTick(); clamp(menu.value); clamp(selection.value) })
    const action = (name, value) => emit('action', { type: 'modeling', name, value })
    const choose = item => { emit('action', item); emit('action', { type: 'hide-menu' }) }
    const submitPoint = () => { action('coordinates', coordinates.value.map(Number)); coordinates.value = ['', '', ''] }
    const tools = computed(() => ['Vertex', 'Edge', 'Face', 'Object', 'Loop', 'Ring',
      ...(props.state.pnurbsEdit?.showCreases ? ['Crease', 'Uncrease'] : []),
      'Knife', 'Append', 'Smooth', 'Box', 'Move', 'Rotate', 'Scale', 'Exit'])
    const snapTitles = { End: 'Endpoint', Near: 'Nearest point on a curve or edge', Point: 'Point object', Mid: 'Midpoint', Cen: 'Circle or arc center', Int: 'Intersection', Perp: 'Perpendicular from previous point', Tan: 'Tangent from previous point', Quad: 'Circle or arc quadrant', Knot: 'NURBS curve knot', Vertex: 'Mesh vertex', Project: 'Project snap onto construction plane', Disable: 'Disable object snaps' }
    return { snapTitles, menu, selection, coordinates, position, action, choose, submitPoint, tools, editToolbar, submenu, choices, scope, checked, toggle, openSubmenu, search, limit, visibleFilters, visibleItems, optionCount, hasMore }
  }
}
</script>

<style scoped>
.viewport-overlay { position: fixed; inset: 0; pointer-events: none; z-index: 1000; font: 12px/1.4 Arial, sans-serif; color: #eef4f7; }
.object-snaps { position: absolute; left: 50%; bottom: 5px; transform: translateX(-50%); display: flex; max-width: 95vw; overflow-x: auto; pointer-events: auto; background: #222932; border-radius: 4px; }
.object-snaps button { font: inherit; color: #e3e8ed; background: transparent; border: 1px solid #586470; padding: 4px 7px; cursor: pointer; }
.object-snaps button[aria-pressed=true] { background: #365e82; color: white; }
.object-snaps button:disabled { opacity: .45; }
.snap-hit { position: fixed; color: white; background: #163b49; padding: 1px 4px; transform: translate(7px,-115%); }
.snap-hit::before { content: ''; position: absolute; width: 7px; height: 7px; border: 1px solid #46ecff; left: -11px; top: calc(115% - 4px); }
.pnurbs-edit { position: absolute; right: 12px; bottom: 12px; z-index: 78; max-width: calc(100% - 24px); display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 3px; pointer-events: auto; }
.pnurbs-edit button { background: #29313b; color: #eef4f7; border: 1px solid #54606c; border-radius: 2px; padding: 6px 9px; cursor: pointer; }
.pnurbs-edit button[aria-pressed=true] { background: #24659c; border-color: #67b2ee; }
.pnurbs-edit button:disabled { opacity: .55; cursor: default; }
.viewport-status { position: absolute; top: 30px; left: 12px; color: #f0a45d; }
.viewport-selection { position: absolute; white-space: nowrap; text-shadow: 0 1px 3px #000; }
.viewport-selection span, .viewport-menu-heading { color: #73e8ff; }
.viewport-menu, .viewport-modeling { position: absolute; pointer-events: auto; border: 1px solid #ffffff2e; border-radius: 5px; background: #23282eb8; backdrop-filter: blur(8px); box-shadow: 0 5px 18px #0006; padding: 7px; }
.viewport-menu { min-width: 210px; max-width: 320px; max-height: 360px; overflow-y: auto; }
.viewport-menu button { display: block; width: 100%; border: 0; background: transparent; color: inherit; text-align: left; padding: 7px 9px; cursor: pointer; border-radius: 3px; }
.viewport-menu button:hover:enabled { background: #40c4ff2e; }
.viewport-menu button:disabled { color: #788087; cursor: default; }
.viewport-menu strong, .viewport-menu small, .viewport-menu label { display: block; margin: 5px 9px; }
.viewport-menu button[aria-pressed=true] { background: #24659c; color: white; }
.viewport-menu button[aria-pressed=true]::before { content: '✓ '; }
.viewport-menu button.filter-apply { position: sticky; bottom: 0; background: #273942; }
.viewport-menu hr { border: 0; border-top: 1px solid #ffffff24; }
.viewport-menu-heading { padding: 4px 9px; text-transform: uppercase; font-size: 11px; }
.viewport-modeling { left: 12px; bottom: 12px; width: 280px; display: grid; gap: 8px; }
.viewport-modeling label, .viewport-modeling-row { display: flex; align-items: center; gap: 6px; }
.viewport-modeling input:not([type=checkbox]), .viewport-modeling select { min-width: 0; width: 56px; flex: 1; background: #0003; color: inherit; border: 1px solid #ffffff2e; border-radius: 3px; padding: 3px; }
.viewport-modeling button { white-space: nowrap; color: #eefcff; background: #31ccec24; border: 1px solid #31ccec8c; border-radius: 3px; padding: 4px; cursor: pointer; }
</style>
