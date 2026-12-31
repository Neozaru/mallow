'use client';

import BottomBar from './BottomBar'
import Sidebar from './Sidebar'
import React, { startTransition, useOptimistic } from 'react'
import { useSelectedLayoutSegment } from 'next/navigation'
import styles from './Layout.module.css'

/** Around every page, from the root layout: the menus stay in place while the page changes, so no tap on them is lost. */
const Layout = ({ children }: { children: React.ReactNode }) => {
  const page = useSelectedLayoutSegment()
  // The tapped entry, until its navigation ends. React then goes back to the page on screen, however it ended.
  const [highlighted, setHighlighted] = useOptimistic(page)
  const onNavigate = (target: string) => startTransition(() => setHighlighted(target))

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
