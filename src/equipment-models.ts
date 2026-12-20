import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  EQUIPMENT_VISUAL_SLOTS,
  effectiveEquipmentModels,
  normalizeEquipmentModelKey,
  normalizeEquipmentVisualSlot,
  normalizeEquipmentVisualVariant,
  normalizePublicLoadout,
  modelKeysForEquipmentSlot,
  itemVisualForCatalogId,
} from '../server/equipment-visuals.mjs'
import type {
  EquipmentVisualDescriptor,
  EquipmentVisualSlot,
  EquipmentVisualVariant,
  PublicLoadout,
} from '../server/equipment-visuals.mjs'
import {
  getBlenderReplacement,
  loadModelAssetBuffer,
  loadSharedModelBuffer,
  recordModelAssetCacheHit,
  recordModelAssetParse,
  registerCspSafeEmbeddedTextureLoader,
} from './model-assets'
import { createEquipmentRig, kayKitBowSide, type EquipmentRig, type EquipmentSide } from './equipment-rig'
import { ARMOR_SHELLS, buildCapeGeometry, capeMaterial } from './equipment-shell'

const DEFAULT_MANIFEST_URL = '/assets/models/equipment/manifest.json'
const EQUIPMENT_MODEL_ROOT = '/assets/models/equipment/'
const DEFAULT_MAX_MANIFEST_BYTES = 256 * 1024
const DEFAULT_MAX_GLB_BYTES = 16 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 8_000

export type EquipmentModelManifestEntry = {
  key: string
  slot: EquipmentVisualSlot
  variant: EquipmentVisualVariant
  url: string
  /** Имена частей, если модель содержит несколько rig-mounted групп. */
  parts: string[]
  /** Части тела, закрываемые бронёй; применяется только для body. */
  coverage: string[]
  kind?: string
  handedness?: string
}

export type EquipmentModelManifest = {
  version: 1
  models: EquipmentModelManifestEntry[]
}

export type EquipmentControllerStatus = 'idle' | 'loading' | 'ready' | 'error' | 'disposed'

export type EquipmentControllerOptions = {
  height: number
  profile: string
  equipmentBase?: string | null
  manifestUrl?: string
  fetcher?: typeof fetch
  signal?: AbortSignal
  timeoutMs?: number
  maxManifestBytes?: number
  maxGlbBytes?: number
  loader?: GLTFLoader
  onChange?: () => void
}

export type EquipmentController = {
  readonly ready: Promise<void>
  readonly loadout: PublicLoadout
  readonly status: EquipmentControllerStatus
  readonly error: Error | null
  /**
   * Слоты, модели которых не загрузились или не смонтировались при последнем
   * применении loadout. Остальные слоты смонтированы; по этому списку владелец
   * модели может оставить встроенный аксессуар вместо пропавшей экипировки.
   */
  readonly failedSlots: readonly EquipmentVisualSlot[]
  readonly rig: EquipmentRig
  setLoadout: (loadout: unknown) => Promise<void>
  dispose: () => void
}

type RawRecord = Record<string, unknown>
type Tailored = { meshes: THREE.Mesh[]; skeleton: THREE.Skeleton }
type LoadedModel = { entry: EquipmentModelManifestEntry; root: THREE.Group; tailored?: Tailored }
type MountPlan = { loaded: LoadedModel; parts: Array<{ object: THREE.Object3D; key: string }> }
type SlotFailure = { slot: EquipmentVisualSlot; error: unknown }

function slotFailureError(failures: readonly SlotFailure[]): Error {
  const reasons = failures.map(({ slot, error }) => `${slot}: ${error instanceof Error ? error.message : String(error)}`)
  const result = new Error(`Не загрузилась экипировка (${reasons.join('; ')})`)
  if (failures.length === 1 && failures[0].error instanceof Error) result.cause = failures[0].error
  return result
}

const manifestCache = new Map<string, Promise<EquipmentModelManifest>>()
const fetcherIds = new WeakMap<object, number>()
let nextFetcherId = 1

function objectLike(value: unknown): value is RawRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizedList(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.map(text).filter(Boolean))] : []
}

function safeEquipmentManifestUrl(value: unknown): string | null {
  const raw = text(value)
  if (!raw || raw.includes('\\') || raw.includes('%') || raw.includes('?') || raw.includes('#')
    || raw.startsWith('//') || /^[a-z][a-z\d+.-]*:/iu.test(raw)) return null
  const path = raw.startsWith('/') ? raw : `${EQUIPMENT_MODEL_ROOT}${raw}`
  if (!path.startsWith(EQUIPMENT_MODEL_ROOT) || path.split('/').includes('..') || !path.toLocaleLowerCase('en-US').endsWith('.json')) return null
  return path
}

