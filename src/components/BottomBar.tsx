import Link from "next/link";
import { DashboardIcon, ExploreIcon, SwapIcon } from "./MenuIcons"
import styles from './BottomBar.module.css'

const BottomBar = ({ page }) => {
  return (
    <div className={styles.bottomBarContainer} data-testid="bottom-bar">
      <Link href="/dashboard" passHref aria-label="Dashboard" className={styles.bottomBarLink}>
        <div className={page === 'dashboard' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <DashboardIcon />
          <span className={styles.bottomBarName}>Dashboard</span>
        </div>
      </Link>
      <Link href="/explore" passHref aria-label="Explore" className={styles.bottomBarLink}>
        <div className={page === 'explore' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <ExploreIcon />
          <span className={styles.bottomBarName}>Explore</span>
        </div>
      </Link>
      <Link href="/swap" passHref aria-label="Zap (beta)" className={styles.bottomBarLink}>
        <div className={page === 'swap' ? `${styles.bottomBarItem} ${styles.bottomBarItemCurrent}` : `${styles.bottomBarItem} ${styles.bottomBarItemDefault}`}>
          <SwapIcon />
          <span className={styles.bottomBarName}>Zap (beta)</span>
        </div>
      </Link>
    </div>
  );
};

export default BottomBar;
