import { encode } from './vendor/uqr.mjs'

/**
 * A QR code as an SVG image (black squares on white, with the quiet zone of four modules the standard asks for), for
 * the link of the „Zweiter Anmeldeschritt“. Error correction „M“ (15 %): a screen photographed slightly askew still
 * reads. The encoder is the vendored uqr (server/lib/vendor/uqr.mjs).
 */
export function qrCodeSvg(text: string, label: string): string {
  const { data, size } = encode(text, { ecc: 'M', border: 4 })
  const path: string[] = []
  data.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) path.push(`M${x},${y}h1v1h-1z`)
  }))
  const title = label.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img">`
    + `<title>${title}</title><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${path.join('')}"/></svg>`
}

/** The QR code's modules (true = dark), with the quiet zone – for the tests. */
export function qrCodeMatrix(text: string): boolean[][] {
  return encode(text, { ecc: 'M', border: 4 }).data
}
