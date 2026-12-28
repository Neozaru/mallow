"use client";

import { useEffect } from 'react';
import { createPortal } from 'react-dom';

// Not a <dialog>.showModal(): its top layer would cover the wallet connection window.
const Modal = ({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) => {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return createPortal(
    <div className='fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4' onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role='dialog' aria-modal='true' aria-label={title} className='w-full max-w-md max-h-full overflow-y-auto rounded-lg bg-widgetBg p-5 text-white'>
        <div className='flex items-center justify-between pb-4'>
          <h2 className='text-2xl font-bold'>{title}</h2>
          <button type='button' aria-label='Close' className='px-2 text-2xl cursor-pointer' onClick={onClose}>×</button>
        </div>
        {children}
      </div>
    </div>
  , document.body)
}

export default Modal
