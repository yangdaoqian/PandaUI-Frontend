import * as THREE from 'three'
import { applyRenderMaterialSettings } from '../DisplayMaterialSettings'
import { setSurfaceSettings } from './MaterialSurface'

function isPureBlack (color) {
  return color[0] === 0 && color[1] === 0 && color[2] === 0
}

function surfaceColor (color) {
  if (isPureBlack(color)) return new THREE.Color(0.72, 0.72, 0.72)
  return new THREE.Color(color[0] / 255, color[1] / 255, color[2] / 255)
}

function clamp01 (value, fallback = 0) {
  const number = Number(value)
  return THREE.MathUtils.clamp(Number.isFinite(number) ? number : fallback, 0, 1)
}

const MATERIAL_TYPES = ['general', 'glass', 'metal', 'plastic', 'emissive', 'paint', 'textured']

function materialTypeDefaults (type) {
  switch (type) {
    case 'glass': return { metalness: 0, roughness: 0.08, transmission: 0.95, reflectivity: 0.72, clearcoat: 0.1, clearcoatRoughness: 0.08, opacity: 1, transparent: true }
    case 'metal': return { metalness: 1, roughness: 0.24, transmission: 0, reflectivity: 0.82, clearcoat: 0.08, clearcoatRoughness: 0.2, opacity: 1, transparent: false }
    case 'plastic': return { metalness: 0, roughness: 0.38, transmission: 0, reflectivity: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.25, opacity: 1, transparent: false }
    case 'emissive': return { metalness: 0, roughness: 0.55, transmission: 0, reflectivity: 0.2, clearcoat: 0, clearcoatRoughness: 0.5, opacity: 1, transparent: false, emissiveIntensity: 2 }
    case 'paint': return { metalness: 0, roughness: 0.28, transmission: 0, reflectivity: 0.55, clearcoat: 0.75, clearcoatRoughness: 0.12, opacity: 1, transparent: false }
    case 'textured': return { metalness: 0, roughness: 0.52, transmission: 0, reflectivity: 0.5, clearcoat: 0, clearcoatRoughness: 0.3, opacity: 1, transparent: false }
    default: return { metalness: 0, roughness: 0.55, transmission: 0, reflectivity: 0.5, clearcoat: 0, clearcoatRoughness: 0.28, opacity: 1, transparent: false }
  }
}

function colorHex (value, fallback = '#ffffff') {
  if (typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)) return value
  if (!Array.isArray(value)) return fallback
  return '#' + value.slice(0, 3).map(channel => Math.max(0, Math.min(255, Math.round(Number(channel) || 0))).toString(16).padStart(2, '0')).join('')
}

function surfacePatchFromAppearance (appearance = {}, materialType, values = {}) {
  return {
    materialType,
    reflection: appearance.reflection ?? appearance.reflectivity ?? values.reflectivity ?? 1,
    ior: appearance.ior ?? 1.5,
    transmission: values.transmission ?? appearance.transmission ?? 0,
    refractionRoughness: appearance.refractionRoughness ?? 0,
    frostDistance: appearance.frostDistance ?? 1000,
    thickness: appearance.thickness ?? 1,
    refractionColor: colorHex(appearance.refractionColor, '#ffffff'),
    attenuationDistance: appearance.attenuationDistance ?? 10,
    roughness: values.roughness,
    metalness: values.metalness,
    opacity: values.opacity,
    clearcoat: values.clearcoat,
    clearcoatRoughness: values.clearcoatRoughness,
    bumpScale: appearance.bumpScale ?? 1,
    normalScale: appearance.normalScale ?? 1,
    emissiveIntensity: appearance.emissiveIntensity ?? 0
  }
}

function resolveMaterialType (appearance = {}) {
  const explicit = String(appearance.materialType || '').toLowerCase()
  if (MATERIAL_TYPES.includes(explicit)) return explicit
  const name = String(appearance.materialName || '').toLowerCase()
  const emission = Number(appearance.emissiveIntensity) || 0
  const transmission = clamp01(appearance.transmission, 0)
  const opacity = clamp01(appearance.renderOpacity ?? appearance.opacity, 1)
  const metalness = clamp01(appearance.metalness, 0)
  const clearcoat = clamp01(appearance.clearcoat, 0)
  if (emission > 0.01 || /emiss|light/.test(name)) return 'emissive'
  if (transmission > 0.15 || opacity < 0.85 || /glass|crystal/.test(name)) return 'glass'
  if (metalness > 0.65 || /metal|steel|aluminum|chrome/.test(name)) return 'metal'
  if (clearcoat > 0.25 || /paint|coating|lacquer/.test(name)) return 'paint'
  if (appearance.hasTexture === true) return 'textured'
  if (/plastic|resin/.test(name)) return 'plastic'
  return 'general'
}

