'use client';

import SwapWrapper from '@/components/SwapWrapper'
import { Suspense } from 'react';

const Swap = () => {
  return (
    <Suspense>
      <SwapWrapper/>
    </Suspense>
  )
}

export default Swap
