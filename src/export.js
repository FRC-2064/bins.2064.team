import { zipSync, strToU8 } from 'fflate'
import { bedBounds, escapeXml } from './profile.js'

// The two formats share one indexed surface, with Z=0 on the print bed.
export function stl({ positions: p, indices: idx }) {
  const buffer = new ArrayBuffer(84 + (idx.length / 3) * 50)
  const dv = new DataView(buffer)
  dv.setUint32(80, idx.length / 3, true)
  let offset = 84
  function put(value) {
    dv.setFloat32(offset, value, true)
    offset += 4
  }
  for (let t = 0; t < idx.length; t += 3) {
    const i = idx[t] * 3,
      j = idx[t + 1] * 3,
      k = idx[t + 2] * 3
    const ax = p[j] - p[i],
      ay = p[j + 1] - p[i + 1],
      az = p[j + 2] - p[i + 2]
    const bx = p[k] - p[i],
      by = p[k + 1] - p[i + 1],
      bz = p[k + 2] - p[i + 2]
    const x = ay * bz - az * by,
      y = az * bx - ax * bz,
      z = ax * by - ay * bx
    const len = Math.hypot(x, y, z)
    if (!len) throw Error('Degenerate face')
    put(x / len)
    put(y / len)
    put(z / len)
    for (const v of [i, j, k]) {
      put(p[v])
      put(p[v + 1])
      put(p[v + 2])
    }
    offset += 2
  }
  return new Uint8Array(buffer)
}

export function threeMF({ positions: p, indices: i }) {
  const xml = [
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices>',
  ]
  for (let k = 0; k < p.length; k += 3) xml.push(`<vertex x="${p[k]}" y="${p[k + 1]}" z="${p[k + 2]}"/>`)
  xml.push('</vertices><triangles>')
  for (let k = 0; k < i.length; k += 3) xml.push(`<triangle v1="${i[k]}" v2="${i[k + 1]}" v3="${i[k + 2]}"/>`)
  xml.push('</triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
    ),
    '3D/3dmodel.model': strToU8(xml.join('')),
  })
}

function fmt(n) {
  return Number(n.toFixed(6))
}

function metadataLines(entries, indent = '    ') {
  return Object.entries(entries)
    .map(([k, v]) => `${indent}<metadata key="${escapeXml(k)}" value="${escapeXml(v)}"/>`)
    .join('\n')
}