function appearanceNumber (appearance, name, fallback, minimum = 0, maximum = 1) {
  const number = Number(appearance?.[name])
  return THREE.MathUtils.clamp(Number.isFinite(number) ? number : fallback, minimum, maximum)
}

function importedMaterialSignature (appearance = {}) {
  const color = appearance.diffuse || appearance.color || [154, 167, 181]
  const emissive = appearance.emissive || [0, 0, 0]
  const normalizedNumber = (value, fallback) => Number(value ?? fallback)
  return JSON.stringify({
    name: String(appearance.materialName || 'Unnamed Material').trim() || 'Unnamed Material',
    materialType: resolveMaterialType(appearance),
    color: color.slice(0, 3).map(value => Number(value) || 0),
    emissive: emissive.slice(0, 3).map(value => Number(value) || 0),
    opacity: normalizedNumber(appearance.renderOpacity ?? appearance.opacity, 1),
    metalness: normalizedNumber(appearance.metalness, 0),
    roughness: normalizedNumber(appearance.roughness, 0.72),
    transmission: normalizedNumber(appearance.transmission, 0),
    clearcoat: normalizedNumber(appearance.clearcoat, 0),
    clearcoatRoughness: normalizedNumber(appearance.clearcoatRoughness, 0.28),
    reflectivity: normalizedNumber(appearance.reflectivity, 0.5),
    ior: normalizedNumber(appearance.ior, 1.5),
    specular: normalizedNumber(appearance.specular, 0.5),
    specularTint: normalizedNumber(appearance.specularTint, 0),
    anisotropy: normalizedNumber(appearance.anisotropy, 0),
    anisotropyRotation: normalizedNumber(appearance.anisotropyRotation, 0),
    sheen: normalizedNumber(appearance.sheen, 0),
    emissiveIntensity: normalizedNumber(appearance.emissiveIntensity, 0),
    reflection: normalizedNumber(appearance.reflection ?? appearance.reflectivity, 1),
    refractionRoughness: normalizedNumber(appearance.refractionRoughness, 0),
    frostDistance: normalizedNumber(appearance.frostDistance, 1000),
    thickness: normalizedNumber(appearance.thickness, 1),
    refractionColor: colorHex(appearance.refractionColor),
    attenuationDistance: normalizedNumber(appearance.attenuationDistance, 10),
    bumpScale: normalizedNumber(appearance.bumpScale, 1),
    normalScale: normalizedNumber(appearance.normalScale, 1),
    transparent: appearance.transparent === true,
    // Deferred images have not been compared yet; do not merge them on color.
    textureSource: appearance.hasTexture ? (appearance.materialId || appearance.materialName) : null,
    physicallyBased: appearance.physicallyBased === true,
    hasTexture: appearance.hasTexture === true
  })
}

function setPhysicalBase (material, values) {
  material.userData.pandauiPhysicalBase = {
    metalness: values.metalness,
    roughness: values.roughness,
    clearcoat: values.clearcoat,
    clearcoatRoughness: values.clearcoatRoughness,
    reflectivity: values.reflectivity
  }
}

function applyMaterialTypePreset (material, materialType) {
  const defaults = materialTypeDefaults(materialType)
  material.userData.pandauiMaterialType = materialType
  material.metalness = defaults.metalness
  material.roughness = defaults.roughness
  material.transmission = defaults.transmission
  material.reflectivity = defaults.reflectivity
  material.clearcoat = defaults.clearcoat
  material.clearcoatRoughness = defaults.clearcoatRoughness
  material.opacity = defaults.opacity
  material.transparent = defaults.transparent
  if (defaults.emissiveIntensity != null) material.emissiveIntensity = defaults.emissiveIntensity
  material.depthWrite = !material.transparent && material.transmission <= 0
  setPhysicalBase(material, defaults)
  setSurfaceSettings(material, surfacePatchFromAppearance(defaults, materialType, defaults))
  material.reflectivity = defaults.reflectivity
  setPhysicalBase(material, defaults)
}

