import { unzipSync, strFromU8 } from 'fflate'
import { dimensions } from './model.js'

export const PROFILE_SCHEMA = 1
export const MAX_PROFILE_BYTES = 512 * 1024

const REQUIRED_SETTING_KEYS = [
  'layer_height',
  'nozzle_diameter',
  'printable_area',
  'printer_settings_id',
  'print_settings_id',
  'filament_type',
  'wall_loops',
  'sparse_infill_density',
]

const SKIP_OBJECT_KEYS = new Set([
  'name',
  'matrix',
  'source_file',
  'source_object_id',
  'source_volume_id',
  'source_offset_x',
  'source_offset_y',
  'source_offset_z',
  'face_count',
  'thumbnail_file',
  'mmu_segmentation',
  'paint_color',
  'paint_seam',
  'paint_supports',
])

const SKIP_PLATE_KEYS = new Set([
  'plater_id',
  'gcode_file',
  'thumbnail_file',
  'thumbnail_no_light_file',
  'top_file',
  'pick_file',
  'pattern_bbox_file',
  'locked',
])

function unescapeXml(str) {
  return String(str)
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

export function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function findEntry(files, target) {
  const lower = target.toLowerCase()
  for (const key of Object.keys(files)) {
    if (key.toLowerCase() === lower) return files[key]
  }
  return null
}

function parseMetadataTags(xmlSegment) {
  const result = {}
  const re = /<metadata\b([^>]*?)(?:\/>|>([\s\S]*?)<\/metadata>)/gi
  let m
  while ((m = re.exec(xmlSegment))) {
    const attrs = m[1]
    const body = m[2]
    const keyMatch = /\b(?:key|name)="([^"]*)"/i.exec(attrs)
    if (!keyMatch) continue
    const key = unescapeXml(keyMatch[1])
    const valMatch = /\bvalue="([^"]*)"/i.exec(attrs)
    const value = valMatch ? unescapeXml(valMatch[1]) : unescapeXml(body || '')
    result[key] = value
  }
  return result
}

function extractDirectMetadata(block) {
  // Remove nested child tags (<part>...</part>, <model_instance>...</model_instance>, etc.)
  const stripped = block
    .replace(/<part\b[\s\S]*?<\/part>/gi, '')
    .replace(/<model_instance\b[\s\S]*?<\/model_instance>/gi, '')
    .replace(/<mesh_stat\b[^>]*\/>/gi, '')
  return parseMetadataTags(stripped)
}

function parseModelSettings(xml) {
  const objectSettings = {}
  const partSettings = {}
  const plateSettings = {}
  if (!xml) return { objectSettings, partSettings, plateSettings }

  const objectMatch = /<object\b[^>]*>([\s\S]*?)<\/object>/i.exec(xml)
  if (objectMatch) {
    const rawObj = extractDirectMetadata(objectMatch[1])
    for (const [k, v] of Object.entries(rawObj)) {
      if (!SKIP_OBJECT_KEYS.has(k)) objectSettings[k] = v
    }
    const partMatch = /<part\b[^>]*subtype="normal_part"[^>]*>([\s\S]*?)<\/part>/i.exec(objectMatch[1]) ||
      /<part\b[^>]*>([\s\S]*?)<\/part>/i.exec(objectMatch[1])
    if (partMatch) {
      const rawPart = extractDirectMetadata(partMatch[1])
      for (const [k, v] of Object.entries(rawPart)) {
        if (!SKIP_OBJECT_KEYS.has(k)) partSettings[k] = v
      }
    }
  }

  const plateMatch = /<plate\b[^>]*>([\s\S]*?)<\/plate>/i.exec(xml)
  if (plateMatch) {
    const rawPlate = extractDirectMetadata(plateMatch[1])
    for (const [k, v] of Object.entries(rawPlate)) {
      if (!SKIP_PLATE_KEYS.has(k)) plateSettings[k] = v
    }
  }

  return { objectSettings, partSettings, plateSettings }
}

