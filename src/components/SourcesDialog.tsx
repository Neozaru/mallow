"use client";

import { useState } from 'react';
import { useAccount, useDisconnect } from 'wagmi';
import { useFeatures } from '@/hooks/useFeatures';
import SettingsService, { ExchangeId, EXCHANGES, Settings } from '@/lib/settingsService';
import EthereumAddress from './EthereumAddress';
import Modal from './Modal';
import ActionButton from './ActionButton';

const smallButton = 'rounded border border-[#B89F7D] px-2 py-1 text-sm cursor-pointer hover:border-primary'

type SourcesDialogProps = {
  settings: Settings;
  onClose: () => void;
  onAdd: () => void;
  onReplace: (exchange: ExchangeId) => void;
  /** Called after each change, with the exchanges whose keys changed. */
  onChange: (exchanges?: ExchangeId[]) => void;
}

const Section = ({ title, children }: { title: string; children: React.ReactNode[] }) => children.length === 0 ? null : (
  <section className='pb-4'>
    <h3 className='pb-1 font-bold'>{title}</h3>
    <ul className='flex flex-col gap-2'>{children}</ul>
  </section>
)

const Source = ({ children, actions }: { children: React.ReactNode; actions: React.ReactNode }) => (
  <li data-testid='source' className='flex items-center justify-between gap-2'>
    <span className='min-w-0 break-words'>{children}</span>
    <span className='flex flex-none gap-2'>{actions}</span>
  </li>
)

/** What the portfolio is made of. Saved keys are never shown. */
const SourcesDialog = ({ settings, onClose, onAdd, onReplace, onChange }: SourcesDialogProps) => {
  const [importError, setImportError] = useState<string>()
  const { address: connectedAddress } = useAccount()
  const { disconnect } = useDisconnect()
  const { remoteSettings } = useFeatures()

  const importFile = async (input: HTMLInputElement) => {
    try {
      await SettingsService.loadSettingsFromFile(input.files?.[0])
      setImportError(undefined)
      onChange(EXCHANGES.map(exchange => exchange.id))
    } catch {
      // Not the error itself: a JSON parse error quotes the file, keys included.
      setImportError('Could not import this file: it is not a mallow export.')
    }
    input.value = '' // so that the same file can be chosen again
  }

  return (
    <Modal title='Watchlist'onClose={onClose}>
      <div className='pb-4'>
        <ActionButton text='+ Add' callback={onAdd} />
      </div>
      <p className='pb-4 text-sm text-grayTxt'>
        {remoteSettings ? 'Wallets and manual positions are saved on mallow\'s server, API keys stay in this browser.' : 'Saved only in this browser.'}
        {' '}Export to keep a copy: the file holds your exchange keys.
      </p>

      <Section title='Wallets'>
        {settings.onChainAccounts.map(({ address }) =>
          <Source key={address} actions={
            <button type='button' className={smallButton} aria-label={`Remove wallet ${address}`} onClick={() => { SettingsService.removeWallet(address); onChange() }}>Remove</button>
          }>
            <EthereumAddress address={address} enableCopy />
          </Source>)}
      </Section>

      <Section title='Exchanges'>
        {EXCHANGES.filter(({ id }) => SettingsService.hasExchange(id, settings)).map(({ id, name }) =>
          <Source key={id} actions={<>
            <button type='button' className={smallButton} aria-label={`Replace ${name} keys`} onClick={() => onReplace(id)}>Replace</button>
            <button type='button' className={smallButton} aria-label={`Remove ${name}`} onClick={() => { SettingsService.removeExchange(id); onChange([id]) }}>Remove</button>
          </>}>
            {name}
          </Source>)}
      </Section>

      <Section title='Manual positions'>
        {settings.manualPositions.map(({ id, symbol, balanceUsd, apy }) =>
          <Source key={id} actions={
            <button type='button' className={smallButton} aria-label={`Remove ${symbol}`} onClick={() => { SettingsService.removeManualPosition(id); onChange() }}>Remove</button>
          }>
            {symbol} · ${balanceUsd.toLocaleString('en-US')} · {(apy * 100).toFixed(2)} % APY
          </Source>)}
      </Section>

      {/* Saved or not: connecting and saving are two things. */}
      {connectedAddress && <section className='pb-4'>
        <h3 className='pb-1 font-bold'>Connected wallet</h3>
        <div className='flex items-center justify-between gap-2'>
          <EthereumAddress address={connectedAddress} enableCopy />
          <button type='button' className={smallButton} onClick={() => disconnect()}>Disconnect</button>
        </div>
        <p className='pt-1 text-sm text-grayTxt'>Disconnecting removes nothing from your portfolio.</p>
      </section>}

      <div className='flex gap-2 pt-2'>
        <label className={smallButton}>
          📥 Import
          <input className='sr-only' type='file' accept='.json' onChange={e => importFile(e.target)} />
        </label>
        <button type='button' className={smallButton} onClick={() => SettingsService.downloadSettingsToFile()}>📤 Export JSON</button>
      </div>
      {importError && <p role='alert' className='pt-2 text-sm text-error'>{importError}</p>}
    </Modal>
  )
}

export default SourcesDialog