function createRenderMaterial (appearance = {}) {
  const materialType = resolveMaterialType(appearance)
  const defaults = materialTypeDefaults(materialType)
  const sourceColor = appearance.diffuse || appearance.color || [154, 167, 181]
  const sourceEmissive = appearance.emissive || [0, 0, 0]
  const opacity = appearanceNumber(appearance, 'renderOpacity', appearanceNumber(appearance, 'opacity', defaults.opacity))
  const transmission = appearanceNumber(appearance, 'transmission', defaults.transmission)
  const transparent = appearance.transparent === true || opacity < 0.995 || transmission > 0.001 || defaults.transparent
  const values = {
    metalness: appearanceNumber(appearance, 'metalness', defaults.metalness),
    roughness: appearanceNumber(appearance, 'roughness', defaults.roughness, 0.04, 1),
    transmission,
    reflectivity: appearanceNumber(appearance, 'reflectivity', appearanceNumber(appearance, 'specular', defaults.reflectivity)),
    clearcoat: appearanceNumber(appearance, 'clearcoat', defaults.clearcoat),
    clearcoatRoughness: appearanceNumber(appearance, 'clearcoatRoughness', defaults.clearcoatRoughness),
    opacity,
    transparent
  }
  const material = new THREE.MeshPhysicalMaterial({
    color: surfaceColor(sourceColor),
    emissive: new THREE.Color(sourceEmissive[0] / 255, sourceEmissive[1] / 255, sourceEmissive[2] / 255),
    emissiveIntensity: Math.max(0, Number(appearance.emissiveIntensity ?? defaults.emissiveIntensity ?? 0)),
    metalness: values.metalness,

    roughness: values.roughness,
    transparent: values.transparent,
    opacity: values.opacity,
    transmission: values.transmission,
    reflectivity: values.reflectivity,
    clearcoat: values.clearcoat,
    clearcoatRoughness: values.clearcoatRoughness,
    depthTest: true,
    depthWrite: !values.transparent && values.transmission <= 0,
    side: THREE.DoubleSide
  })
  material.userData.pandauiMaterialType = materialType
  material.userData.pandauiPhysicallyBased = appearance.physicallyBased === true
  material.userData.pandauiIor = appearanceNumber(appearance, 'ior', 1.5, 1, 3)
  material.userData.pandauiSpecularTint = appearanceNumber(appearance, 'specularTint', 0)
  material.userData.pandauiAnisotropy = appearanceNumber(appearance, 'anisotropy', 0)
  material.userData.pandauiAnisotropyRotation = appearanceNumber(appearance, 'anisotropyRotation', 0)
  material.userData.pandauiSheen = appearanceNumber(appearance, 'sheen', 0)
  if (material.userData.pandauiSheen > 0) material.sheen = material.color.clone().lerp(new THREE.Color(0xffffff), 1 - material.userData.pandauiSheen)
  setPhysicalBase(material, values)
  setSurfaceSettings(material, surfacePatchFromAppearance(appearance, materialType, values))
  // The legacy material editor exposes reflectivity separately from IOR.
  // Keep that value as the native environment response while the surface
  // shader uses the stored IOR for refraction/Fresnel.
  material.reflectivity = values.reflectivity
  setPhysicalBase(material, values)
  return material
}

function materialSettings (entry) {
  const material = entry.material
  const texture = material.map || null
  const base = material.userData.pandauiPhysicalBase || {}
  const surface = material.userData.pandaSurface || {}
  return {
    id: entry.id, name: entry.name, source: entry.source, type: material.type || 'MeshPhysicalMaterial',
    materialType: material.userData.pandauiMaterialType || 'general',
    physicallyBased: material.userData.pandauiPhysicallyBased === true,
    color: '#' + material.color.getHexString(), emissive: '#' + material.emissive.getHexString(),
    emissiveIntensity: material.emissiveIntensity ?? 0, metalness: base.metalness ?? material.metalness ?? 0,
    roughness: base.roughness ?? material.roughness ?? 0.5, transmission: material.transmission ?? 0,
    reflectivity: base.reflectivity ?? material.reflectivity ?? 0.5, clearcoat: base.clearcoat ?? material.clearcoat ?? 0,
    clearcoatRoughness: base.clearcoatRoughness ?? material.clearcoatRoughness ?? 0.25, ior: material.userData.pandauiIor ?? 1.5,
    reflection: surface.reflection ?? base.reflectivity ?? material.reflectivity ?? 0.5,
    refractionRoughness: surface.refractionRoughness ?? 0,
    frostDistance: surface.frostDistance ?? 1000,
    thickness: surface.thickness ?? 1,
    refractionColor: surface.refractionColor ?? '#ffffff',
    attenuationDistance: surface.attenuationDistance ?? 10,
    specularTint: material.userData.pandauiSpecularTint ?? 0, anisotropy: material.userData.pandauiAnisotropy ?? 0,
    anisotropyRotation: material.userData.pandauiAnisotropyRotation ?? 0, sheen: material.userData.pandauiSheen ?? 0,
    opacity: material.opacity ?? 1, transparent: material.transparent === true, wireframe: material.wireframe === true,
    textureName: texture?.userData?.pandauiTextureName || '', uvScaleU: texture?.repeat?.x ?? 1, uvScaleV: texture?.repeat?.y ?? 1,
    uvOffsetU: texture?.offset?.x ?? 0, uvOffsetV: texture?.offset?.y ?? 0,
    uvRotation: texture == null ? 0 : THREE.MathUtils.radToDeg(texture.rotation),
    uvWrapMode: texture?.wrapS === THREE.ClampToEdgeWrapping ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping,
    supportsUv: texture != null
  }
}

