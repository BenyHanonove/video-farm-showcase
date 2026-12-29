import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cn } from '@lib/utils'

describe('shadcn-vue foundation', () => {
  it('merges conditional and conflicting tailwind classes via cn', () => {
    expect(cn('px-2 py-1', false && 'hidden', 'px-4')).toBe('py-1 px-4')
  })

  it('defines exact Nocturne Plum light and dark hex tokens in main.css', () => {
    const css = readFileSync(resolve(__dirname, '../styles/main.css'), 'utf8')
    const required = [
      '#9D174D', '#4C1D95', '#DB2777', '#F8F6F9', '#1F1724', '#F4F0F7',
      '#DC2626', '#D97706', '#2563EB', '#059669',
      '#A855F7', '#F472B6', '#0E0B10', '#FAF5FF', '#18131C', '#211A27',
      '#FB7185', '#FBBF24', '#60A5FA', '#34D399',
    ]
    for (const hex of required) {
      expect(css.toUpperCase()).toContain(hex)
    }
  })
})
