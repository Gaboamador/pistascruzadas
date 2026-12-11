import styles from '@/pages/HomePage.module.scss';
import modeStyles from './ModeMenu.module.scss';
import { createRoot } from 'react-dom/client';
import { useState, useRef } from 'react';
import { FiGlobe, FiWifi, FiChevronRight } from 'react-icons/fi';
import AppBackground from './AppBackground';

function ModeMenu({ select }) {
  const [busy,setBusy] = useState(false), [status,setStatus] = useState(''), [error,setError] = useState(''), [logs,setLogs] = useState([]);
  const lock = useRef(false);
  async function choose(mode) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setLogs([]); setStatus('Iniciando…');
    try { await select(mode, msg => setLogs(old => [...old.slice(-49),msg])); }
    catch (e) { setError(e.message || String(e)); setStatus(''); setBusy(false); lock.current = false; }
  }
  return <><AppBackground/><main className={styles.page}><section className={styles.intro}>
    <img className={modeStyles.logo} src="/icons/icon-192.png" alt=""/>
    <p className={styles.eyebrow}>Pistas Cruzadas</p><h1 className={styles.title}>¿Cómo querés jugar?</h1>
    <p className={styles.description}>Elegí la modalidad de juego.</p>
    <div className={styles.actions}>
      <button type="button" disabled={busy} className={`${modeStyles.option} ${modeStyles.online}`} onClick={()=>choose('online')}><FiGlobe aria-hidden="true"/><span><strong>Online</strong><small>Jugá por internet</small></span><FiChevronRight aria-hidden="true"/></button>
      <button type="button" disabled={busy} className={`${modeStyles.option} ${modeStyles.local}`} onClick={()=>choose('host')}><FiWifi aria-hidden="true"/><span><strong>Local</strong><small>Jugá sin depender de internet</small></span><FiChevronRight aria-hidden="true"/></button>
      {status && <p role="status">{status}</p>}{error && <><p role="alert">{error}</p><details><summary>Detalles del error</summary><pre className={modeStyles.log}>{logs.join('\n')}</pre></details></>}
    </div>
  </section></main></>;
}
export function mountModeMenu(root, select) {
  const reactRoot = createRoot(root);
  reactRoot.render(<ModeMenu select={(mode,log)=>select(mode,log,()=>reactRoot.unmount())}/>);
}
