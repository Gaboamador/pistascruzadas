import { useEffect, useRef, useState } from 'react';
import { getRuntime } from '@/services/serviceRuntime';
import { FiRepeat } from 'react-icons/fi';
import { Link, useLocation } from 'react-router';

import styles from '@/pages/HomePage.module.scss';

function HomePage() {
  const runtime = getRuntime();
  const location = useLocation();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const exiting = useRef(false);
  async function exitMode() {
    if (exiting.current) return;
    exiting.current = true;
    setBusy(true);
    try { if (runtime.mode === 'host') await runtime.transport.stop(); window.location.replace('/'); }
    catch (e) { setError(e.message || String(e)); setBusy(false); exiting.current = false; }
  }
  useEffect(() => {
    if (runtime.mode === 'host' && location.state?.tableClosed) exitMode();
  }, [location.state]);
  return (
    <main className={styles.page}>
      <section className={styles.intro}>
        <p className={styles.eyebrow}>Pistas Cruzadas</p>

        <h1 className={styles.title}>¿Cómo querés empezar?</h1>

        <p className={styles.description}>
          {runtime.mode === 'host' ? 'Creá una mesa local e invitá a tus amigos.' : runtime.mode === 'guest' ? 'Ingresá a la mesa local del anfitrión.' : 'Creá una nueva mesa o ingresá a una partida preparada por otra persona.'}
        </p>

        <div className={styles.actions}>
          {runtime.mode !== 'guest' && <Link to="/crear-mesa" className="button button--primary">
            Crear mesa
          </Link>}

          {runtime.mode !== 'host' && <Link to="/unirse" className="button button--secondary">
            Unirse a una mesa
          </Link>}
          {runtime.native && <button type="button" disabled={busy} className={styles.changeMode} onClick={exitMode}><FiRepeat aria-hidden="true"/> Cambiar 
          modalidad</button>}
          {error && <p role="alert">{error}</p>}
        </div>
      </section>
    </main>
  );
}

export default HomePage;