// Export a Bambu Studio / OrcaSlicer project .3mf combining the generated bin mesh
// with the saved print settings profile.
export function bambu3MF({ positions: p, indices: idx, params }, profile, name = 'bin') {
  if (!profile?.projectSettings) return threeMF({ positions: p, indices: idx })

  let minZ = Infinity,
    maxZ = -Infinity
  for (let k = 2; k < p.length; k += 3) {
    if (p[k] < minZ) minZ = p[k]
    if (p[k] > maxZ) maxZ = p[k]
  }
  const zOffset = Number.isFinite(minZ) ? (minZ + maxZ) / 2 : (params?.h || 42) / 2
  const { cx, cy } = bedBounds(profile.projectSettings)
  const safeName = String(name || 'bin').replace(/[^\w.-]+/g, '-')
  const objectPath = '/3D/Objects/object_1.model'
  const appMeta = profile.appMeta || {}
  const application = appMeta.application || 'BambuStudio-02.00.00.00'
  const version3mf = appMeta.version3mf || '1'
  const clientVersion = appMeta.clientVersion || '02.00.00.00'

  const objXml = [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">\n',
    ` <metadata name="BambuStudio:3mfVersion">${escapeXml(version3mf)}</metadata>\n`,
    ' <resources>\n',
    '  <object id="1" p:UUID="00010000-81cb-4c03-9d28-80fed5dfa1dc" type="model">\n',
    '   <mesh>\n',
    '    <vertices>\n',
  ]
  for (let k = 0; k < p.length; k += 3) {
    objXml.push(`     <vertex x="${fmt(p[k])}" y="${fmt(p[k + 1])}" z="${fmt(p[k + 2] - zOffset)}"/>\n`)
  }
  objXml.push('    </vertices>\n    <triangles>\n')
  for (let k = 0; k < idx.length; k += 3) {
    objXml.push(`     <triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>\n`)
  }
  objXml.push('    </triangles>\n   </mesh>\n  </object>\n </resources>\n</model>\n')

  const modelXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">',
    ` <metadata name="Application">${escapeXml(application)}</metadata>`,
    ...(appMeta.orcaSlicer ? [` <metadata name="OrcaSlicer">${escapeXml(appMeta.orcaSlicer)}</metadata>`] : []),
    ` <metadata name="BambuStudio:3mfVersion">${escapeXml(version3mf)}</metadata>`,
    ` <metadata name="Title">${escapeXml(safeName)}</metadata>`,
    ' <resources>',
    '  <object id="2" p:UUID="00000001-61cb-4c03-9d28-80fed5dfa1dc" type="model">',
    '   <components>',
    `    <component p:path="${objectPath}" objectid="1" p:UUID="00010000-b206-40ff-9872-83e8017abed1" transform="1 0 0 0 1 0 0 0 1 0 0 ${fmt(zOffset)}"/>`,
    '   </components>',
    '  </object>',
    ' </resources>',
    ' <build p:UUID="2c7c17d8-22b5-4d84-8835-1976022ea369">',
    `  <item objectid="2" p:UUID="00000002-b1ec-4553-aec9-835e5b724bb4" transform="1 0 0 0 1 0 0 0 1 ${fmt(cx)} ${fmt(cy)} 0" printable="1"/>`,
    ' </build>',
    '</model>\n',
  ].join('\n')

  const objOverrides = { extruder: '1', ...(profile.objectSettings || {}) }
  const partOverrides = { ...(profile.partSettings || {}) }
  const plateOverrides = {
    plater_name: '',
    filament_map_mode: 'Auto For Flush',
    ...(profile.plateSettings || {}),
  }

  const modelSettingsXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<config>',
    '  <object id="2" auto_drop="1">',
    `    <metadata key="name" value="${escapeXml(safeName)}"/>`,
    metadataLines(objOverrides, '    '),
    '    <part id="1" subtype="normal_part">',
    `      <metadata key="name" value="${escapeXml(safeName)}"/>`,
    `      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 ${fmt(zOffset)} 0 0 0 1"/>`,
    `      <metadata key="source_file" value="${escapeXml(safeName)}.stl"/>`,
    '      <metadata key="source_object_id" value="0"/>',
    '      <metadata key="source_volume_id" value="0"/>',
    '      <metadata key="source_offset_x" value="0"/>',
    '      <metadata key="source_offset_y" value="0"/>',
    `      <metadata key="source_offset_z" value="${fmt(zOffset)}"/>`,
    ...(Object.keys(partOverrides).length ? [metadataLines(partOverrides, '      ')] : []),
    '      <mesh_stat edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>',
    '    </part>',
    '  </object>',
    '  <plate>',
    '    <metadata key="plater_id" value="1"/>',
    metadataLines(plateOverrides, '    '),
    '    <metadata key="locked" value="false"/>',
    '    <metadata key="gcode_file" value=""/>',
    '    <model_instance>',
    '      <metadata key="object_id" value="2"/>',
    '      <metadata key="instance_id" value="0"/>',
    '      <metadata key="identify_id" value="22"/>',
    '    </model_instance>',
    '  </plate>',
    '  <assemble>',
    '  </assemble>',
    '</config>\n',
  ].join('\n')

  const sliceInfoXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<config>',
    '  <header>',
    '    <header_item key="X-BBL-Client-Type" value="slicer"/>',
    `    <header_item key="X-BBL-Client-Version" value="${escapeXml(clientVersion)}"/>`,
    ...(appMeta.orcaSlicer
      ? [`    <header_item key="OrcaSlicer-Version" value="${escapeXml(appMeta.orcaSlicer)}"/>`]
      : []),
    '  </header>',
    '</config>\n',
  ].join('\n')

  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
          ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
          ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
          ' <Default Extension="json" ContentType="application/json"/>\n' +
          ' <Default Extension="config" ContentType="application/xml"/>\n' +
          '</Types>\n',
      ),
      '_rels/.rels': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
          ' <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n' +
          '</Relationships>\n',
      ),
      '3D/3dmodel.model': strToU8(modelXml),
      '3D/_rels/3dmodel.model.rels': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
          ` <Relationship Target="${objectPath}" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n` +
          '</Relationships>\n',
      ),
      '3D/Objects/object_1.model': strToU8(objXml.join('')),
      'Metadata/project_settings.config': strToU8(JSON.stringify(profile.projectSettings)),
      'Metadata/model_settings.config': strToU8(modelSettingsXml),
      'Metadata/slice_info.config': strToU8(sliceInfoXml),
      'Metadata/filament_sequence.json': strToU8(
        '{"plate_1":{"nozzle_sequence":[],"optimal_assignment":[],"sequence":[]}}',
      ),
    },
    { level: 4 },
  )
}