function safeEquipmentModelUrl(value: unknown): string | null {
  const raw = text(value)
  if (!raw || raw.includes('\\') || raw.includes('%') || raw.includes('?') || raw.includes('#')
    || raw.startsWith('//') || /^[a-z][a-z\d+.-]*:/iu.test(raw)) return null
  const path = raw.startsWith('/') ? raw : `${EQUIPMENT_MODEL_ROOT}${raw}`
  if (!path.startsWith(EQUIPMENT_MODEL_ROOT) || path.split('/').includes('..') || !path.toLocaleLowerCase('en-US').endsWith('.glb')) return null
  return path
}

function fetcherKey(fetcher: typeof fetch): string {
  const owner = fetcher as unknown as object
  let id = fetcherIds.get(owner)
  if (!id) { id = nextFetcherId; nextFetcherId += 1; fetcherIds.set(owner, id) }
  return `${id}:`
}

function finitePositive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function finiteLimit(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : fallback
}

function variantUrl(raw: RawRecord, variant: string, baseUrl: unknown): unknown {
  const variants = raw.variants
  if (objectLike(variants)) {
    const candidate = variants[variant]
    if (typeof candidate === 'string') return candidate
    if (objectLike(candidate)) return candidate.url ?? candidate.path ?? baseUrl
  }
  const urls = raw.urls
  if (objectLike(urls)) return urls[variant] ?? baseUrl
  return baseUrl
}

function declaredVariants(raw: RawRecord): string[] {
  if (objectLike(raw.variants)) return Object.keys(raw.variants)
  if (Array.isArray(raw.variants)) return normalizedList(raw.variants)
  return [text(raw.variant) || 'default']
}

function partNames(raw: RawRecord): string[] {
  return normalizedList(raw.parts ?? raw.part_keys ?? raw.partKeys)
}

function catalogIds(raw: RawRecord): string[] {
  return normalizedList(raw.catalogIds ?? raw.catalog_ids ?? raw.catalogId ?? raw.catalog_id)
}

function coverageNames(raw: RawRecord): string[] {
  const declared = normalizedList(raw.coverage ?? raw.occludes ?? raw.occlusion)
  return declared.flatMap((part) => part.toLocaleLowerCase('en-US') === 'body' ? ['chest', 'waist'] : [part])
}

/** Проверяет локальный манифест и оставляет только закрытые server model keys. */
export function validateEquipmentModelManifest(value: unknown): EquipmentModelManifest {
  if (!objectLike(value) || value.version !== 1 || !Array.isArray(value.models)) {
    throw new Error('Каталог экипировки должен иметь version=1 и массив models')
  }
  const seen = new Set<string>()
  const models: EquipmentModelManifestEntry[] = []
  for (const [index, rawValue] of effectiveEquipmentModels({ models: value.models, release: value.release }).entries()) {
    if (!objectLike(rawValue)) throw new Error(`Модель экипировки ${index + 1} имеет неверную форму`)
    const key = normalizeEquipmentModelKey(rawValue.key ?? rawValue.model_key)
    const explicitSlot = rawValue.slot === undefined ? null : normalizeEquipmentVisualSlot(rawValue.slot)
    if (rawValue.slot !== undefined && !explicitSlot) throw new Error(`Модель экипировки ${index + 1} содержит неизвестный slot`)
    if (!key) continue
    const catalogVisuals = catalogIds(rawValue)
      .map((catalogId) => itemVisualForCatalogId(catalogId))
      .filter((visual): visual is { slot: EquipmentVisualSlot; model_key: string; variant?: EquipmentVisualVariant } => Boolean(visual && visual.model_key === key))
    const derivedSlots = [...new Set(catalogVisuals.map((visual) => visual.slot))]
    const allowlistedSlots = EQUIPMENT_VISUAL_SLOTS.filter((slot): slot is EquipmentVisualSlot => modelKeysForEquipmentSlot(slot).includes(key))
    if (explicitSlot && !allowlistedSlots.includes(explicitSlot)) {
      if (!allowlistedSlots.length) continue
      throw new Error(`Модель ${key} не разрешена в слоте ${explicitSlot}`)
    }
    const slots: EquipmentVisualSlot[] = explicitSlot
      ? [explicitSlot]
      : derivedSlots.length
        ? derivedSlots
        : allowlistedSlots
    // Внутренние recipe-only записи (например, net) не входят в server
    // allowlist и не должны превращать весь публичный manifest в ошибку.
    if (!slots.length) continue
    const variants = [...new Set([
      ...declaredVariants(rawValue),
      ...catalogVisuals.map((visual) => visual.variant ?? 'default'),
    ])]
    if (!variants.length) throw new Error(`Модель экипировки ${key} не содержит variant`)
    const parts = partNames(rawValue)
    for (const slot of slots) {
      if ((slot === 'body' || slot === 'cloak') && parts.some((part) => !canonicalPartKey(part))) {
        throw new Error(`Модель ${key} содержит неизвестную rig-часть`)
      }
      for (const variantValue of variants) {
        const variant = normalizeEquipmentVisualVariant(variantValue)
        if (!variant) throw new Error(`Модель ${key} содержит неизвестный variant`)
        const url = safeEquipmentModelUrl(variantUrl(rawValue, variant, rawValue.url ?? rawValue.path))
        if (!url) throw new Error(`Модель ${key} должна ссылаться на локальный self-contained .glb`)
        const id = `${slot}:${key}:${variant}`
        if (seen.has(id)) throw new Error(`Повторная модель экипировки: ${id}`)
        seen.add(id)
        models.push({
          key, slot, variant, url,
          parts, coverage: coverageNames(rawValue),
          ...(text(rawValue.kind) ? { kind: text(rawValue.kind) } : {}),
          ...(text(rawValue.handedness) ? { handedness: text(rawValue.handedness) } : {}),
        })
      }
    }
  }
  return { version: 1, models }
}

