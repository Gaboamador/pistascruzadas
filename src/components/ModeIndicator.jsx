import { FiGlobe, FiWifi } from 'react-icons/fi';
import { getRuntime } from '@/services/serviceRuntime';
import styles from './ModeIndicator.module.scss';
export default function ModeIndicator() {
  const { mode, native } = getRuntime();
  if (!native && mode === 'online') return null;
  const local = mode !== 'online';
  const Icon = local ? FiWifi : FiGlobe;
  return <div className={styles.container}><span className={`${styles.indicator} ${local ? styles.local : styles.online}`}><Icon aria-hidden="true"/> Modo {local ? 'local' : 'online'}</span></div>;
}