function captureMaterialState (material) {
  const base = material.userData.pandauiPhysicalBase || {}
  return {
    name: material.name, color: material.color.getHex(), emissive: material.emissive.getHex(), emissiveIntensity: material.emissiveIntensity,
    materialType: material.userData.pandauiMaterialType || 'general', physicallyBased: material.userData.pandauiPhysicallyBased === true,
    metalness: base.metalness ?? material.metalness, roughness: base.roughness ?? material.roughness,
    clearcoat: base.clearcoat ?? material.clearcoat, clearcoatRoughness: base.clearcoatRoughness ?? material.clearcoatRoughness,
    opacity: material.opacity, transparent: material.transparent, wireframe: material.wireframe, transmission: material.transmission,
    reflectivity: base.reflectivity ?? material.reflectivity, ior: material.userData.pandauiIor, specularTint: material.userData.pandauiSpecularTint,
    anisotropy: material.userData.pandauiAnisotropy, anisotropyRotation: material.userData.pandauiAnisotropyRotation, sheen: material.userData.pandauiSheen, map: material.map || null,
    surface: material.userData.pandaSurface ? { ...material.userData.pandaSurface } : null
  }
}

export { surfaceColor, importedMaterialSignature, createRenderMaterial }

export default class DocumentRenderMaterials {
  renderMaterialLibrary = new Map()
  renderMaterialAliases = new Map()

  registerMaterialInstance (id, material, source) {
    const existing = this.renderMaterialLibrary.get(id)
    if (existing) return existing
    const name = material.name || 'Unnamed Material'
    material.userData.pandauiMaterialId = id
    const entry = { id, name, source, material, original: captureMaterialState(material) }
    this.renderMaterialLibrary.set(id, entry)
    return entry
  }

  forEachMaterialObject (visit) { this.three.middleground.traverse(visit) }

  hasAssignedMaterial (id) {
    let assigned = false
    this.forEachMaterialObject(object => { if (object.userData.renderMaterialId === id) assigned = true })
    return assigned
  }

  getRenderMaterial (id) {
    const requestedId = String(id || '')
    const canonicalId = this.renderMaterialAliases.get(requestedId) || requestedId
    return this.renderMaterialLibrary.get(canonicalId) || null
  }

  getRenderMaterials () {
    return Array.from(this.renderMaterialLibrary.values()).map(materialSettings)
  }

  createRenderMaterial (name = 'New Material', id = globalThis.crypto?.randomUUID?.() || 'custom-' + Date.now() + '-' + Math.random().toString(16).slice(2)) {
    if (this.renderMaterialLibrary.has(id)) return materialSettings(this.renderMaterialLibrary.get(id))
    const material = createRenderMaterial({ diffuse: [200, 200, 200], roughness: 0.55 })
    const materialName = String(name || 'New Material').trim() || 'New Material'
    material.name = materialName
    material.userData.pandauiMaterialId = id
    const entry = { id, name: materialName, source: 'Custom', material, original: captureMaterialState(material) }
    this.renderMaterialLibrary.set(id, entry)
    this.renderMaterialAliases.set(id, id)
    applyRenderMaterialSettings(material, this.renderSettings, this.renderEnvironment, this.renderModeEnabled)
    return materialSettings(entry)
  }

