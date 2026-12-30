import { useOpportunities } from '@/hooks/useOpportunities';
import SwapComponent from './SwapComponent';
import { arbitrum, base } from 'viem/chains';
import { useMemo } from 'react';
import Placeholder, { LoadingStatus } from './Placeholder';
import { useSearchParams } from 'next/navigation';
import { isEvmOpportunity } from '@/lib/solana';

/** One of the two amount fields: the amount and its token, then the balance. */
const SwapInputPlaceholder = () => (
  <div className='flex flex-col rounded-lg p-4 bg-background'>
    <div className='flex h-10 items-center justify-between'>
      <Placeholder className='h-7 w-20' />
      <Placeholder className='h-8 w-28' />
    </div>
    <div className='mt-1 flex h-5 items-center'><Placeholder className='h-3 w-16' /></div>
  </div>
)

/** The shape of the form of `SwapComponent`. */
const SwapPlaceholder = () => (
  <LoadingStatus>
    <div className='flex items-center justify-center h-screen'>
      <div className='w-full max-w-[360px] rounded border border-primary/50 p-5 bg-[#3a184d]'>
        <SwapInputPlaceholder />
        <div className='flex justify-center p-1'><Placeholder className='h-6 w-6' /></div>
        <SwapInputPlaceholder />
        <div className='flex pt-5'><Placeholder className='h-11 w-full' /></div>
      </div>
    </div>
  </LoadingStatus>
)

const SwapWrapper = () => {
  const searchParams = useSearchParams()

  const fromOpportunityId = searchParams?.get('from') || null
  const toOpportunityId = searchParams?.get('to') || null

  const { data: opportunities, isLoading: isOpportunitiesLoading } = useOpportunities()
  // First version only supports Base and USDC
  const filteredOpportunities = useMemo(() => {
    if (!opportunities) {
      return []
    }
    return [
        {
          id: 'spot-usdc-8453',
          symbol: 'USDC',
          platform: 'spot' as const,
          poolName: 'Spot',
          chainId: base.id,
          poolTokenAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' as const,
          poolAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' as const,
          apy: 0,
          type: 'onchain' as const
        }, {
          id: 'spot-usdc-42161',
          symbol: 'USDC',
          platform: 'spot' as const,
          poolName: 'Spot',
          chainId: arbitrum.id,
          poolTokenAddress: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' as const,
          poolAddress: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' as const,
          apy: 0,
          type: 'onchain' as const
        }, // TODO: make useOpportunities return spot stuff too
        ...opportunities?.filter(isEvmOpportunity).filter(opportunity =>
            ([base.id, arbitrum.id] as number[]).includes(opportunity.chainId) && opportunity.symbol === 'USDC' &&
          !opportunity.poolName.includes('Boost') // Beefy boosts are different and require claiming
        ) ?? []
      ]
  }, [opportunities])

  if (isOpportunitiesLoading) {
    return <SwapPlaceholder />
  }
  if (!opportunities) {
    return <span>Nothing to see here</span>
  }
  return <SwapComponent opportunities={filteredOpportunities} fromOpportunityId={fromOpportunityId} toOpportunityId={toOpportunityId} />
}

export default SwapWrapper
