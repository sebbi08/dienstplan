import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(join(process.cwd(), 'app', path), 'utf8')
const month = source('components/calendar/CalendarMonth.vue')

/** The classes of the sticky first column, as written in CalendarMonth. */
function stickyClasses(): string[] {
  const match = /const STICKY_COLUMN = ('[^']*'(?:\s*\+\s*'[^']*')*)/.exec(month)
  expect(match, 'STICKY_COLUMN').not.toBeNull()
  return [...match![1]!.matchAll(/'([^']*)'/g)].flatMap(part => part[1]!.split(/\s+/)).filter(Boolean)
}

describe('the year calendar keeps the names in view while it scrolls sideways', () => {
  it('fixes the first column at the left, above the day cells, opaque and closing the borders – not in print', () => {
    expect(stickyClasses()).toEqual(expect.arrayContaining([
      'sticky', 'left-0', 'z-10', 'print:static', 'before:absolute', 'before:-z-10', 'before:bg-inherit', 'before:border',
      'before:border-gray-300', 'print:before:hidden',
    ]))
  })

  it('uses it for the month name, every name (group colour or white) and the labels of the rows below', () => {
    expect(month).toContain('<th :class="STICKY_COLUMN" class="border border-gray-300 bg-gray-50 px-1 py-0.5 text-left text-xs">{{ de.months[month - 1] }}</th>')
    expect(month).toContain(":class=\"[STICKY_COLUMN, employee.color ? groupColorClasses[employee.color] : 'bg-white', rowHeight ? 'py-0' : 'py-0.5']\"")
    // The name is cut inside the cell, so the cell does not clip the layer covering its borders.
    expect(month).toContain('<span class="block truncate" :style="nameLineStyle">{{ employee.name }}</span>')
    // In print the span keeps the cell's line height 1 inline (the print styles give every table element 1.25, which made
    // the rows taller and a month spill onto the next page).
    expect(month).toContain('const nameLineStyle = computed(() => (props.rowHeight ? { lineHeight: 1 } : undefined))')
    expect(readFileSync(join(process.cwd(), 'app', 'assets', 'css', 'main.css'), 'utf8')).toMatch(/table \*[^}]*line-height: 1\.25/)
    for (const label of ['de.calendar.overLimitRow', 'de.leavePlanning.countRow', 'de.calendar.events']) {
      expect(month, label).toMatch(new RegExp(`<td :class="STICKY_COLUMN" class="[^"]*bg-gray-50[^"]*"[^>]*>\\{\\{ ${label.replace(/\./g, '\\.')} \\}\\}</td>`))
    }
    // The day cells stay below it (no z-index of their own).
    expect(month).not.toMatch(/class="relative border border-gray-300 p-0[^"]*z-/)
  })

  it('scrolls the months in a wrapper of their own (the sticky column\'s scroll container), not the page', () => {
    for (const page of ['pages/admin/calendar/index.vue', 'pages/my/calendar.vue']) {
      expect(source(page), page).toMatch(/<div [^>]*class="space-y-3 overflow-x-auto">\s*<div v-for="month in \w+" :key="month" class="min-w-\[900px\] rounded-lg bg-white">\s*<CalendarMonth/)
    }
  })
})
