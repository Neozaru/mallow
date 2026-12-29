'use client'

import { useEffect } from 'react'
import { countVisit } from '@/lib/countersClient'

/** Counts the visit of an app page, when the usage counters are on (ADR 0020). */
const CountVisit = () => {
  useEffect(countVisit, [])
  return null
}

export default CountVisit
