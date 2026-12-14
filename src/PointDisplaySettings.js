import * as THREE from 'three'

const materials = new Set()
const textures = new Map()
const settings = { size: 8, shape: 'square' }
const shapes = ['square', 'circle', 'cross', 'diamond']

function outlinePreviewPoint (shader) {
  // Resolve coincident faces at the marker's depth, including the perspective
  // logarithmic-depth path. Keep the bias independent of model units.
  shader.vertexShader = shader.vertexShader.replace('#include <logdepthbuf_vertex>', `#include <logdepthbuf_vertex>
    gl_Position.z -= 0.000001 * gl_Position.w;
    #if defined(USE_LOGDEPTHBUF) && defined(USE_LOGDEPTHBUF_EXT)
      vFragDepth *= 0.999999;
    #endif`)
  // The canvas texture supplies only the shape mask. Filtering its RGB at
  // the edge of a narrow stroke must not change the requested marker color.
  shader.fragmentShader = 'uniform float size;\n' + shader.fragmentShader
    .replace('#include <color_fragment>', 'diffuseColor.rgb = diffuse;\n#include <color_fragment>')
    .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
    float stroke = min(0.16, 1.25 / max(size, 1.0));
    vec2 inset = min(gl_PointCoord, 1.0 - gl_PointCoord);
    bool border = min(inset.x, inset.y) < stroke;
    #ifdef USE_MAP
      vec2 dx = vec2(stroke, 0.0), dy = dx.yx;
      border = border || min(min(texture2D(map, uv + dx).a, texture2D(map, uv - dx).a),
                             min(texture2D(map, uv + dy).a, texture2D(map, uv - dy).a)) < 0.5;
    #endif
    if (border) diffuseColor.rgb = vec3(dot(diffuseColor.rgb, vec3(.2126,.7152,.0722)) > .35 ? .025 : .95);
    diffuseColor.a = 1.0;`)
}

export function configurePreviewPoint (material) {
  material.opacity = 1
  material.alphaTest = 0.5
  material.transparent = false
  material.depthTest = true
  material.depthWrite = true
  material.toneMapped = false
  material.onBeforeCompile = outlinePreviewPoint
}

function pointTexture (shape) {
  if (shape === 'square') return null
  if (textures.has(shape)) return textures.get(shape)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  if (shape === 'circle') {
    context.beginPath()
    context.arc(32, 32, 31, 0, Math.PI * 2)
    context.fill()
  } else if (shape === 'cross') {
    context.fillRect(25, 0, 14, 64)
    context.fillRect(0, 25, 64, 14)
  } else {
    context.beginPath()
    context.moveTo(32, 0)
    context.lineTo(64, 32)
    context.lineTo(32, 64)
    context.lineTo(0, 32)
    context.closePath()
    context.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  textures.set(shape, texture)
  return texture
}

function applySettings (material) {
  const map = pointTexture(settings.shape)
  if (material.map !== map) {
    material.map = map
    material.needsUpdate = true
  }
  material.size = settings.size
  material.sizeAttenuation = false
  material.alphaTest = Math.max(0.000001, material.opacity * 0.5)
}

export function createPointMaterial (options = {}) {
  const material = new THREE.PointsMaterial({ ...options, sizeAttenuation: false })
  applySettings(material)
  materials.add(material)
  material.addEventListener('dispose', () => {
    materials.delete(material)
    if (materials.size === 0) {
      textures.forEach(texture => texture.dispose())
      textures.clear()
    }
  })
  return material
}

export function setPointDisplaySettings (value = {}) {
  const previous = { ...settings }
  if (value.size != null && Number.isFinite(Number(value.size))) settings.size = Math.min(64, Math.max(1, Math.round(Number(value.size))))
  if (shapes.includes(value.shape)) settings.shape = value.shape
  if (settings.size !== previous.size || settings.shape !== previous.shape) materials.forEach(applySettings)
  return { ...settings }
}
