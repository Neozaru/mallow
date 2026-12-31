import Link from "next/link";
import { DashboardIcon, ExploreIcon, SwapIcon } from "./MenuIcons"
import styles from './BottomBar.module.css'

const BottomBar = ({ page }) => {
  return (
    <div className={styles.bottomBarContainer} data-testid="bottom-bar">
      <Link href="/dashboard" passHref aria-label="Dashboard" aria-current={page === 'dashboard' ? 'page' : undefined} className={styles.bottomBarLink}>
        <div className={page === 'dashboard' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <span className={styles.bottomBarIcon}><DashboardIcon /></span>
          <span className={styles.bottomBarName}>Dashboard</span>
        </div>
      </Link>
      <Link href="/explore" passHref aria-label="Explore" aria-current={page === 'explore' ? 'page' : undefined} className={styles.bottomBarLink}>
        <div className={page === 'explore' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <span className={styles.bottomBarIcon}><ExploreIcon /></span>
          <span className={styles.bottomBarName}>Explore</span>
        </div>
      </Link>
      <Link href="/swap" passHref aria-label="Zap (beta)" aria-current={page === 'swap' ? 'page' : undefined} className={styles.bottomBarLink}>
        <div className={page === 'swap' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <span className={styles.bottomBarIcon}><SwapIcon /></span>
          <span className={styles.bottomBarName}>Zap (beta)</span>
        </div>
      </Link>
    </div>
  );
};

export default BottomBar;
