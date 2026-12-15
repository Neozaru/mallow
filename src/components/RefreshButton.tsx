"use client";

import { useEffect, useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { oldestFetchedAt, refreshAllForced } from '@/lib/forceRefresh';

function formatAge(seconds: number) {
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}min`
}

/** Temporary (placement TBD): refetches every adapter and balances query, bypassing the server cache. */
export default function RefreshButton() {
  const queryClient = useQueryClient()
  const isFetching = useIsFetching() > 0
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const fetchedAt = oldestFetchedAt(queryClient)

  return (
    <div className='text-right text-sm pb-2'>
      {fetchedAt !== undefined && <span className='opacity-70'>updated {formatAge(Math.max(0, Math.round((now - fetchedAt) / 1000)))} ago&nbsp;</span>}
      <button
        type='button'
        className='underline disabled:opacity-50'
        disabled={isFetching}
        onClick={() => { void refreshAllForced(queryClient) }}
      >
        {isFetching ? <><span className='inline-block animate-spin'>&#8635;</span> Refreshing…</> : <>&#8635; Refresh</>}
      </button>
    </div>
  )
}
