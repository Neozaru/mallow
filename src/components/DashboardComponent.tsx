"use client";

import AllBalances from '@/components/AllBalances';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAccount, useDisconnect } from 'wagmi';
import { useQueryClient } from '@tanstack/react-query';
import { isAddress } from 'viem';
import dynamic from 'next/dynamic';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import SettingsService, { ExchangeId, EXCHANGES, Settings } from '@/lib/settingsService';
import EthereumAddress from './EthereumAddress';
import LoadingSpinner from './LoadingSpinner';
import MallowLogo from './MallowLogo';
import ActionButton from './ActionButton';
import AddressForm from './AddressForm';
import AddDialog, { ExchangeForm } from './AddDialog';
import SourcesDialog from './SourcesDialog';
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

const Title = ({ children }: { children: React.ReactNode }) => (
  <h1 className='flex flex-wrap items-center gap-3 px-2 pt-4 pb-2 text-3xl font-bold'>{children}</h1>
)

const Actions = ({ children }: { children: React.ReactNode }) => (
  <div className='flex gap-2 px-2 pb-4'>{children}</div>
)

type WalletViewProps = {
  address: EvmAddressInternal;
  isSaved: boolean;
  onSave: () => void;
  stopLabel: string;
  onStop: () => void;
}

/** One wallet, saved or not. It never changes the portfolio by itself. */
const WalletView = ({ address, isSaved, onSave, stopLabel, onStop }: WalletViewProps) => {
  const accountAddresses = useMemo(() => [address], [address])
  return <>
    <Title>
      <EthereumAddress address={address} enableCopy />
      {!isSaved && <span className='rounded border border-grayTxt px-2 text-sm font-normal text-grayTxt'>not saved</span>}
    </Title>
    <AllBalances key={address} accountAddresses={accountAddresses} actions={
      <Actions>
        {isSaved
          ? <Link href='/dashboard' className='w-full p-2.5 text-center underline'>← My portfolio</Link>
          : <ActionButton text='Save to my portfolio' callback={onSave} />}
        <ActionButton text={stopLabel} variant='secondary' callback={onStop} />
      </Actions>
    } />
  </>
}

type PortfolioViewProps = {
  settings: Settings;
  onAdd: () => void;
  onSources: () => void;
  onCheck: (address: EvmAddressInternal) => void;
}

const PortfolioView = ({ settings, onAdd, onSources, onCheck }: PortfolioViewProps) => {
  const isMobile = useIsMobile()
  const accountAddresses = useMemo(() => settings.onChainAccounts.map(account => account.address), [settings])

  return <>
    <Title>My portfolio</Title>
    <AllBalances accountAddresses={accountAddresses} manualPositions={settings.manualPositions} enableExchanges={true} displayAccounts={!isMobile} actions={
      <Actions>
        <ActionButton text='+ Add' callback={onAdd} />
        <ActionButton text={`Sources (${SettingsService.countSources(settings)})`} variant='secondary' callback={onSources} />
      </Actions>
    } />
    <div className='px-2 py-6'>
      <AddressForm label='Check another address without saving it' button='Check' onAddress={onCheck} />
    </div>
  </>
}

const linkButton = 'text-sm text-grayTxt underline cursor-pointer'

type WelcomeProps = {
  onCheck: (address: EvmAddressInternal) => void;
  onAdd: () => void;
  onImport: () => void;
}

const Welcome = ({ onCheck, onAdd, onImport }: WelcomeProps) => {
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
        <AddressForm label='Check any address' button='Check' onAddress={onCheck} />
        {/* Without these, an exchange-only portfolio or an export would have no way in. */}
        <button type='button' className={`pt-4 ${linkButton}`} onClick={onAdd}>Add an exchange or a manual position</button>
        <button type='button' className={linkButton} onClick={onImport}>Import a saved portfolio</button>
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

  const urlAddress = params?.address
  const watchedAddress = urlAddress && isAddress(urlAddress, { strict: false }) ? urlAddress as EvmAddressInternal : undefined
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

  const check = useCallback((address: EvmAddressInternal) => router.push(`/dashboard/${address}`), [router])

  const save = (address: EvmAddressInternal) => {
    SettingsService.addWallet(address)
    reload()
    if (watchedAddress) router.push('/dashboard')
  }

  const walletView = (address: EvmAddressInternal, stopLabel: string, onStop: () => void) =>
    <WalletView address={address} isSaved={SettingsService.hasWallet(address, settings)} onSave={() => save(address)} stopLabel={stopLabel} onStop={onStop} />

  const view = () => {
    if (watchedAddress) return walletView(watchedAddress, 'Stop watching', () => router.push('/dashboard'))
    if (isBadUrl) return <LoadingSpinner/>
    if (SettingsService.countSources(settings) > 0) {
      return <PortfolioView settings={settings} onAdd={() => setDialog({ type: 'add' })} onSources={() => setDialog({ type: 'sources' })} onCheck={check} />
    }
    if (!connected) return <LoadingSpinner/>
    if (connected.address) return walletView(connected.address, 'Disconnect', () => disconnect())
    return <Welcome onCheck={check} onAdd={() => setDialog({ type: 'add' })} onImport={() => setDialog({ type: 'sources' })} />
  }

  const replaced = dialog?.type === 'replace' ? EXCHANGES.find(exchange => exchange.id === dialog.exchange) : undefined

  return (
    <span key="dashboard">
      {view()}
      {dialog?.type === 'add' && <AddDialog onClose={closeDialog} onSaved={onSaved} />}
      {dialog?.type === 'sources' && <SourcesDialog settings={settings} onClose={closeDialog} onChange={reload} onReplace={exchange => setDialog({ type: 'replace', exchange })} />}
      {replaced && <Modal title={`Replace ${replaced.name} keys`} onClose={closeDialog}>
        <ExchangeForm exchange={replaced} onSaved={onSaved} />
      </Modal>}
    </span>)
}

// TODO: Make non-styled-component CSS to enable display before hydration
export default dynamic(() => Promise.resolve(DashboardComponent), {
  ssr: false,
})