async function loadEquipmentManifest(options: Pick<EquipmentControllerOptions, 'manifestUrl' | 'fetcher' | 'signal' | 'timeoutMs' | 'maxManifestBytes'> = {}): Promise<EquipmentModelManifest> {
  const url = safeEquipmentManifestUrl(options.manifestUrl ?? DEFAULT_MANIFEST_URL)
  if (!url) throw new Error('manifestUrl должен указывать на локальный /assets/models/equipment/*.json')
  const fetcher = options.fetcher ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetcher) throw new Error('В браузере недоступен fetch')
  const maxBytes = finiteLimit(options.maxManifestBytes, DEFAULT_MAX_MANIFEST_BYTES)
  const timeoutMs = Math.max(250, Math.min(30_000, finitePositive(options.timeoutMs, 5_000)))
  const cacheable = !options.fetcher && !options.signal
  const key = `${fetcherKey(fetcher)}${url}`
  let promise = cacheable ? manifestCache.get(key) : undefined
  if (promise) recordModelAssetCacheHit()
  if (!promise) {
    promise = loadModelAssetBuffer(fetcher, url, { signal: options.signal, timeoutMs, maxBytes })
      .then((buffer) => validateEquipmentModelManifest(JSON.parse(new TextDecoder().decode(buffer))))
    if (cacheable) manifestCache.set(key, promise)
  }
  try { return await promise } catch (error) {
    if (cacheable && manifestCache.get(key) === promise) manifestCache.delete(key)
    throw error
  }
}

function parseGltf(loader: GLTFLoader, buffer: ArrayBuffer): Promise<GLTF> {
  if (typeof loader.parseAsync === 'function') return loader.parseAsync(buffer, EQUIPMENT_MODEL_ROOT)
  return new Promise((resolve, reject) => loader.parse(buffer, EQUIPMENT_MODEL_ROOT, resolve, reject))
}

function disposeObject(root: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  const skeletons = new Set<THREE.Skeleton>()
  const images = new Set<{ close: () => void }>()
  root.traverse((object) => {
    const candidate = object as THREE.Mesh
    if (!candidate.isMesh) return
    if (candidate.geometry) geometries.add(candidate.geometry)
    if (candidate instanceof THREE.SkinnedMesh && candidate.skeleton) skeletons.add(candidate.skeleton)
    for (const material of Array.isArray(candidate.material) ? candidate.material : [candidate.material]) {
      if (!material) continue
      materials.add(material)
      for (const value of Object.values(material)) {
        if (!(value instanceof THREE.Texture)) continue
        textures.add(value)
        const image = value.image
        if (image && typeof image === 'object' && typeof (image as { close?: unknown }).close === 'function') images.add(image as { close: () => void })
      }
    }
  })
  skeletons.forEach((skeleton) => skeleton.dispose())
  images.forEach((image) => image.close())
  textures.forEach((texture) => texture.dispose())
  materials.forEach((material) => material.dispose())
  geometries.forEach((geometry) => geometry.dispose())
  root.clear()
}

function validBounds(root: THREE.Group): boolean {
  root.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(root)
  return !bounds.isEmpty() && [...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)
}

function markShadows(root: THREE.Group): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true }
  })
}

