'use client'

import { useEffect, useState } from 'react'
import { isCountingOn, isOptedOut, setOptedOut } from '@/lib/countersClient'
import ActionButton from './ActionButton'

/** "Don't count me", remembered in this browser (ADR 0020). */
const CountMeButton = () => {
  // Read in the browser: unknown while the page renders on the server.
  const [state, setState] = useState<{ isOn: boolean; isOut: boolean }>()
  useEffect(() => setState({ isOn: isCountingOn(), isOut: isOptedOut() }), [])
  if (!state) return null
  const { isOn, isOut } = state

  const toggle = () => {
    setOptedOut(!isOut)
    setState({ isOn, isOut: isOptedOut() })
  }

  return <div className='flex max-w-xs flex-col gap-2'>
    <p role='status' className='font-semibold'>
      {!isOn ? 'Counting is switched off on this site.' : isOut ? 'This browser is not counted.' : 'This browser is counted.'}
    </p>
    <ActionButton text={isOut ? 'Count me again' : 'Don\'t count me'} callback={toggle} />
  </div>
}

export default CountMeButton
