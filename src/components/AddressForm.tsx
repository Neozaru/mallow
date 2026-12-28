"use client";

import { useId, useState } from 'react';
import { isAddress } from 'viem';

export const inputClassName = 'w-full min-w-0 rounded border border-[#ccc] bg-[rgb(48,16,99)] p-2.5 text-sm text-white'

const isWalletAddress = (value: string): value is EvmAddressInternal => isAddress(value, { strict: false })

type AddressFormProps = {
  label: string;
  button: string;
  onAddress: (address: EvmAddressInternal) => void;
}

/** An address field and its button. */
const AddressForm = ({ label, button, onAddress }: AddressFormProps) => {
  const [value, setValue] = useState('')
  const [isInvalid, setIsInvalid] = useState(false)
  const id = useId()

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const address = value.trim()
    if (!isWalletAddress(address)) {
      setIsInvalid(true)
      return
    }
    onAddress(address)
  }

  return (
    <form onSubmit={submit} className='w-full text-left text-sm'>
      <label htmlFor={id} className='block pb-1 text-base'>{label}</label>
      <div className='flex gap-2'>
        <input
          id={id}
          className={inputClassName}
          type='text'
          placeholder='0xabd...'
          autoComplete='off'
          spellCheck={false}
          value={value}
          onChange={e => { setValue(e.target.value); setIsInvalid(false) }}
        />
        <button type='submit' className='rounded bg-[#703e91] px-4 text-sm text-white cursor-pointer hover:bg-[#8d54b2]'>{button}</button>
      </div>
      {isInvalid && <p role='alert' className='text-error'>Not a wallet address.</p>}
    </form>
  )
}

export default AddressForm
