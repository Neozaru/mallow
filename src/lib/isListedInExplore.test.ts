import { describe, expect, it } from 'vitest'
import { isListedInExplore } from './isListedInExplore'

const now = new Date('2026-12-30T12:00:00.000Z')
const inDays = (days: number) => ({ expiry: new Date(now.getTime() + days * 24 * 60 * 60 * 1000) })

describe('isListedInExplore', () => {
  it('hides what expired more than 30 days ago', () => {
    expect(isListedInExplore(inDays(-31), now)).toBe(false)
    expect(isListedInExplore(inDays(-900), now)).toBe(false)
  })

  it('keeps what expired 30 days ago or less', () => {
    expect(isListedInExplore(inDays(-29), now)).toBe(true)
    expect(isListedInExplore(inDays(-30), now)).toBe(true)
  })

  it('keeps what is still active', () => {
    expect(isListedInExplore(inDays(90), now)).toBe(true)
  })

  it('never hides what has no expiry', () => {
    expect(isListedInExplore({}, now)).toBe(true)
  })
})
