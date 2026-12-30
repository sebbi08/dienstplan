import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { numberOrNull } from '../../app/utils/numberField'

describe('numberOrNull', () => {
  it('reads a number field whether it holds a text or the number typed', () => {
    expect(numberOrNull('1')).toBe(1)
    expect(numberOrNull(1)).toBe(1)
    expect(numberOrNull(0)).toBe(0)
    expect(numberOrNull(' 12 ')).toBe(12)
    for (const empty of ['', ' ', null, undefined]) expect(numberOrNull(empty)).toBeNull()
  })
})

describe('the number fields of the app', () => {
  const root = join(import.meta.dirname, '../../app')
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.vue'))

  it('are never trimmed as a text (a typed number has no trim: the save fails)', () => {
    let fields = 0
    const wrong: string[] = []
    for (const file of files) {
      const source = readFileSync(join(root, file), 'utf8')
      for (const [tag] of source.matchAll(/<UInput\b[^>]*\btype="number"[^>]*>/g)) {
        const name = /v-model(?:\.\w+)*="[^"]*?(\w+)"/.exec(tag)?.[1]
        if (!name) continue
        fields++
        if (new RegExp(`\\b${name}(?:\\.value)?\\.trim\\(`).test(source)) wrong.push(`${file}: ${name}`)
      }
    }
    expect(fields).toBeGreaterThan(20)
    expect(wrong).toEqual([])
  })
})
