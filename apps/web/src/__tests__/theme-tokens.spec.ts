import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cn } from '@lib/utils'

describe('shadcn-vue foundation', () => {
  it('merges conditional and conflicting tailwind classes via cn', () => {
    expect(cn('px-2 py-1', false && 'hidden', 'px-4')).toBe('py-1 px-4')
  })

  it('defines exact Obsidian Coral light and dark hex tokens in main.css', () => {
    const css = readFileSync(resolve(__dirname, '../styles/main.css'), 'utf8')
    const required = [
      '#C2410C', '#4F46E5', '#EA580C', '#F8F8F7', '#18181B', '#EFEFED',
      '#DC2626', '#D97706', '#2563EB', '#059669',
      '#F97316', '#818CF8', '#FB923C', '#0E0E10', '#FAFAFA', '#17171A', '#222227',
      '#FB7185', '#FBBF24', '#60A5FA', '#34D399',
    ]
    for (const hex of required) {
      expect(css.toUpperCase()).toContain(hex)
    }
  })
})