function applyVisualVariant(root: THREE.Group, entry: EquipmentModelManifestEntry): void {
  const ringFire = entry.slot === 'ring-fire-resistance'
  const ringProtection = entry.slot === 'ring-protection'
  if (entry.variant === 'default' && !ringFire && !ringProtection) {
    root.userData.visualVariantApplied = 'default'
    return
  }
  const cloned = new Map<THREE.Material, THREE.Material>()
  const originals = new Set<THREE.Material>()
  const recolor = (material: THREE.Material): THREE.Material => {
    const existing = cloned.get(material)
    if (existing) return existing
    originals.add(material)
    const next = material.clone()
    if (next instanceof THREE.MeshStandardMaterial) {
      if (ringFire) {
        next.color.set('#a84a2e')
        next.emissive.set('#6e2417')
        next.emissiveIntensity = .32
      } else if (ringProtection) {
        next.color.set('#5f9ec4')
        next.emissive.set('#254c73')
        next.emissiveIntensity = .22
      } else if (entry.variant === 'flaming') {
        next.color.lerp(new THREE.Color('#e06b31'), .2)
        next.emissive.set('#ff4b1f')
        next.emissiveIntensity = .7
      } else if (entry.variant === 'adamantine') {
        next.color.lerp(new THREE.Color('#202a33'), .28)
        next.metalness = Math.max(next.metalness, .72)
        next.roughness = Math.min(next.roughness, .5)
      } else if (entry.variant === 'enchanted') {
        next.emissive.set('#315d9b')
        next.emissiveIntensity = .16
      }
    }
    cloned.set(material, next)
    return next
  }
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.material) return
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((material) => recolor(material))
      : recolor(mesh.material)
  })
  originals.forEach((material) => material.dispose())
  root.userData.visualVariantApplied = ringFire ? 'fire-resistance' : ringProtection ? 'protection' : entry.variant
}

async function loadEquipmentModel(entry: EquipmentModelManifestEntry, options: EquipmentControllerOptions, signal: AbortSignal, loader: GLTFLoader): Promise<THREE.Group> {
  const timeoutMs = Math.max(250, Math.min(30_000, finitePositive(options.timeoutMs, DEFAULT_TIMEOUT_MS)))
  const maxBytes = finiteLimit(options.maxGlbBytes, DEFAULT_MAX_GLB_BYTES)
  const buffer = await loadSharedModelBuffer(entry.url, {
    signal, timeoutMs, maxBytes, fetcher: options.fetcher,
  })
  if (signal.aborted) throw signal.reason ?? new Error('Загрузка экипировки отменена')
  recordModelAssetParse()
  const gltf = await parseGltf(loader, buffer)
  const root = new THREE.Group()
  root.name = `equipment-${entry.slot}-${entry.key}-${entry.variant}`
  root.userData = { equipmentKey: entry.key, equipmentSlot: entry.slot, equipmentVariant: entry.variant }
  root.add(gltf.scene)
  applyVisualVariant(root, entry)
  markShadows(root)
  if (signal.aborted || !validBounds(root)) {
    disposeObject(root)
    throw signal.reason ?? new Error(`Модель экипировки ${entry.key} имеет неверные границы`)
  }
  return root
}

// Выкройки сняты с двух ригов Quaternius. Для остальных фигур сохраняется
// штатная подгонка по оболочке или по отдельным частям предмета.
async function loadForRig(rig: EquipmentRig, entry: EquipmentModelManifestEntry, options: EquipmentControllerOptions,
  signal: AbortSignal, loader: GLTFLoader): Promise<LoadedModel> {
  const fit = options.equipmentBase?.match(/\/quaternius\/(?:heroes|equipment-bases)-[a-f0-9]+\/(?:hero|human|mage|ranger)-(female|male)\.glb$/u)?.[1]
  const url = fit && rig.family === 'quaternius' && (entry.slot === 'body' || entry.slot === 'cloak')
    ? getBlenderReplacement(`wardrobe:${entry.key}-${fit}`) : undefined
  if (url) {
    let layer: THREE.Group | undefined
    try {
      layer = await loadEquipmentModel({ ...entry, url }, options, signal, loader)
      const body = rig.root.getObjectByName('Body') ?? rig.root.getObjectByName(fit === 'male' ? 'Male_Ranger_Body' : 'Female_Ranger_Body')
      if (!(body instanceof THREE.SkinnedMesh)) throw Error('Нет основы выкройки')
      const skeleton = body.skeleton
      const anchors = new Set<string>()
      const meshes = layer.children[0].children.map(part => {
        const { item, anchor, fit: size } = part.userData
        if (!(part instanceof THREE.Mesh) || part instanceof THREE.SkinnedMesh || part.children.length
          || item !== entry.key || size !== fit || anchors.has(anchor) || !/^#[a-f0-9]{6}$/u.test(part.userData.lining)
          || !skeleton.bones.some(bone => bone.name === anchor)) throw Error('Не совпала выкройка ' + entry.key)
        anchors.add(anchor)
        return part
      })
      if (!anchors.has('spine_03') || (entry.slot === 'body' && !anchors.has('spine_01'))) throw Error('Нет нагрудника или пояса')
      return { root: layer, entry, tailored: { meshes, skeleton } }
    } catch {
      if (layer) disposeObject(layer)
      signal.throwIfAborted()
    }
  }
  return { entry, root: await loadEquipmentModel(entry, options, signal, loader) }
}