  updateRenderMaterial (id, settings = {}) {
    const entry = this.getRenderMaterial(id)
    if (entry == null) return null
    const material = entry.material
    if (settings.name != null) {

      entry.name = String(settings.name).trim() || entry.name
      material.name = entry.name
    }
    const requestedType = String(settings.materialType || material.userData.pandauiMaterialType || 'general').toLowerCase()
    const typeChanged = MATERIAL_TYPES.includes(requestedType) && requestedType !== material.userData.pandauiMaterialType
    if (typeChanged) {
      applyMaterialTypePreset(material, requestedType)
    }
    if (settings.color != null) material.color.set(settings.color)
    if (settings.emissive != null) material.emissive.set(settings.emissive)
    if (settings.emissiveIntensity != null) material.emissiveIntensity = Math.max(0, Number(settings.emissiveIntensity))
    const base = material.userData.pandauiPhysicalBase || materialTypeDefaults(requestedType)
    if (settings.metalness != null) base.metalness = clamp01(settings.metalness)
    if (settings.roughness != null) base.roughness = THREE.MathUtils.clamp(Number(settings.roughness), 0.04, 1)
    if (settings.clearcoat != null) base.clearcoat = clamp01(settings.clearcoat)
    if (settings.clearcoatRoughness != null) base.clearcoatRoughness = clamp01(settings.clearcoatRoughness)
    if (settings.reflectivity != null) base.reflectivity = clamp01(settings.reflectivity, 0.5)
    material.userData.pandauiPhysicalBase = base
    if (settings.transmission != null) material.transmission = clamp01(settings.transmission)
    if (settings.opacity != null) material.opacity = clamp01(settings.opacity, 1)
    if (settings.transparent != null) material.transparent = settings.transparent === true
    if (settings.wireframe != null) material.wireframe = settings.wireframe === true
    if (settings.ior != null) material.userData.pandauiIor = THREE.MathUtils.clamp(Number(settings.ior), 1, 3)
    if (settings.specularTint != null) material.userData.pandauiSpecularTint = clamp01(settings.specularTint)
    if (settings.anisotropy != null) material.userData.pandauiAnisotropy = clamp01(settings.anisotropy)
    if (settings.anisotropyRotation != null) material.userData.pandauiAnisotropyRotation = clamp01(settings.anisotropyRotation)
    if (settings.sheen != null) {
      material.userData.pandauiSheen = clamp01(settings.sheen)
      material.sheen = material.userData.pandauiSheen > 0 ? material.color.clone().lerp(new THREE.Color(0xffffff), 1 - material.userData.pandauiSheen) : null
    }
    setSurfaceSettings(material, surfacePatchFromAppearance(settings, requestedType, {
      metalness: material.userData.pandauiPhysicalBase.metalness,
      roughness: material.userData.pandauiPhysicalBase.roughness,
      transmission: material.transmission,
      reflectivity: material.userData.pandauiPhysicalBase.reflectivity,
      clearcoat: material.userData.pandauiPhysicalBase.clearcoat,
      clearcoatRoughness: material.userData.pandauiPhysicalBase.clearcoatRoughness,
      opacity: material.opacity,
      emissiveIntensity: material.emissiveIntensity
    }))
    // setSurfaceSettings may derive Three's legacy reflectivity from IOR;
    // restore the editor's explicit reflectivity value after that conversion.
    material.reflectivity = material.userData.pandauiPhysicalBase.reflectivity
    material.userData.pandauiIor = material.userData.pandaSurface.ior
    material.depthWrite = material.transparent !== true && material.transmission <= 0
    const texture = material.map
    if (texture != null) {
      if (settings.uvScaleU != null) texture.repeat.x = Number(settings.uvScaleU)
      if (settings.uvScaleV != null) texture.repeat.y = Number(settings.uvScaleV)
      if (settings.uvOffsetU != null) texture.offset.x = Number(settings.uvOffsetU)
      if (settings.uvOffsetV != null) texture.offset.y = Number(settings.uvOffsetV)
      if (settings.uvRotation != null) texture.rotation = THREE.MathUtils.degToRad(Number(settings.uvRotation))
      if (settings.uvWrapMode != null) texture.wrapS = texture.wrapT = Number(settings.uvWrapMode)
      texture.needsUpdate = true
    }
    applyRenderMaterialSettings(material, this.renderSettings, this.renderEnvironment, this.renderModeEnabled)
    return materialSettings(entry)
  }

