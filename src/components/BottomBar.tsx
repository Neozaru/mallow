import Link from "next/link";
import { DashboardIcon, ExploreIcon, PrivacyIcon, SwapIcon } from "./MenuIcons"
import styles from './BottomBar.module.css'

const BottomBar = ({ page }) => {
  return (
    <div className={styles.bottomBarContainer}>
      <Link href="/dashboard" passHref aria-label="Dashboard">
        <div className={page === 'dashboard' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <DashboardIcon />
        </div>
      </Link>
      <Link href="/explore" passHref aria-label="Explore">
        <div className={page === 'explore' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <ExploreIcon />
        </div>
      </Link>
      <Link href="/swap" passHref aria-label="Zap (beta)">
        <div className={page === 'swap' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <SwapIcon />
        </div>
      </Link>
      <Link href="/privacy" passHref aria-label="Privacy" className={styles.privacyLink}>
        <div className={page === 'privacy' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <PrivacyIcon />
        </div>
      </Link>
    </div>
  );
};

export default BottomBar;
