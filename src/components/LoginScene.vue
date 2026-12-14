<template>
  <div ref="host" class="login-scene" aria-hidden="true" />
</template>

<script>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import * as THREE from 'three'
import SceneUtilities from '../SceneUtilities'
import { createDraftingBackdrop, setDraftingGridContrast } from '../display/DraftingBackdrop'

export default {
  setup () {
    const host = ref(null)
    let renderer
    let scene
    let backdrop
    let camera
    let observer
    let frame
    const viewportSize = new THREE.Vector2()

    function draw () {
      frame = null
      if (!renderer || !host.value) return
      const width = Math.max(1, host.value.clientWidth)
      const height = Math.max(1, host.value.clientHeight)
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
      renderer.setSize(width, height)
      renderer.getDrawingBufferSize(viewportSize)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      backdrop.material.uniforms.viewport.value.set(width, height)
      renderer.render(scene, camera)
    }

    function requestDraw () {
      if (frame == null) frame = requestAnimationFrame(draw)
    }

    function dispose () {
      observer?.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', requestDraw)
      if (scene) {
        scene.traverse(object => {
          object.geometry?.dispose()
          const materials = Array.isArray(object.material) ? object.material : [object.material]
          materials.forEach(material => material?.dispose())
        })
        while (scene.children.length) scene.remove(scene.children[0])
        scene = null
      }
      if (renderer) {
        renderer.dispose()
        renderer.forceContextLoss()
        renderer.domElement.remove()
        renderer = null
      }
    }

    onMounted(() => {
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true })
        host.value.appendChild(renderer.domElement)
        scene = new THREE.Scene()
        backdrop = createDraftingBackdrop()
        scene.add(backdrop)
        const grid = SceneUtilities.createGrid()
        setDraftingGridContrast(grid, true)
        // Give the login viewport its own shader viewport size; do not modify
        // the main document renderer's shared uniforms or scene state.
        grid.traverse(object => {
          const uniform = object.material?.uniforms?.viewport_size
          if (uniform) uniform.value = viewportSize
        })
        scene.add(grid)
        camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500)
        camera.up.set(0, 0, 1)
        camera.position.set(30, -42, 32)
        camera.lookAt(0, 0, 0)
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(requestDraw)
          observer.observe(host.value)
        }
        window.addEventListener('resize', requestDraw)
        draw()
      } catch (error) {
        dispose()
        console.warn('The sign-in 3D background is unavailable:', error.message)
      }
    })
    onBeforeUnmount(dispose)
    return { host }
  }
}
</script>

<style scoped>
.login-scene { position: fixed; inset: 0; z-index: 0; pointer-events: none; background: #f8f5ef; }
.login-scene :deep(canvas) { display: block; width: 100%; height: 100%; }
</style>