function parseAppMeta(modelXml, sliceInfoXml) {
  const appMeta = {
    application: 'BambuStudio-02.00.00.00',
    version3mf: '1',
  }
  if (modelXml) {
    const head = modelXml.split(/<resources\b/i)[0] || ''
    const tags = parseMetadataTags(head)
    if (tags.Application) appMeta.application = tags.Application
    if (tags.OrcaSlicer) appMeta.orcaSlicer = tags.OrcaSlicer
    if (tags['BambuStudio:3mfVersion']) appMeta.version3mf = tags['BambuStudio:3mfVersion']
  }
  if (sliceInfoXml) {
    const re = /<header_item\b[^>]*key="([^"]*)"[^>]*value="([^"]*)"[^>]*\/?>/gi
    let m
    while ((m = re.exec(sliceInfoXml))) {
      const key = unescapeXml(m[1])
      const val = unescapeXml(m[2])
      if (key === 'X-BBL-Client-Version' && val) appMeta.clientVersion = val
      if (key === 'OrcaSlicer-Version' && val && !appMeta.orcaSlicer) appMeta.orcaSlicer = val
    }
  }
  if (!appMeta.clientVersion) {
    const ver = /BambuStudio-([0-9.]+)/i.exec(appMeta.application)
    appMeta.clientVersion = ver ? ver[1] : '02.00.00.00'
  }
  return appMeta
}

export function savedBedBounds(projectSettings) {
  const area = projectSettings?.printable_area
  if (!Array.isArray(area) || !area.length) return null
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (const pt of area) {
    const parts = String(pt).split('x')
    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) continue
    const x = Number(parts[0])
    const y = Number(parts[1])
    if (Number.isFinite(x) && Number.isFinite(y)) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) {
    return null
  }
  const width = Math.round((maxX - minX) * 100) / 100
  const depth = Math.round((maxY - minY) * 100) / 100
  if (!(width > 0 && depth > 0)) return null
  return {
    width,
    depth,
    cx: Math.round(((minX + maxX) / 2) * 100) / 100,
    cy: Math.round(((minY + maxY) / 2) * 100) / 100,
  }
}

export function bedBounds(projectSettings) {
  return savedBedBounds(projectSettings) || { width: 256, depth: 256, cx: 128, cy: 128 }
}

export function bedWarning(params, profile = null) {
  const [w, d] = dimensions(params)
  const savedBed = profile ? savedBedBounds(profile.projectSettings) : null
  if (savedBed) {
    const { width: bw, depth: bd } = savedBed
    if (Math.max(w, d) > Math.max(bw, bd) || Math.min(w, d) > Math.min(bw, bd)) {
      return `Oversize for the saved ${bw} × ${bd} mm bed. Check bed size.`
    }
  } else {
    if (Math.max(params.x, params.y) > 6) return 'Oversize for a 256 mm bed. Check bed size.'
    if (Math.max(params.x, params.y) > 5) return 'Check bed margins before slicing a 6-cell bin.'
  }
  if (params.h > 62) return 'Check loaded drawer clearance above 62 mm.'
  return ''
}

function firstOrIndex(val, idx = 0) {
  if (Array.isArray(val)) return val[idx] ?? val[0] ?? ''
  return val ?? ''
}

export function summarizeProfile(profile) {
  const s = profile.projectSettings || {}
  const o = profile.objectSettings || {}
  const pl = profile.plateSettings || {}
  const extruderNum = Math.max(1, parseInt(o.extruder || profile.partSettings?.extruder || '1', 10) || 1)
  const idx = extruderNum - 1
  const bounds = bedBounds(s)
  const printer = String(s.printer_settings_id || s.printer_model || 'Bambu Lab printer').trim()
  const process = String(s.print_settings_id || '').trim()
  const filamentName = String(firstOrIndex(s.filament_settings_id, idx) || '').trim()
  const filamentType = String(firstOrIndex(s.filament_type, idx) || '').trim()
  const filamentColor = String(firstOrIndex(s.filament_colour, idx) || '').trim()
  const nozzle = String(firstOrIndex(s.nozzle_diameter, 0) || '').trim()
  const layerHeight = String(o.layer_height ?? s.layer_height ?? '').trim()
  const walls = String(o.wall_loops ?? s.wall_loops ?? '').trim()
  const infill = String(o.sparse_infill_density ?? s.sparse_infill_density ?? '').trim()
  const infillPattern = String(o.sparse_infill_pattern ?? s.sparse_infill_pattern ?? '').trim()
  const bedType = String(pl.curr_bed_type ?? pl.bed_type ?? s.curr_bed_type ?? '').trim()
  const overrideCount = Object.keys(o).filter((k) => k !== 'extruder').length
  return {
    sourceFile: profile.sourceFile || '',
    uploadedAt: profile.uploadedAt || '',
    printer,
    process,
    filament: filamentName || filamentType || 'Default filament',
    filamentType,
    filamentColor: /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(filamentColor) ? filamentColor.slice(0, 7) : '',
    nozzle,
    layerHeight,
    walls,
    infill,
    infillPattern,
    bedType,
    bedSize: [bounds.width, bounds.depth],
    extruder: String(extruderNum),
    overrideCount,
  }
}

