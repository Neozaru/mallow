"use client";

import AllBalances from '@/components/AllBalances';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAccount, useDisconnect } from 'wagmi';
import { useQueryClient } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { FaEye, FaSave } from 'react-icons/fa';
import SettingsService, { ExchangeId, EXCHANGES, Settings, SETTINGS_EVENT } from '@/lib/settingsService';
import useAccountSync from '@/hooks/useAccountSync';
import { isWalletAddress } from '@/lib/walletAddress';
import EthereumAddress from './EthereumAddress';
import LoadingSpinner from './LoadingSpinner';
import DashboardTabs from './DashboardTabs';
import useDisplayCurrency from '@/hooks/useDisplayCurrency';
import MallowLogo from './MallowLogo';
import ActionButton, { linkStyle } from './ActionButton';
import AddressForm from './AddressForm';
import AddDialog, { ExchangeForm } from './AddDialog';
import SourcesDialog from './SourcesDialog';
import AccountDialog from './AccountDialog';
import Modal from './Modal';

const mobileScreenWidthBreakPoint = 768

function useIsMobile() {
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return width < mobileScreenWidthBreakPoint
}

/** The connected wallet (none: `{}`), `undefined` while wagmi doesn't know yet. */
function useSettledAccount() {
  const { address, status } = useAccount()
  const [account, setAccount] = useState<{ address?: EvmAddressInternal }>()
  useEffect(() => {
    if (status === 'connected') setAccount({ address })
    else if (status === 'disconnected') setAccount({})
  }, [address, status])
  return account
}

const Actions = ({ children }: { children: React.ReactNode }) => (
  <div className='flex gap-2 px-2 pb-4'>{children}</div>
)

type CheckAnotherProps = {
  onCheck: (address: WalletAddress) => void;
  /** "Watch another address" led here: the field takes the cursor. */
  isRequested: boolean;
}

/** The field under the positions. It takes the cursor once they are there, else they would push it off the screen. */
const CheckAnother = ({ onCheck, isRequested, isLoaded }: CheckAnotherProps & { isLoaded: boolean }) => (
  <div className='px-2 py-6'>
    <AddressForm label='Check another address without saving it' button='Check' onAddress={onCheck} focus={isRequested && isLoaded} />
  </div>
)

type WalletViewProps = {
  address: WalletAddress;
  isSaved: boolean;
  onSave: () => void;
  stopLabel: string;
  stopIcon?: React.ReactNode;
  onStop: () => void;
  checkAnother?: CheckAnotherProps;
}

/** One wallet, saved or not. It never changes the portfolio by itself. */
const WalletView = ({ address, isSaved, onSave, stopLabel, stopIcon, onStop, checkAnother }: WalletViewProps) => {
  const accountAddresses = useMemo(() => [address], [address])
  const [isLoaded, setIsLoaded] = useState(false)
  const currency = useDisplayCurrency()
  const title = <>
    <EthereumAddress address={address} enableCopy />
    {!isSaved && <span className='rounded border border-grayTxt px-2'>not saved</span>}
  </>
  const actions = <Actions>
    {isSaved
      ? <Link href='/dashboard' className='w-full p-2.5 text-center underline'>← My portfolio</Link>
      : <ActionButton text='Save to my portfolio' icon={<FaSave />} callback={onSave} />}
    <ActionButton text={stopLabel} icon={stopIcon} variant='secondary' callback={onStop} />
  </Actions>
  return <>
    <DashboardTabs key={address} accountAddresses={accountAddresses} currency={currency} title={title} actions={actions}>
      <AllBalances currency={currency} accountAddresses={accountAddresses} onLoaded={setIsLoaded} title={title} actions={actions} />
    </DashboardTabs>
    {checkAnother && <CheckAnother {...checkAnother} isLoaded={isLoaded} />}
  </>
}

type PortfolioViewProps = {
  settings: Settings;
  onAdd: () => void;
  onSources: () => void;
  /** Unset: no accounts on this server. */
  accountButton?: { text: string; onClick: () => void };
  checkAnother: CheckAnotherProps;
}

const PortfolioView = ({ settings, onAdd, onSources, accountButton, checkAnother }: PortfolioViewProps) => {
  const isMobile = useIsMobile()
  const [isLoaded, setIsLoaded] = useState(false)
  const accountAddresses = useMemo(() => settings.onChainAccounts.map(account => account.address), [settings])

  const currency = useDisplayCurrency()
  const actions = <Actions>
    <ActionButton text='+ Add' callback={onAdd} />
    <ActionButton text={`Sources (${SettingsService.countSources(settings)})`} variant='secondary' callback={onSources} />
    {accountButton && <ActionButton text={accountButton.text} variant='secondary' callback={accountButton.onClick} />}
  </Actions>

  return <>
    <DashboardTabs accountAddresses={accountAddresses} currency={currency} actions={actions}>
      <AllBalances currency={currency} accountAddresses={accountAddresses} manualPositions={settings.manualPositions} enableExchanges={true} displayAccounts={!isMobile} onLoaded={setIsLoaded} actions={actions} />
    </DashboardTabs>
    <CheckAnother {...checkAnother} isLoaded={isLoaded} />
  </>
}

type WelcomeProps = {
  checkAnother: CheckAnotherProps;
  onImport: () => void;
  accountLink?: React.ReactNode;
}