  removeRenderMaterial (id) {
    const entry = this.renderMaterialLibrary.get(id)
    if (!entry) return false
    if (entry.source !== 'Custom' || this.hasAssignedMaterial(id)) throw new Error('Cannot remove a material that is still assigned to an object.')
    entry.material.dispose()
    this.renderMaterialLibrary.delete(id)
    for (const [alias, target] of this.renderMaterialAliases) if (target === id) this.renderMaterialAliases.delete(alias)
    return true
  }

  resetRenderMaterial (id) {
    const entry = this.getRenderMaterial(id)
    if (entry == null) return null
    const state = entry.original
    entry.name = state.name || entry.name
    const material = entry.material
    material.name = entry.name
    material.color.setHex(state.color)
    material.emissive.setHex(state.emissive)
    material.emissiveIntensity = state.emissiveIntensity
    material.opacity = state.opacity
    material.transparent = state.transparent
    material.wireframe = state.wireframe
    material.transmission = state.transmission
    material.userData.pandauiMaterialType = state.materialType
    material.userData.pandauiPhysicallyBased = state.physicallyBased
    material.userData.pandauiIor = state.ior
    material.userData.pandauiSpecularTint = state.specularTint
    material.userData.pandauiAnisotropy = state.anisotropy
    material.userData.pandauiAnisotropyRotation = state.anisotropyRotation
    material.userData.pandauiSheen = state.sheen
    material.sheen = state.sheen > 0 ? material.color.clone().lerp(new THREE.Color(0xffffff), 1 - state.sheen) : null
    if (material.map != null && material.map !== state.map) material.map.dispose()
    material.map = state.map
    material.userData.pandauiPhysicalBase = { metalness: state.metalness, roughness: state.roughness, clearcoat: state.clearcoat, clearcoatRoughness: state.clearcoatRoughness, reflectivity: state.reflectivity }
    if (state.surface) setSurfaceSettings(material, state.surface)
    material.reflectivity = state.reflectivity
    material.userData.pandauiPhysicalBase.reflectivity = state.reflectivity
    material.depthWrite = material.transparent !== true && material.transmission <= 0
    applyRenderMaterialSettings(material, this.renderSettings, this.renderEnvironment, this.renderModeEnabled)
    return materialSettings(entry)
  }

  ensureTextureCoordinates (object) {
    const geometry = object?.geometry
    const position = geometry?.getAttribute('position')
    if (position == null || geometry.getAttribute('uv') != null) return
    geometry.computeBoundingBox()
    const size = new THREE.Vector3()
    geometry.boundingBox.getSize(size)
    const axes = [0, 1, 2].sort((left, right) => size.getComponent(right) - size.getComponent(left))
    const uAxis = axes[0]
    const vAxis = axes[1]
    const min = geometry.boundingBox.min
    const uSize = Math.max(size.getComponent(uAxis), 0.000001)
    const vSize = Math.max(size.getComponent(vAxis), 0.000001)
    const coordinateAt = (index, axis) => {
      if (axis === 0) return position.getX(index)
      if (axis === 1) return position.getY(index)
      return position.getZ(index)
    }
    const uv = new Float32Array(position.count * 2)
    for (let index = 0; index < position.count; index++) {
      uv[index * 2] = (coordinateAt(index, uAxis) - min.getComponent(uAxis)) / uSize
      uv[index * 2 + 1] = (coordinateAt(index, vAxis) - min.getComponent(vAxis)) / vSize
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  }

  async setRenderMaterialTexture (id, file) {
    const entry = this.getRenderMaterial(id)
    if (entry == null || file == null) return null
    const url = URL.createObjectURL(file)
    try {
      const texture = await new Promise((resolve, reject) => {
        new THREE.TextureLoader().load(url, resolve, undefined, reject)
      })
      if (texture.userData == null) texture.userData = {}
      texture.encoding = THREE.sRGBEncoding
      texture.flipY = false
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.needsUpdate = true
      texture.userData.pandauiTextureName = file.name || 'Texture'
      this.forEachMaterialObject(object => {
        if (object.isMesh && object.userData.renderMaterialId === entry.id) this.ensureTextureCoordinates(object)
      })
      const previous = entry.material.map
      entry.material.map = texture
      entry.material.needsUpdate = true
      if (previous != null && previous !== entry.original.map) previous.dispose()
      return materialSettings(entry)
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  clearRenderMaterialTexture (id) {
    const entry = this.getRenderMaterial(id)
    if (entry == null) return null
    const texture = entry.material.map
    entry.material.map = null
    entry.material.needsUpdate = true
    if (texture != null && texture !== entry.original.map) texture.dispose()
    return materialSettings(entry)
  }

}
