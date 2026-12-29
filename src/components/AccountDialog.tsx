"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { SyncedSettings } from '@/lib/accountSettings';
import { AccountError, accountRequest, UNAVAILABLE_MESSAGE } from '@/lib/accountClient';
import SettingsService from '@/lib/settingsService';
import type useAccountSync from '@/hooks/useAccountSync';
import type { Account, SyncAnswer } from '@/hooks/useAccountSync';
import ActionButton, { linkStyle } from './ActionButton';
import { inputClassName } from './AddressForm';
import Modal from './Modal';

type AccountSync = ReturnType<typeof useAccountSync>

const RESEND_SECONDS = 60

const count = (number: number, noun: string) => `${number} ${noun}${number === 1 ? '' : 's'}`
const describe = ({ onChainAccounts, manualPositions }: SyncedSettings) =>
  [count(onChainAccounts.length, 'wallet'), manualPositions.length > 0 && count(manualPositions.length, 'manual position')]
    .filter(Boolean).join(', ')

const PrivacyLink = () => <Link href='/privacy' className={linkStyle}>Privacy</Link>

const Alert = ({ children }: { children: React.ReactNode }) => <p role='alert' className='text-sm text-error'>{children}</p>

const isUnavailable = (error: unknown) => error instanceof AccountError && error.status === 503

const sendError = (error: unknown) => {
  if (isUnavailable(error)) return UNAVAILABLE_MESSAGE
  if (error instanceof AccountError && error.status === 429) return 'Too many codes asked. Try again later.'
  if (error instanceof AccountError && error.code === 'invalid-email') return 'Not an email address.'
  return 'The code could not be sent. Try again later.'
}

const SignIn = ({ onSignedIn }: { onSignedIn: (user: NonNullable<Account['user']>) => void }) => {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [isCodeSent, setIsCodeSent] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [wait, setWait] = useState(0)
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  const run = async (task: () => Promise<void>) => {
    setIsBusy(true)
    setError(undefined)
    await task()
    setIsBusy(false)
  }

  const sendCode = () => run(async () => {
    try {
      await accountRequest('POST', 'code', { email: email.trim() })
      setIsCodeSent(true)
      setCode('')
      setWait(RESEND_SECONDS)
    } catch (failure) {
      setError(sendError(failure))
    }
  })

  const signIn = () => run(async () => {
    try {
      const { user } = await accountRequest<{ user: NonNullable<Account['user']> }>('POST', 'sign-in', { email: email.trim(), code: code.trim() })
      onSignedIn(user)
    } catch (failure) {
      setError(failure instanceof AccountError && failure.status === 400
        ? 'This code does not work. Check it, or ask for a new one.'
        : isUnavailable(failure) ? UNAVAILABLE_MESSAGE : 'Could not sign in. Try again later.')
    }
  })

  const submit = (task: () => void) => (event: React.FormEvent) => {
    event.preventDefault()
    if (!isBusy) task()
  }

  if (isCodeSent) {
    return (
      <form onSubmit={submit(signIn)} className='flex flex-col gap-3 text-sm'>
        <p className='break-words'>Code sent to {email.trim()}</p>
        <label htmlFor='accountCode' className='text-base'>6-digit code</label>
        <input id='accountCode' className={inputClassName} inputMode='numeric' autoComplete='one-time-code' pattern='\d{6}' maxLength={6} required autoFocus value={code} onChange={e => setCode(e.target.value)} />
        {error && <Alert>{error}</Alert>}
        <ActionButton text='Sign in' disabled={isBusy} />
        <div className='flex justify-between'>
          <button type='button' className={linkStyle} disabled={wait > 0 || isBusy} onClick={sendCode}>
            {wait > 0 ? `Send again (in ${wait} s)` : 'Send again'}
          </button>
          <button type='button' className={linkStyle} onClick={() => { setIsCodeSent(false); setError(undefined) }}>Other email</button>
        </div>
      </form>
    )
  }

  return (
    <form onSubmit={submit(sendCode)} className='flex flex-col gap-3 text-sm'>
      <p>Find your wallets on another device. Optional.</p>
      <label htmlFor='accountEmail' className='text-base'>Email</label>
      <input id='accountEmail' className={inputClassName} type='email' autoComplete='email' required value={email} onChange={e => setEmail(e.target.value)} />
      {error && <Alert>{error}</Alert>}
      <ActionButton text='Email me a code' disabled={isBusy} />
      <p className='text-grayTxt'>Exchange keys stay in this browser. <PrivacyLink /></p>
    </form>
  )
}