const PART_KEYS = Object.freeze([
  'chest', 'waist', 'upper-arm-left', 'upper-arm-right', 'forearm-left', 'forearm-right',
  'thigh-left', 'thigh-right', 'shin-left', 'shin-right', 'foot-left', 'foot-right',
  'hand-left', 'hand-right', 'head', 'back', 'collar', 'brooch', 'rings', 'rings-left', 'rings-right',
])

function canonicalPartKey(value: unknown): string | null {
  const raw = text(value).replace(/^part:?/iu, '').replace(/^part(?=[a-z])/iu, '')
  const compact = raw.replace(/[^a-z\d]/giu, '').toLocaleLowerCase('en-US')
  return PART_KEYS.find((key) => key.replace(/[^a-z\d]/giu, '').toLocaleLowerCase('en-US') === compact) ?? null
}

function directParts(root: THREE.Group, names: string[]): Array<{ object: THREE.Object3D; key: string }> {
  const wanted = new Set(names.map(canonicalPartKey).filter((value): value is string => Boolean(value)))
  const result: Array<{ object: THREE.Object3D; key: string }> = []
  root.traverse((object) => {
    if (object === root) return
    const key = canonicalPartKey(object.userData?.armorPart ?? object.userData?.accessoryPart ?? object.name)
    if (key && (!wanted.size || wanted.has(key))) result.push({ object, key })
  })
  return result
}

function slotParts(loaded: LoadedModel): Array<{ object: THREE.Object3D; key: string }> {
  const { entry, root } = loaded
  if (entry.slot === 'body') {
    const parts = directParts(root, entry.parts)
    return parts.length ? parts : entry.parts.length ? [] : [{ object: root, key: 'chest' }]
  }
  if (entry.slot === 'cloak') {
    const parts = directParts(root, entry.parts.length ? entry.parts : ['back', 'collar'])
    return parts.length ? parts : entry.parts.length ? [] : [{ object: root, key: 'back' }]
  }
  if (entry.slot === 'brooch') return [{ object: root, key: 'brooch' }]
  if (entry.slot === 'focus') return [{ object: root, key: 'brooch' }]
  if (entry.slot === 'ring-protection' || entry.slot === 'ring-platinum') return [{ object: root, key: 'rings-right' }]
  if (entry.slot === 'ring-fire-resistance') return [{ object: root, key: 'rings-left' }]
  return []
}

function sideForSlot(slot: EquipmentVisualSlot): EquipmentSide | null {
  if (slot === 'main_hand') return 'right'
  if (slot === 'off_hand') return 'left'
  return null
}

function normalizedLoadout(value: unknown): PublicLoadout {
  return normalizePublicLoadout(value)
}

function descriptorFor(value: unknown): EquipmentVisualDescriptor | null {
  return objectLike(value) && typeof value.model_key === 'string' ? value as EquipmentVisualDescriptor : null
}

function entryIndex(manifest: EquipmentModelManifest): Map<string, EquipmentModelManifestEntry> {
  return new Map(manifest.models.map((entry) => [`${entry.slot}:${entry.key}:${entry.variant}`, entry]))
}

function findEntry(index: Map<string, EquipmentModelManifestEntry>, slot: EquipmentVisualSlot, descriptor: EquipmentVisualDescriptor): EquipmentModelManifestEntry | null {
  const key = normalizeEquipmentModelKey(descriptor.model_key)
  if (!key) return null
  const variant = normalizeEquipmentVisualVariant(descriptor.variant) ?? 'default'
  const exact = index.get(`${slot}:${key}:${variant}`)
  if (exact) return exact
  const fallback = index.get(`${slot}:${key}:default`)
  return fallback ? { ...fallback, variant } : null
}

