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
import { FiEye } from 'react-icons/fi';
import SettingsService, { ExchangeId, EXCHANGES, Settings } from '@/lib/settingsService';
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
import Modal from './Modal';
import { DashboardLoading } from './PageLoading';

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

/**
 * `?check` asks for the cursor in the address field, once: it leaves the URL, so that a refresh opens at the top of the
 * page instead of scrolling down to the field again.
 */
function useCheckRequest() {
  const searchParams = useSearchParams()
  const [isRequested] = useState(() => !!searchParams?.has('check'))
  useEffect(() => {
    if (isRequested) window.history.replaceState(null, '', window.location.pathname)
  }, [isRequested])
  return isRequested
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
  onSources: () => void;
  checkAnother: CheckAnotherProps;
}

const PortfolioView = ({ settings, onSources, checkAnother }: PortfolioViewProps) => {
  const isMobile = useIsMobile()
  const [isLoaded, setIsLoaded] = useState(false)
  const accountAddresses = useMemo(() => settings.onChainAccounts.map(account => account.address), [settings])

  const currency = useDisplayCurrency()
  // Small to look at, but 44px high to tap.
  const sourcesButton = <button type='button' className='group flex min-h-11 flex-none cursor-pointer items-center' onClick={onSources}>
    <span className='flex items-center gap-1.5 rounded border border-[#B89F7D] px-2 py-1 text-sm group-hover:border-primary'>
      <FiEye aria-hidden className='size-4 flex-none text-white' />
      Watchlist ({SettingsService.countSources(settings)})
    </span>
  </button>

  return <>
    <DashboardTabs accountAddresses={accountAddresses} currency={currency} sourcesButton={sourcesButton} displayAccounts={!isMobile}>
      <AllBalances currency={currency} accountAddresses={accountAddresses} manualPositions={settings.manualPositions} enableExchanges={true} displayAccounts={!isMobile} onLoaded={setIsLoaded} sourcesButton={sourcesButton} />
    </DashboardTabs>
    <CheckAnother {...checkAnother} isLoaded={isLoaded} />
  </>
}

type WelcomeProps = {
  checkAnother: CheckAnotherProps;
  onImport: () => void;
}

const Welcome = ({ checkAnother: { onCheck, isRequested }, onImport }: WelcomeProps) => {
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
      </div>
    </div>
  )
}

type Dialog = { type: 'add' } | { type: 'sources' } | { type: 'replace'; exchange: ExchangeId }

function DashboardComponent() {
  const params = useParams<{ address?: string }>()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { disconnect } = useDisconnect()
  const connected = useSettledAccount()
  const isCheckRequested = useCheckRequest()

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
  const showSources = useCallback(() => setDialog({ type: 'sources' }), [])

  const reload = useCallback((changedExchanges: ExchangeId[] = []) => {
    // Balances are cached per exchange, not per key: forget what was read with the old ones.
    changedExchanges.forEach(id => queryClient.removeQueries({ queryKey: [id], exact: true }))
    setSettings(SettingsService.getSettings())
  }, [queryClient])

  // The browser's copy was lost or old, and the server's one took its place (ADR 0024).
  useEffect(() => {
    const unsubscribe = SettingsService.subscribe(fromServer => { if (fromServer) reload() })
    reload() // it may have done so between the first render and now, with no one told
    return unsubscribe
  }, [reload])

  const onSaved = useCallback((exchange?: ExchangeId) => {
    reload(exchange ? [exchange] : [])
    closeDialog()
  }, [reload, closeDialog])

  // "+ Add" is in the Watchlist dialog: that is where it leads back.
  const onAdded = useCallback((exchange?: ExchangeId) => {
    reload(exchange ? [exchange] : [])
    showSources()
  }, [reload, showSources])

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
      return <PortfolioView settings={settings} onSources={showSources} checkAnother={checkAnother} />
    }
    if (!connected) return <LoadingSpinner/>
    if (connected.address) {
      // This view takes the place of the first visit, so it takes its address field when one is asked for.
      return walletView(connected.address, { stopLabel: 'Disconnect', onStop: () => disconnect(), checkAnother: isCheckRequested ? checkAnother : undefined })
    }
    return <Welcome checkAnother={checkAnother} onImport={showSources} />
  }

  const replaced = dialog?.type === 'replace' ? EXCHANGES.find(exchange => exchange.id === dialog.exchange) : undefined

  return (
    <span key="dashboard">
      {view()}
      {dialog?.type === 'add' && <AddDialog onClose={showSources} onSaved={onAdded} />}
      {dialog?.type === 'sources' && <SourcesDialog settings={settings} onClose={closeDialog} onChange={reload}
        onAdd={() => setDialog({ type: 'add' })} onReplace={exchange => setDialog({ type: 'replace', exchange })} />}
      {replaced && <Modal title={`Replace ${replaced.name} keys`} onClose={closeDialog}>
        <ExchangeForm exchange={replaced} onSaved={onSaved} />
      </Modal>}
    </span>)
}

// TODO: Make non-styled-component CSS to enable display before hydration
export default dynamic(() => Promise.resolve(DashboardComponent), {
  ssr: false,
  loading: () => <DashboardLoading />,
})
