import { zipSync, strToU8 } from 'fflate'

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