function rolesForPlan(plan: MountPlan): string[] {
  if (plan.loaded.entry.slot === 'body' || plan.loaded.entry.slot === 'cloak') return plan.parts.map((part) => part.key)
  if (plan.loaded.entry.slot === 'brooch') return ['brooch']
  if (plan.loaded.entry.slot === 'focus') return ['brooch']
  if (plan.loaded.entry.slot === 'ring-protection' || plan.loaded.entry.slot === 'ring-platinum') return ['rings-right']
  if (plan.loaded.entry.slot === 'ring-fire-resistance') return ['rings-left']
  return []
}

function planForLoaded(rig: EquipmentRig, loaded: LoadedModel): MountPlan {
  if (loaded.tailored) return { loaded, parts: [] }
  const side = sideForSlot(loaded.entry.slot)
  if (side) {
    if (!rig.grips[side] && !rig.diagnostics.aliases[`grip-${side}`]) throw new Error(`Для ${loaded.entry.slot} нет совместимой руки`)
    return { loaded, parts: [] }
  }
  const parts = slotParts(loaded)
  const expectedParts = new Set(loaded.entry.parts.map(canonicalPartKey).filter((value): value is string => Boolean(value)))
  if (expectedParts.size && new Set(parts.map((part) => part.key)).size !== expectedParts.size) {
    throw new Error(`У ${loaded.entry.key} отсутствуют rig-части: ${[...expectedParts].filter((key) => !parts.some((part) => part.key === key)).join(', ')}`)
  }
  for (const role of rolesForPlan({ loaded, parts })) {
    if (!rig.diagnostics.aliases[role]) throw new Error(`Для экипировки нет rig-якоря ${role}`)
  }
  return { loaded, parts }
}

function mountPlan(rig: EquipmentRig, plan: MountPlan, offHandBusy = true): void {
  const { entry, root } = plan.loaded
  const slotSide = sideForSlot(entry.slot)
  const side = slotSide ? kayKitBowSide(rig.family, entry.kind ?? entry.key, slotSide, offHandBusy) : null
  if (side) {
    if (!rig.mountHeld(root, side, { kind: entry.kind ?? entry.key, handedness: entry.handedness, key: entry.key })) throw new Error(`Не удалось закрепить ${entry.key} в руке`)
    return
  }
  // Доспех — оболочкой по телу: коробки, растянутые по частям, давали клетку
  // вместо кольчуги и кубики вместо лат.
  const shell = entry.slot === 'body' ? ARMOR_SHELLS[entry.key] : undefined
  if (plan.loaded.tailored) {
    const { meshes, skeleton } = plan.loaded.tailored
    if (shell) rig.mountShell(shell, entry.variant, meshes[0].userData.lining)
    rig.mountTailored(meshes, skeleton)
    return
  }
  if (shell && rig.mountShell(shell, entry.variant) > 0) return
  if (entry.slot === 'cloak' && mountCape(rig, plan)) return
  // Кольцо — на палец в настоящем размере, брошь — у ключицы; подгонка по
  // габариту кисти и груди делала из них браслет и блюдце.
  if (entry.slot === 'ring-platinum' && rig.mountRingOnFinger(root, 'right', 'middle')) return
  if ((entry.slot === 'ring-protection' || entry.slot === 'ring-fire-resistance')
    && rig.mountRingOnFinger(plan.loaded.root, entry.slot === 'ring-protection' ? 'right' : 'left')) return
  if (entry.slot === 'brooch' && rig.mountBrooch(plan.loaded.root)) return
  if (entry.slot === 'focus' && entry.key === 'holy-amulet' && rig.mountHolySymbol(root)) return
  for (const part of plan.parts) if (!rig.mountPart(part.object, part.key)) throw new Error(`Не удалось закрепить ${entry.key}/${part.key}`)
  if (entry.slot === 'body' && entry.coverage.length) rig.setCoverage(entry.coverage)
}

/** Плащ: воротник и застёжка из модели, полотно от плеч до колен — по груди фигурки. */
function mountCape(rig: EquipmentRig, plan: MountPlan): boolean {
  const chest = rig.getFrame('chest')
  if (!chest) return false
  const cape = new THREE.Mesh(buildCapeGeometry(chest, rig.diagnostics.height), capeMaterial(plan.loaded.entry.variant))
  cape.name = 'cloak-cape'
  cape.castShadow = true
  cape.receiveShadow = true
  if (!rig.attachRigid(cape, 'chest')) { cape.geometry.dispose(); (cape.material as THREE.Material).dispose(); return false }
  return true
}

