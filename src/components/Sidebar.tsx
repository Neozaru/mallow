import Link from 'next/link'
import { DashboardIcon, ExploreIcon, SwapIcon } from './MenuIcons'
import styles from './Sidebar.module.css'

type SidebarProps = {
  /** The entry shown as current: the clicked one, without waiting for its page. */
  highlighted: string | null;
  onNavigate: (page: string) => void;
}

const Sidebar = ({ highlighted, onNavigate }: SidebarProps) => {
  return (
    <div className={styles.sidebarContainer}>
      <Link href="/" passHref>
        <img src="/mallowLogoWhiteTransparentBgWithText.svg" alt="MALLOW" className={styles.logo} />
      </Link>
      <ul className={styles.sidebarList}>
        <Link href="/dashboard" passHref onNavigate={() => onNavigate('dashboard')}>
          <li className={styles.sidebarItem} style={{ backgroundColor: highlighted === 'dashboard' ? '#8d54b2' : 'transparent', fontWeight: highlighted === 'dashboard' ? 'bold' : 'normal' }}>
            <span className={styles.icon}><DashboardIcon /></span>
            Dashboard
          </li>
        </Link>
        <Link href="/explore" passHref onNavigate={() => onNavigate('explore')}>
          <li className={styles.sidebarItem} style={{ backgroundColor: highlighted === 'explore' ? '#8d54b2' : 'transparent', fontWeight: highlighted === 'explore' ? 'bold' : 'normal' }}>
            <span className={styles.icon}><ExploreIcon /></span>
            Explore
          </li>
        </Link>
        <Link href="/swap" passHref onNavigate={() => onNavigate('swap')}>
          <li className={styles.sidebarItem} style={{ backgroundColor: highlighted === 'swap' ? '#8d54b2' : 'transparent', fontWeight: highlighted === 'swap' ? 'bold' : 'normal' }}>
            <span className={styles.icon}><SwapIcon /></span>
            Zap (beta)
          </li>
        </Link>
      </ul>
    </div>
  );
};

export default Sidebar;