const Question = ({ question, onAnswer, onLater }: { question: NonNullable<AccountSync['question']>; onAnswer: (answer: SyncAnswer) => void; onLater: () => void }) =>
  question.step === 'ask-save'
    ? <div className='flex flex-col gap-3 text-sm'>
      <p>Save {describe(question.browser)} to your account?</p>
      <ActionButton text='Save to my account' callback={() => onAnswer('browser')} />
      <ActionButton text='Not now' variant='secondary' callback={onLater} />
    </div>
    : <div className='flex flex-col gap-3 text-sm'>
      <p>Your account and this browser hold different lists.</p>
      <p className='text-grayTxt'>Account: {describe(question.account)}<br />Here: {describe(question.browser)}</p>
      <ActionButton text='Merge both' callback={() => onAnswer('merge')} />
      <ActionButton text="Use the account's" variant='secondary' callback={() => onAnswer('account')} />
      <ActionButton text="Use this browser's" variant='secondary' callback={() => onAnswer('browser')} />
      <button type='button' className={linkStyle} onClick={() => SettingsService.downloadSettingsToFile()}>Export this browser&apos;s portfolio first</button>
    </div>

const Manage = ({ account, onClose }: { account: AccountSync; onClose: () => void }) => {
  const [removeFromBrowser, setRemoveFromBrowser] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [error, setError] = useState<string>()
  const previous = account.previous()

  const signOut = async () => {
    try {
      await account.signOut(removeFromBrowser)
      onClose()
    } catch {
      setError('Could not sign out. Try again later.')
    }
  }

  const deleteAccount = async () => {
    try {
      await account.deleteAccount()
      onClose()
    } catch (failure) {
      setError(failure instanceof AccountError && failure.code === 'sign-in-again'
        ? 'For your safety: sign out, sign in again with a new code, then delete.'
        : 'Could not delete the account. Try again later.')
    }
  }

  return (
    <div className='flex flex-col gap-3 text-sm'>
      <p className='break-words'>Signed in as {account.user?.email}</p>
      {/* While a question is pending, nothing is saved yet, and the error is shown under the question. */}
      {!account.question && (account.error
        ? <Alert>{account.error}</Alert>
        : <p className='text-grayTxt'>Your wallets and manual positions are saved in your account. Exchange keys stay in this browser: a new device asks for them again.</p>)}
      <a href='/api/account/export' download className={linkStyle}>Export my account data</a>
      {previous && <button type='button' className={`text-left ${linkStyle}`} onClick={() => SettingsService.downloadSettingsToFile(previous)}>
        Export the portfolio this browser had before
      </button>}
      <label className='flex gap-2 pt-2'>
        <input type='checkbox' checked={removeFromBrowser} onChange={e => setRemoveFromBrowser(e.target.checked)} />
        Also remove the wallets and manual positions from this browser
      </label>
      <ActionButton text='Sign out' variant='secondary' callback={signOut} />
      {isDeleting
        ? <>
          <p>This deletes the account and what is saved in it. This browser keeps its own data.</p>
          <ActionButton text='Yes, delete my account' callback={deleteAccount} />
          <button type='button' className={linkStyle} onClick={() => setIsDeleting(false)}>Keep my account</button>
        </>
        : <button type='button' className={`pt-2 ${linkStyle}`} onClick={() => setIsDeleting(true)}>Delete my account</button>}
      {error && <Alert>{error}</Alert>}
      <p><PrivacyLink /></p>
    </div>
  )
}

const AccountDialog = ({ account, onClose }: { account: AccountSync; onClose: () => void }) => {
  const { user, question } = account
  const title = account.unavailable ? 'Account' : !user ? 'Sign in' : question?.step === 'ask-conflict' ? 'Two lists' : question ? 'Save to your account' : 'Account'
  return (
    <Modal title={title} onClose={onClose}>
      {account.unavailable
        ? <Alert>{UNAVAILABLE_MESSAGE}</Alert>
        : !user
        ? <SignIn onSignedIn={account.signedIn} />
        : <>
          {/* A question left unanswered must not hide the account: sign out, export and delete stay below it. */}
          {question && <>
            <Question question={question} onAnswer={account.answer} onLater={onClose} />
            {account.error && <Alert>{account.error}</Alert>}
            <hr className='my-4 opacity-20' />
          </>}
          <Manage account={account} onClose={onClose} />
        </>}
    </Modal>
  )
}

export default AccountDialog
