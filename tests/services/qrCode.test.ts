import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { qrCodeMatrix, qrCodeSvg } from '../../server/lib/qrCode'
import { encode } from '../../server/lib/vendor/uqr.mjs'

/** The QR code of the „Zweiter Anmeldeschritt“, made with the vendored uqr encoder (server/lib/vendor/uqr.mjs). */
const LINK = 'otpauth://totp/Dienstplan:anna?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Dienstplan'

const fingerprint = (matrix: boolean[][]) => createHash('sha256').update(matrix.map(row => row.map(dark => (dark ? 1 : 0)).join('')).join('\n')).digest('hex')

describe('qrCodeMatrix', () => {
  it('has the size of its version plus the quiet zone of four modules on each side', () => {
    const matrix = qrCodeMatrix(LINK)
    const { version } = encode(LINK, { ecc: 'M', border: 4 })
    // 89 bytes with error correction M: version 6 (41 × 41 modules) is the smallest that holds them.
    expect(version).toBe(6)
    expect(matrix).toHaveLength(17 + 4 * version + 8)
    for (const row of matrix) expect(row).toHaveLength(matrix.length)
    // The quiet zone is light.
    expect(matrix.slice(0, 4).flat().some(Boolean)).toBe(false)
    expect(matrix.map(row => row.slice(0, 4)).flat().some(Boolean)).toBe(false)
  })

  it('draws the three finder patterns in the corners', () => {
    const matrix = qrCodeMatrix(LINK)
    const size = matrix.length - 8
    const finderAt = (top: number, left: number) => {
      const ring = (y: number, x: number) => matrix[4 + top + y]![4 + left + x]
      // Outer dark ring, light ring, dark 3 × 3 core.
      for (let i = 0; i < 7; i++) expect([ring(0, i), ring(6, i), ring(i, 0), ring(i, 6)]).toEqual([true, true, true, true])
      for (let i = 1; i < 6; i++) expect([ring(1, i), ring(5, i), ring(i, 1), ring(i, 5)]).toEqual([false, false, false, false])
      for (let y = 2; y < 5; y++) for (let x = 2; x < 5; x++) expect(ring(y, x)).toBe(true)
    }
    finderAt(0, 0)
    finderAt(0, size - 7)
    finderAt(size - 7, 0)
  })

  it('is the same for the same text every time (stable), and different for another secret', () => {
    expect(fingerprint(qrCodeMatrix(LINK))).toBe(fingerprint(qrCodeMatrix(LINK)))
    expect(fingerprint(qrCodeMatrix(LINK))).toBe('b385f543bcf9b2040217e3ab2c72e33aecc3a937f42a64ed8ae78332f104b9f2')
    expect(fingerprint(qrCodeMatrix(LINK.replace('JBSW', 'KBSW')))).not.toBe(fingerprint(qrCodeMatrix(LINK)))
  })

  it('matches the uqr package itself, while it is still in node_modules', async () => {
    const name = 'uqr'
    const original = await import(/* @vite-ignore */ name).catch(() => null) as typeof import('../../server/lib/vendor/uqr.mjs') | null
    if (!original) return
    expect(original.encode(LINK, { ecc: 'M', border: 4 }).data).toEqual(qrCodeMatrix(LINK))
    expect(original.encode('Dienstplan', { ecc: 'L' }).data).toEqual(encode('Dienstplan', { ecc: 'L' }).data)
  })
})

describe('qrCodeSvg', () => {
  it('draws every dark module as a square on white, with a title for screen readers', () => {
    const svg = qrCodeSvg(LINK, 'QR-Code für <anna>')
    const matrix = qrCodeMatrix(LINK)
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 49 49"/)
    expect(svg).toContain('<title>QR-Code für &lt;anna&gt;</title>')
    expect(svg.match(/h1v1h-1z/g)).toHaveLength(matrix.flat().filter(Boolean).length)
    expect(svg).not.toContain('JBSW')
  })
})
