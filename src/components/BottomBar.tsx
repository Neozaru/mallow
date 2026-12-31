import Link from "next/link";
import { DashboardIcon, ExploreIcon, SwapIcon } from "./MenuIcons"
import styles from './BottomBar.module.css'

const TABS = [
  { id: 'dashboard', name: 'Dashboard', Icon: DashboardIcon },
  { id: 'explore', name: 'Explore', Icon: ExploreIcon },
  { id: 'swap', name: 'Zap (beta)', Icon: SwapIcon },
]

type BottomBarProps = {
  /** The page on screen. */
  page: string | null;
  /** The tab shown as current: the tapped one, without waiting for its page. */
  highlighted: string | null;
  onNavigate: (page: string) => void;
}

const BottomBar = ({ page, highlighted, onNavigate }: BottomBarProps) => (
  <div className={styles.bottomBarContainer} data-testid="bottom-bar">
    {TABS.map(({ id, name, Icon }) => (
      <Link key={id} href={`/${id}`} onNavigate={() => onNavigate(id)} aria-label={name}
        aria-current={page === id ? 'page' : undefined} className={styles.bottomBarLink}>
        <div className={`${styles.bottomBarItem} ${highlighted === id ? styles.bottomBarItemCurrent : styles.bottomBarItemDefault}`}>
          <span className={styles.bottomBarIcon}><Icon /></span>
          <span className={styles.bottomBarName}>{name}</span>
        </div>
      </Link>
    ))}
  </div>
);

export default BottomBar;
