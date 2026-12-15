"use client";

import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { refreshAllForced } from '@/lib/forceRefresh';

/** Refetches every adapter and balances query, bypassing the server cache. Golden while refreshing. */
export default function RefreshButton() {
  const queryClient = useQueryClient()
  const isFetching = useIsFetching() > 0

  return (
    <button
      type='button'
      className={`flex items-center space-x-2 rounded-full px-3 py-1 text-lg font-medium select-none transition-colors duration-300 ${
        isFetching ? 'bg-primary text-white' : 'bg-gray-300 text-black'
      }`}
      disabled={isFetching}
      aria-busy={isFetching}
      onClick={() => { void refreshAllForced(queryClient) }}
    >
      <span>Refresh</span>
      <span className={`inline-block ${isFetching ? 'animate-spin' : ''}`}>&#8635;</span>
    </button>
  )
}
