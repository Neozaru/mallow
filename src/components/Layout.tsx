'use client';

import BottomBar from './BottomBar'
import Sidebar from './Sidebar'
import React, { useEffect, useState } from 'react'
import { usePathname, useSelectedLayoutSegment } from 'next/navigation'
import styles from './Layout.module.css'

/** How long a tapped page may take before the browser loads it the normal way. */
const NAVIGATION_TIMEOUT_MS = 5000

/**
 * The menu entry shown as current: the tapped one at once, without waiting for its page. A safety net: a page that
 * hasn't come after a few seconds, whatever holds it, is loaded in full.
 */
function useMenuNavigation() {
  const pathname = usePathname()
  const page = useSelectedLayoutSegment()
  // A plain state, not part of the navigation's transition: a stuck navigation can't hold it.
  const [target, setTarget] = useState<string>()

  // Another page came instead: this tap is over.
  useEffect(() => setTarget(current => current === pathname ? current : undefined), [pathname])

  useEffect(() => {
    if (!target) return
    const timer = setTimeout(() => {
      setTarget(undefined)
      // The URL may have changed while only the placeholders of `loading.tsx` came.
      const isThere = window.location.pathname === target && !document.querySelector('[data-route-loading]')
      if (!isThere) window.location.assign(target)
    }, NAVIGATION_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [target])

  // A tap on the page on screen cancels the one before; on a page still coming, it keeps its deadline.
  const onNavigate = (id: string) => {
    const href = `/${id}`
    setTarget(current => href !== pathname || current === href ? href : undefined)
  }

  return { page, highlighted: target && target !== pathname ? target.slice(1) : page, onNavigate }
}

/** Around every page, from the root layout: the menus stay in place while the page changes, so no tap on them is lost. */
const Layout = ({ children }: { children: React.ReactNode }) => {
  const { page, highlighted, onNavigate } = useMenuNavigation()

  return (
    <div className={styles.layoutContainer}>
      <Sidebar highlighted={highlighted} onNavigate={onNavigate} />
      {/* No Suspense here: it would show in place of the pages' `loading.tsx` in the server's HTML. */}
      <div className={styles.content}>{children}</div>
      <BottomBar page={page} highlighted={highlighted} onNavigate={onNavigate} />
    </div>
  );
};

export default Layout;
