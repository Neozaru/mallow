import BottomBar from './BottomBar'
import Sidebar from './Sidebar'
import React, { Suspense } from 'react'
import styles from './Layout.module.css'
import LoadingSpinner from './LoadingSpinner'
import CountVisit from './CountVisit'

interface LayoutProps {
  children: React.ReactNode;
  page: 'dashboard' | 'explore' | 'swap' | 'privacy'
}

const Layout: React.FC<LayoutProps> = ({ children, page }) => (
  <div className={styles.layoutContainer}>
    {/* Reading the privacy page, to opt out for example, is not counted. */}
    {page !== 'privacy' && <CountVisit />}
    <Sidebar page={page} />
    <div className={styles.content}>
      <Suspense fallback={<LoadingSpinner/>}>
        {children}
      </Suspense>
    </div>
    <BottomBar page={page} />
  </div>
);

export default Layout;
