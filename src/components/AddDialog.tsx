"use client";

import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { FaUniversity, FaWallet } from 'react-icons/fa';
import SettingsService, { Exchange, ExchangeId, EXCHANGES } from '@/lib/settingsService';
import ActionButton, { linkStyle } from './ActionButton';
import AddressForm, { inputClassName } from './AddressForm';
import Modal from './Modal';

/** Called once something is saved, with the exchange whose keys changed. */
type OnSaved = (exchange?: ExchangeId) => void

const WalletStep = ({ onSaved }: { onSaved: OnSaved }) => {
  const { address: connectedAddress } = useAccount()
  const { openConnectModal } = useConnectModal()
  const [saveOnConnect, setSaveOnConnect] = useState(false)
  const [isDuplicate, setIsDuplicate] = useState(false)

  const save = (address: EvmAddressInternal) => {
    if (SettingsService.hasWallet(address)) {
      setIsDuplicate(true)
      return
    }
    SettingsService.addWallet(address)
    onSaved()
  }

  useEffect(() => {
    if (saveOnConnect && connectedAddress) {
      SettingsService.addWallet(connectedAddress)
      onSaved()
    }
  }, [saveOnConnect, connectedAddress, onSaved])

  return (
    <div className='flex flex-col gap-4'>
      {connectedAddress
        ? <ActionButton text={`Add connected wallet ${connectedAddress.slice(0, 5)}...${connectedAddress.slice(-4)}`} callback={() => save(connectedAddress)} />
        : <ActionButton text='Connect wallet' callback={() => { setSaveOnConnect(true); openConnectModal?.() }} />}
      <div className='text-center text-sm text-grayTxt'>or</div>
      <AddressForm label='Wallet address' button='Add' onAddress={save} />
      {isDuplicate && <p role='alert' className='text-sm text-error'>This wallet is already in your portfolio.</p>}
    </div>
  )
}

/** Empty fields, also to replace keys: saved keys are never shown. */
export const ExchangeForm = ({ exchange, onSaved }: { exchange: Exchange; onSaved: OnSaved }) => {
  const [values, setValues] = useState<Record<string, string>>({})

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    SettingsService.setExchangeKeys(Object.fromEntries(exchange.fields.map(({ key, multiline }) =>
      [key, multiline ? values[key] : values[key].trim()])))
    onSaved(exchange.id)
  }

  return (
    <form onSubmit={submit} className='flex flex-col gap-3 text-sm'>
      {exchange.fields.map(({ key, label, multiline }) => {
        const props = {
          id: key,
          className: inputClassName,
          required: true,
          autoComplete: 'off',
          spellCheck: false,
          value: values[key] ?? '',
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues({ ...values, [key]: e.target.value }),
        }
        return (
          <div key={key}>
            <label htmlFor={key} className='block pb-1 text-base'>{label}</label>
            {multiline ? <textarea rows={3} {...props} /> : <input type='text' {...props} />}
          </div>
        )
      })}
      <p className='text-grayTxt'>Keys are saved only in this browser.</p>
      <ActionButton text='Save' />
    </form>
  )
}

const ExchangeStep = ({ onSaved }: { onSaved: OnSaved }) => {
  const [exchange, setExchange] = useState<Exchange>()

  if (exchange) {
    return <ExchangeForm exchange={exchange} onSaved={onSaved} />
  }
  return (
    <div className='flex flex-col gap-2'>
      {EXCHANGES.map(option => {
        const isAdded = SettingsService.hasExchange(option.id)
        return <ActionButton
          key={option.id}
          text={isAdded ? `${option.name} · Already added` : option.name}
          disabled={isAdded}
          callback={() => setExchange(option)}
        />
      })}
    </div>
  )
}

const ManualStep = ({ onSaved }: { onSaved: OnSaved }) => {
  const [name, setName] = useState('')
  const [usd, setUsd] = useState('')
  const [apy, setApy] = useState('')

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    SettingsService.addManualPosition({ name: name.trim(), usd: Number(usd), apy: Number(apy) })
    onSaved()
  }

  return (
    <form onSubmit={submit} className='flex flex-col gap-3 text-sm'>
      <div>
        <label htmlFor='manualName' className='block pb-1 text-base'>Name</label>
        <input id='manualName' className={inputClassName} type='text' required value={name} onChange={e => setName(e.target.value)} />
      </div>
      <div>
        <label htmlFor='manualUsd' className='block pb-1 text-base'>Value (USD)</label>
        <input id='manualUsd' className={inputClassName} type='number' step='any' min='0' required value={usd} onChange={e => setUsd(e.target.value)} />
      </div>
      <div>
        <label htmlFor='manualApy' className='block pb-1 text-base'>APY (0.09 = 9 %)</label>
        <input id='manualApy' className={inputClassName} type='number' step='any' min='0' required value={apy} onChange={e => setApy(e.target.value)} />
        {apy !== '' && <p className='pt-1 text-grayTxt'>{(Number(apy) * 100).toFixed(2)} % APY</p>}
      </div>
      <ActionButton text='Save' />
    </form>
  )
}

const steps = {
  wallet: { label: 'Wallet', icon: <FaWallet />, Step: WalletStep },
  exchange: { label: 'Exchange', icon: <FaUniversity />, Step: ExchangeStep },
  manual: { label: 'Manual position', Step: ManualStep },
}

const AddDialog = ({ onClose, onSaved }: { onClose: () => void; onSaved: OnSaved }) => {
  const [step, setStep] = useState<keyof typeof steps>()
  const Step = step && steps[step].Step

  return (
    <Modal title={step ? `Add: ${steps[step].label.toLowerCase()}` : 'Add to my portfolio'} onClose={onClose}>
      {Step ? <Step onSaved={onSaved} />
        : <div className='flex flex-col gap-2'>
          {Object.entries(steps).map(([key, option]) => {
            const select = () => setStep(key as keyof typeof steps)
            return 'icon' in option
              ? <ActionButton key={key} text={option.label} icon={option.icon} callback={select} />
              : <button key={key} type='button' className={`pt-2 ${linkStyle}`} onClick={select}>{option.label}</button>
          })}
        </div>}
    </Modal>
  )
}

export default AddDialog