function sameLoadout(left: PublicLoadout, right: PublicLoadout): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function linkedSignal(external: AbortSignal | undefined, controller: AbortController): { signal: AbortSignal; dispose: () => void } {
  if (!external) return { signal: controller.signal, dispose: () => undefined }
  const onAbort = () => controller.abort(external.reason)
  if (external.aborted) controller.abort(external.reason)
  else external.addEventListener('abort', onAbort, { once: true })
  return { signal: controller.signal, dispose: () => external.removeEventListener('abort', onAbort) }
}

/** Составляет видимый слой экипировки поверх уже созданного actor rig. */
export function createEquipmentController(root: THREE.Group, options: EquipmentControllerOptions): EquipmentController {
  const height = finitePositive(options?.height, 1.4)
  const profile = text(options?.profile) || 'unknown'
  const rig = createEquipmentRig(root, { height, profile })
  const loader = options?.loader ?? new GLTFLoader()
  registerCspSafeEmbeddedTextureLoader(loader)
  let disposed = false
  let status: EquipmentControllerStatus = 'idle'
  let lastError: Error | null = null
  let currentLoadout: PublicLoadout = {}
  let ready: Promise<void> = Promise.resolve()
  let generation = 0
  let activeAbort: AbortController | null = null
  let activeRoots = new Set<THREE.Group>()
  let requestedLoadout: PublicLoadout = {}
  let retainedManifest: Promise<EquipmentModelManifest> | null = null

  let failedSlots: readonly EquipmentVisualSlot[] = Object.freeze([])

  const notify = () => { try { options?.onChange?.() } catch { /* callback не должен ломать рендер */ } }
  const clearActive = () => {
    rig.clear()
    for (const model of activeRoots) disposeObject(model)
    activeRoots = new Set()
    failedSlots = Object.freeze([])
  }

  const apply = async (requested: PublicLoadout, signal: AbortSignal, id: number): Promise<void> => {
    if (profile === 'beast' || profile === 'wolf' || profile === 'dragon' || rig.family === 'unknown') {
      if (id !== generation || disposed) return
      if (signal.aborted) throw signal.reason ?? new Error('Загрузка экипировки отменена')
      clearActive()
      currentLoadout = requested
      status = 'ready'
      lastError = null
      notify()
      return
    }
    if (!EQUIPMENT_VISUAL_SLOTS.some((slot) => descriptorFor(requested[slot]))) {
      if (id !== generation || disposed) return
      if (signal.aborted) throw signal.reason ?? new Error('Загрузка экипировки отменена')
      clearActive(); currentLoadout = {}; status = 'ready'; lastError = null; notify(); return
    }
    // Манифест мал и неизменяем в рамках выпуска. Держим его на controller,
    // чтобы каждое изменение loadout не запускало новый HTTP-запрос.
    if (!retainedManifest) {
      retainedManifest = loadEquipmentManifest({
        manifestUrl: options?.manifestUrl, fetcher: options?.fetcher,
        timeoutMs: options?.timeoutMs, maxManifestBytes: options?.maxManifestBytes,
      }).catch((error) => { retainedManifest = null; throw error })
    }
    const manifest = await retainedManifest
    if (id !== generation || disposed) return
    if (signal.aborted) throw signal.reason ?? new Error('Загрузка экипировки отменена')
    const index = entryIndex(manifest)
    // Отказ одного слота не снимает с героя остальную экипировку: удачные
    // части монтируются, неудачные слоты перечисляются в ошибке контроллера.
    const failures: SlotFailure[] = []
    const descriptors = EQUIPMENT_VISUAL_SLOTS.flatMap((slot) => {
      const descriptor = descriptorFor(requested[slot])
      if (!descriptor) return []
      const entry = findEntry(index, slot, descriptor)
      if (!entry) { failures.push({ slot, error: new Error(`В манифесте нет модели ${slot}/${descriptor.model_key}`) }); return [] }
      return [{ slot, entry }]
    })
    const settled = await Promise.allSettled(descriptors.map(({ entry }) => loadForRig(rig, entry, options, signal, loader)))
    const loaded: LoadedModel[] = []
    for (const [index, result] of settled.entries()) {
      if (result.status === 'fulfilled') loaded.push(result.value)
      else failures.push({ slot: descriptors[index].slot, error: result.reason })
    }
    if (id !== generation || disposed) {
      for (const model of loaded) disposeObject(model.root)
      return
    }
    if (signal.aborted) {
      for (const model of loaded) disposeObject(model.root)
      throw signal.reason ?? new Error('Загрузка экипировки отменена')
    }
    let plans: MountPlan[] = []
    for (const model of loaded) {
      try { plans.push(planForLoaded(rig, model)) } catch (error) {
        disposeObject(model.root)
        failures.push({ slot: model.entry.slot, error })
      }
    }
    const previousRoots = activeRoots
    // Монтируем всё, что удалось подготовить. Сломавшийся план снимается,
    // а остальные монтируются заново с чистого rig: частичный монтаж
    // отказавшей модели не остаётся на скелете.
    for (;;) {
      rig.clear()
      let broken: { plan: MountPlan; error: unknown } | null = null
      const offHandBusy = plans.some((plan) => sideForSlot(plan.loaded.entry.slot) === 'left')
      for (const plan of plans) {
        try { mountPlan(rig, plan, offHandBusy) } catch (error) { broken = { plan, error }; break }
      }
      if (!broken) break
      const failed = broken.plan
      plans = plans.filter((plan) => plan !== failed)
      failures.push({ slot: failed.loaded.entry.slot, error: broken.error })
      rig.clear()
      disposeObject(failed.loaded.root)
    }
    for (const model of previousRoots) disposeObject(model)
    activeRoots = new Set(plans.map((plan) => plan.loaded.root))
    currentLoadout = requested
    failedSlots = Object.freeze(EQUIPMENT_VISUAL_SLOTS.filter((slot) => failures.some((failure) => failure.slot === slot)))
    if (failures.length) {
      status = 'error'
      lastError = slotFailureError(failures)
    } else {
      status = 'ready'
      lastError = null
    }
    notify()
  }

  const setLoadout = (value: unknown): Promise<void> => {
    if (disposed) return Promise.resolve()
    const requested = normalizedLoadout(value)
    if (sameLoadout(requested, currentLoadout) && status !== 'error') {
      requestedLoadout = requested
      if (activeAbort) {
        generation += 1
        activeAbort.abort(new Error('Предыдущая загрузка экипировки устарела'))
        activeAbort = null
        status = 'ready'
        ready = Promise.resolve()
      }
      return ready
    }
    if (sameLoadout(requested, requestedLoadout) && status !== 'error') return ready
    requestedLoadout = requested
    generation += 1
    const id = generation
    activeAbort?.abort(new Error('Предыдущая загрузка экипировки устарела'))
    const controller = new AbortController()
    activeAbort = controller
    const linked = linkedSignal(options?.signal, controller)
    status = 'loading'
    lastError = null
    const work = apply(requested, linked.signal, id)
      .catch((error: unknown) => {
        if (id !== generation || disposed) return
        if (linked.signal.aborted) {
          clearActive()
          currentLoadout = requested
          status = 'ready'
          lastError = null
          notify()
          return
        }
        clearActive()
        currentLoadout = requested
        // Отказ до разбора слотов (манифест, сеть) означает, что не надет ни один.
        failedSlots = Object.freeze(EQUIPMENT_VISUAL_SLOTS.filter((slot) => descriptorFor(requested[slot])))
        lastError = error instanceof Error ? error : new Error(String(error))
        status = 'error'
        notify()
      })
      .finally(() => {
        linked.dispose()
        if (activeAbort === controller) activeAbort = null
      })
    ready = work
    return work
  }

  const controller: EquipmentController = {
    get ready() { return ready },
    get loadout() { return currentLoadout },
    get status() { return status },
    get error() { return lastError },
    get failedSlots() { return failedSlots },
    rig,
    setLoadout,
    dispose: () => {
      if (disposed) return
      disposed = true
      generation += 1
      activeAbort?.abort(new Error('Экипировка освобождена'))
      activeAbort = null
      clearActive()
      rig.dispose()
      status = 'disposed'
      lastError = null
      currentLoadout = {}
      requestedLoadout = {}
    },
  }
  return controller
}

// Используем те же проверенные GLB и варианты, что и у предметов на герое.
export async function loadLooseItem(catalogId: string, signal: AbortSignal) {
  const visual = itemVisualForCatalogId(catalogId)
  const loader = new GLTFLoader()
  registerCspSafeEmbeddedTextureLoader(loader)
  if (visual?.model_key) {
    const entry = findEntry(entryIndex(await loadEquipmentManifest()), visual.slot, visual)
    if (entry) return loadEquipmentModel(entry, { height: 1.75, profile: 'loose' }, signal, loader)
  }
  const prop = catalogId.endsWith(':torch') ? 'torch_metal'
    : catalogId.includes('potion') ? 'potion_1' : 'pouch_large'
  const buffer = await loadSharedModelBuffer('/assets/models/environment/quaternius/' + prop + '.glb',
    { timeoutMs: DEFAULT_TIMEOUT_MS, maxBytes: DEFAULT_MAX_GLB_BYTES, signal })
  return (await parseGltf(loader, buffer)).scene
}

export { disposeObject as disposeLooseItem }
