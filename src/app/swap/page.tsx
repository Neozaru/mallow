'use client';

import Layout from '@/components/Layout';
import SwapWrapper from '@/components/SwapWrapper'
import { Suspense } from 'react';

const Swap = () => {
  return (
    <Layout page='swap'>
      <Suspense>
        <SwapWrapper/>
      </Suspense>
    </Layout>
  )
}

export default Swap