export function extractProfile(input, sourceFile = '') {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  let files
  try {
    files = unzipSync(bytes)
  } catch {
    throw new Error('Could not read this file as a .3mf archive.')
  }
  const settingsBytes = findEntry(files, 'Metadata/project_settings.config')
  if (!settingsBytes) {
    throw new Error(
      'This 3MF does not contain Bambu Studio print settings. In Bambu Studio, use File → Save Project As (.3mf) and upload that file.',
    )
  }
  let projectSettings
  try {
    projectSettings = JSON.parse(strFromU8(settingsBytes))
  } catch {
    throw new Error('Print settings inside this 3MF could not be parsed as JSON.')
  }
  const modelBytes = findEntry(files, '3D/3dmodel.model')
  const modelSettingsBytes = findEntry(files, 'Metadata/model_settings.config')
  const sliceInfoBytes = findEntry(files, 'Metadata/slice_info.config')
  const { objectSettings, partSettings, plateSettings } = parseModelSettings(
    modelSettingsBytes ? strFromU8(modelSettingsBytes) : '',
  )
  const appMeta = parseAppMeta(
    modelBytes ? strFromU8(modelBytes) : '',
    sliceInfoBytes ? strFromU8(sliceInfoBytes) : '',
  )
  const profile = validateProfile({
    schema: PROFILE_SCHEMA,
    sourceFile: String(sourceFile || '').slice(0, 180),
    uploadedAt: new Date().toISOString(),
    appMeta,
    projectSettings,
    objectSettings,
    partSettings,
    plateSettings,
  })
  return profile
}

function cleanStringMap(obj, maxKeys = 100) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out = {}
  let count = 0
  for (const [k, v] of Object.entries(obj)) {
    if (count >= maxKeys) break
    if (typeof k !== 'string' || !k || k.length > 120) continue
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') continue
    const str = String(v)
    if (str.length > 2000) continue
    out[k] = str
    count++
  }
  return out
}

export function validateProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid print profile payload.')
  }
  const ps = raw.projectSettings
  if (!ps || typeof ps !== 'object' || Array.isArray(ps)) {
    throw new Error('Missing Bambu Studio project settings.')
  }
  const matched = REQUIRED_SETTING_KEYS.filter((k) => k in ps)
  if (matched.length < 2) {
    throw new Error('This file does not look like a Bambu Studio / OrcaSlicer project settings file.')
  }
  const appMetaRaw = raw.appMeta && typeof raw.appMeta === 'object' ? raw.appMeta : {}
  const appMeta = {
    application: String(appMetaRaw.application || 'BambuStudio-02.00.00.00').slice(0, 120),
    version3mf: String(appMetaRaw.version3mf || '1').slice(0, 20),
    clientVersion: String(appMetaRaw.clientVersion || '02.00.00.00').slice(0, 40),
  }
  if (appMetaRaw.orcaSlicer) appMeta.orcaSlicer = String(appMetaRaw.orcaSlicer).slice(0, 40)

  const normalized = {
    schema: PROFILE_SCHEMA,
    sourceFile: String(raw.sourceFile || '').slice(0, 180),
    uploadedAt:
      typeof raw.uploadedAt === 'string' && !Number.isNaN(Date.parse(raw.uploadedAt))
        ? raw.uploadedAt
        : new Date().toISOString(),
    appMeta,
    projectSettings: ps,
    objectSettings: cleanStringMap(raw.objectSettings),
    partSettings: cleanStringMap(raw.partSettings),
    plateSettings: cleanStringMap(raw.plateSettings),
  }
  const size = new TextEncoder().encode(JSON.stringify(normalized)).byteLength
  if (size > MAX_PROFILE_BYTES) {
    throw new Error('Print profile settings exceed the 512 KB size limit.')
  }
  return normalized
}