const Welcome = ({ checkAnother: { onCheck, isRequested }, onImport, accountLink }: WelcomeProps) => {
  const { openConnectModal } = useConnectModal()
  return (
    <div className='flex flex-col items-center gap-4 p-5 pt-10 text-center'>
      <div className='text-3xl'>Welcome to Mallow</div>
      <div className='pb-6'>
        <MallowLogo />
      </div>
      <div className='flex w-full max-w-md flex-col gap-4'>
        <ActionButton text='Connect wallet' callback={openConnectModal} />
        <div className='text-grayTxt'>or</div>
        <AddressForm label='Check any address' button='Check' onAddress={onCheck} focus={isRequested} />
        {/* Without it, an export would have no way in. */}
        <button type='button' className={`pt-4 ${linkStyle}`} onClick={onImport}>Import a saved portfolio</button>
        {accountLink}
      </div>
    </div>
  )
}

type Dialog = { type: 'add' } | { type: 'sources' } | { type: 'account' } | { type: 'replace'; exchange: ExchangeId }

function DashboardComponent() {
  const params = useParams<{ address?: string }>()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { disconnect } = useDisconnect()
  const connected = useSettledAccount()
  const isCheckRequested = !!useSearchParams()?.has('check')

  const urlAddress = params?.address
  const watchedAddress = isWalletAddress(urlAddress) ? urlAddress : undefined
  const isBadUrl = !!urlAddress && !watchedAddress

  // TODO: Could this be better done via middleware ?
  useEffect(() => {
    if (isBadUrl) router.replace('/dashboard')
  }, [isBadUrl, router])

  const [settings, setSettings] = useState(() => SettingsService.getSettings())
  const [dialog, setDialog] = useState<Dialog>()
  const closeDialog = useCallback(() => setDialog(undefined), [])

  const reload = useCallback((changedExchanges: ExchangeId[] = []) => {
    // Balances are cached per exchange, not per key: forget what was read with the old ones.
    changedExchanges.forEach(id => queryClient.removeQueries({ queryKey: [id], exact: true }))
    setSettings(SettingsService.getSettings())
  }, [queryClient])

  const onSaved = useCallback((exchange?: ExchangeId) => {
    reload(exchange ? [exchange] : [])
    closeDialog()
  }, [reload, closeDialog])

  // The account sync also changes the settings.
  useEffect(() => {
    const onChange = () => setSettings(SettingsService.getSettings())
    window.addEventListener(SETTINGS_EVENT, onChange)
    return () => window.removeEventListener(SETTINGS_EVENT, onChange)
  }, [])

  const account = useAccountSync()
  // A question about two lists opens by itself, once.
  const [dismissed, setDismissed] = useState<string>()
  const step = account.question?.step
  const isAccountOpen = account.enabled && (dialog?.type === 'account' || (!dialog && !!step && dismissed !== step))
  const closeAccount = useCallback(() => {
    setDismissed(step)
    closeDialog()
  }, [step, closeDialog])
  const accountButton = account.enabled ? {
    text: !account.user ? 'Sign in' : step || account.error ? 'Account (!)' : 'Account',
    onClick: () => setDialog({ type: 'account' }),
  } : undefined
  const accountLink = accountButton && <button type='button' className={linkStyle} onClick={accountButton.onClick}>
    {account.user ? accountButton.text : 'Sign in to find your saved wallets'}
  </button>

  const check = useCallback((address: WalletAddress) => router.push(`/dashboard/${address}`), [router])

  const save = (address: WalletAddress) => {
    SettingsService.addWallet(address)
    reload()
    if (watchedAddress) router.push('/dashboard')
  }

  type Stop = Pick<WalletViewProps, 'stopLabel' | 'stopIcon' | 'onStop' | 'checkAnother'>
  const walletView = (address: WalletAddress, stop: Stop) =>
    <WalletView address={address} isSaved={SettingsService.hasWallet(address, settings)} onSave={() => save(address)} {...stop} />

  const checkAnother = { onCheck: check, isRequested: isCheckRequested }

  const view = () => {
    if (watchedAddress) {
      return walletView(watchedAddress, { stopLabel: 'Watch another address', stopIcon: <FaEye />, onStop: () => router.push('/dashboard?check') })
    }
    if (isBadUrl) return <LoadingSpinner/>
    if (SettingsService.countSources(settings) > 0) {
      return <PortfolioView settings={settings} onAdd={() => setDialog({ type: 'add' })} onSources={() => setDialog({ type: 'sources' })} accountButton={accountButton} checkAnother={checkAnother} />
    }
    if (!connected) return <LoadingSpinner/>
    if (connected.address) {
      // This view takes the place of the first visit, so it takes its address field when one is asked for.
      const view = walletView(connected.address, { stopLabel: 'Disconnect', onStop: () => disconnect(), checkAnother: isCheckRequested ? checkAnother : undefined })
      return accountLink ? <>{view}<div className='pb-6 text-center'>{accountLink}</div></> : view
    }
    return <Welcome checkAnother={checkAnother} onImport={() => setDialog({ type: 'sources' })} accountLink={accountLink} />
  }

  const replaced = dialog?.type === 'replace' ? EXCHANGES.find(exchange => exchange.id === dialog.exchange) : undefined

  return (
    <span key="dashboard">
      {view()}
      {dialog?.type === 'add' && <AddDialog onClose={closeDialog} onSaved={onSaved} />}
      {dialog?.type === 'sources' && <SourcesDialog settings={settings} isSynced={!!account.user} onClose={closeDialog} onChange={reload} onReplace={exchange => setDialog({ type: 'replace', exchange })} />}
      {isAccountOpen && <AccountDialog account={account} onClose={closeAccount} />}
      {replaced && <Modal title={`Replace ${replaced.name} keys`} onClose={closeDialog}>
        <ExchangeForm exchange={replaced} onSaved={onSaved} />
      </Modal>}
    </span>)
}

// TODO: Make non-styled-component CSS to enable display before hydration
export default dynamic(() => Promise.resolve(DashboardComponent), {
  ssr: false,
})
