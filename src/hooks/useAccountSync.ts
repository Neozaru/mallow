"use client";

/**
 * The account of this browser and the sync of its wallets and manual positions (ADR 0021). Does nothing when the
 * server has no accounts. Exchange API keys are never sent.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  emptySynced, MAX_MANUAL_POSITIONS, MAX_WALLETS, mergeSynced, nextSyncStep, toSynced, type RemoteSettings,
  type SyncedSettings, type SyncState,
} from '@/lib/accountSettings';
import { AccountError, accountRequest } from '@/lib/accountClient';
import SettingsService, { SETTINGS_EVENT, type Settings } from '@/lib/settingsService';

const STATE_KEY = 'accountSync'
const BACKUP_KEY = 'accountBackup'
const ACCOUNT_QUERY = ['account']

/** `unavailable`: the server has accounts, but its database is down. */
export type Account = { enabled: boolean; unavailable?: boolean; user?: { id: string; email: string } | null }
/** A question only the user can answer, about two lists. */
export type SyncQuestion = { step: 'ask-save' | 'ask-conflict'; account: SyncedSettings; browser: SyncedSettings; version: number }
export type SyncAnswer = 'merge' | 'account' | 'browser'

const readJson = <T,>(key: string): T | undefined => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

const localList = () => toSynced(SettingsService.getSettings())

const remember = (userId: string, version: number, synced: SyncedSettings) =>
  localStorage.setItem(STATE_KEY, JSON.stringify({ userId, version, synced } satisfies SyncState))

/**
 * The user's answer replaces the browser's list: a copy of it stays. An automatic load writes none, so it can't erase
 * that copy.
 */
function replaceLocalByAnswer(list: SyncedSettings) {
  const current = localList()
  if (current.onChainAccounts.length + current.manualPositions.length > 0) {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(current))
  }
  SettingsService.replacePortfolio(list)
}

const forget = () => {
  localStorage.removeItem(STATE_KEY)
  localStorage.removeItem(BACKUP_KEY)
}

const push = async (version: number, settings: SyncedSettings) =>
  (await accountRequest<{ version: number }>('PUT', 'settings', { version, settings })).version

export default function useAccountSync() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: ACCOUNT_QUERY,
    queryFn: () => accountRequest<Account>('GET', ''),
    staleTime: 60_000,
    retry: false,
    refetchInterval: query => query.state.data?.unavailable ? 30_000 : false,
  })
  const enabled = !!data?.enabled
  const unavailable = enabled && !!data?.unavailable
  const user = (enabled && data?.user) || undefined
  const userId = user?.id

  const [question, setQuestion] = useState<SyncQuestion>()
  const [error, setError] = useState<string>()
  // Who is signed in, for a sync already running when that changes.
  const currentUser = useRef(userId)
  currentUser.current = userId
  const queue = useRef(Promise.resolve())

  const syncOnce = useCallback(async () => {
    if (!userId || currentUser.current !== userId) return
    const remote = await accountRequest<RemoteSettings & { userId: string }>('GET', 'settings')
    // Another tab signed in as someone else: nothing is compared with their list.
    if (remote.userId !== userId) return queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY })
    if (currentUser.current !== userId) return

    const browser = localList()
    const state = readJson<SyncState>(STATE_KEY)
    // A cleared storage is a first sign-in, not a list to send.
    const step = nextSyncStep(browser, remote, state?.userId === userId && SettingsService.hasSaved() ? state : undefined)
    setQuestion(step === 'ask-save' || step === 'ask-conflict'
      ? { step, account: remote.settings ?? emptySynced(), browser, version: remote.version }
      : undefined)
    if (step === 'record') remember(userId, remote.version, browser)
    if (step === 'push') remember(userId, await push(remote.version, browser), browser)
    if (step === 'load') {
      const list = remote.settings ?? emptySynced()
      remember(userId, remote.version, list) // before the change is announced
      SettingsService.replacePortfolio(list)
    }
  }, [userId, queryClient])

  /** One at a time. A save refused because another device saved first is compared again, once. */
  const enqueue = useCallback((task: () => Promise<unknown>) => {
    queue.current = queue.current.then(async () => {
      try {
        try {
          await task()
        } catch (failure) {
          if (!(failure instanceof AccountError) || failure.status !== 409) throw failure
          await syncOnce()
        }
        setError(undefined)
      } catch (failure) {
        if (failure instanceof AccountError && failure.status === 401) {
          await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY })
        } else if (failure instanceof AccountError && failure.status === 400) {
          setError(`Your account refused this list (at most ${MAX_WALLETS} wallets and ${MAX_MANUAL_POSITIONS} manual positions): it stays in this browser only.`)
        } else {
          setError('Your account could not be reached: the last change is only in this browser for now.')
        }
      }
    })
    return queue.current
  }, [syncOnce, queryClient])

  useEffect(() => {
    if (!userId) {
      setQuestion(undefined)
      return
    }
    const sync = () => { enqueue(syncOnce) }
    const syncIfVisible = () => { if (document.visibilityState === 'visible') sync() }
    sync()
    window.addEventListener(SETTINGS_EVENT, sync)
    document.addEventListener('visibilitychange', syncIfVisible)
    return () => {
      window.removeEventListener(SETTINGS_EVENT, sync)
      document.removeEventListener('visibilitychange', syncIfVisible)
    }
  }, [userId, enqueue, syncOnce])

  const answer = useCallback((choice: SyncAnswer) => {
    if (!userId || !question) return Promise.resolve()
    const { account, version } = question
    return enqueue(async () => {
      if (choice === 'account') {
        remember(userId, version, account)
        replaceLocalByAnswer(account)
      } else {
        const list = choice === 'merge' ? mergeSynced(account, localList()) : localList()
        remember(userId, await push(version, list), list)
        if (choice === 'merge') replaceLocalByAnswer(list)
      }
      setQuestion(undefined)
    })
  }, [userId, question, enqueue])

  const setUser = (next: Account['user']) => {
    currentUser.current = next?.id
    queryClient.setQueryData<Account>(ACCOUNT_QUERY, { enabled: true, user: next })
  }

  /** Every sign-in compares the two lists as a first one: nothing is sent or replaced from an old memory. */
  const signedIn = (next: NonNullable<Account['user']>) => {
    forget()
    setError(undefined)
    setUser(next)
  }

  const leave = (removeFromBrowser: boolean) => {
    setUser(null) // first: what is removed below must not be sent to the account
    forget()
    if (removeFromBrowser) SettingsService.replacePortfolio(emptySynced())
  }

  const signOut = async (removeFromBrowser: boolean) => {
    await accountRequest('POST', 'sign-out', {})
    leave(removeFromBrowser)
  }

  const deleteAccount = async () => {
    await accountRequest('DELETE', '')
    leave(false)
  }

  /** The list this browser had before the account's replaced it, as a mallow export (with this browser's keys). */
  const previous = (): Settings | undefined => {
    const list = readJson<SyncedSettings>(BACKUP_KEY)
    return list && {
      ...SettingsService.getSettings(),
      onChainAccounts: list.onChainAccounts,
      manualPositions: list.manualPositions.map(position => ({ ...position, balance: BigInt(position.balance) })),
    }
  }

  return { enabled, unavailable, user, question, error, answer, signedIn, signOut, deleteAccount, previous }
}
