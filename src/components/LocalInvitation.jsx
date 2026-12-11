import { FiUserPlus } from 'react-icons/fi';
import { useEffect, useState } from 'react';
import { getRuntime } from '@/services/serviceRuntime';
import { wifiPayload, invitationUrl } from '@/services/local/localTransport';
import styles from './LocalInvitation.module.scss';

function Qr({ text, label, plugin }) {
  const [qr, setQr] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    let active = true; setQr(null); setError('');
    plugin.generateQr({text}).then(value => { if (active) setQr(value); }, e => { if (active) setError(e.message || String(e)); });
    return () => { active = false; };
  }, [plugin,text]);
  return error ? <p role="alert">{error}</p> : qr ? <svg className={styles.qr} role="img" aria-label={label} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges"><rect width={qr.size} height={qr.size} fill="white"/><path d={qr.path} fill="black"/></svg> : <p>Generando QR…</p>;
}
export default function LocalInvitation({ tableCode }) {
  const { transport } = getRuntime();
  const [logs,setLogs] = useState([]);
  const [open,setOpen] = useState(false), [status,setStatus] = useState(transport.status), [selected,setSelected] = useState(''), [error,setError] = useState('');
  async function refresh() { try { setStatus(await transport.plugin.getStatus()); setError(''); } catch(e) { setError(e.message || String(e)); } }
  const addresses = status.addresses || [];
  const preferred = addresses.find(a => /^(ap|softap|swlan)/i.test(a.interface)) || addresses.find(a => /^wlan/i.test(a.interface)) || addresses[0];
  const base = addresses.find(a=>a.url===selected)?.url || preferred?.url;
  const url = base ? invitationUrl(base, tableCode) : '';
  return <div className={styles.invitation}>
    <button type="button" className="button button--secondary" onClick={() => {setOpen(v=>!v); if (!open) refresh();}} aria-expanded={open}><FiUserPlus aria-hidden="true"/>{open?'Ocultar invitación':'Invitar jugadores'}</button>
    {open && <div className={styles.panel}>
      <h2>Invitá a tus amigos</h2>
      <h3>1. Conectarse al Wi-Fi</h3>
      {status.ssid && status.password && <Qr text={wifiPayload(status.ssid,status.password)} label="QR de conexión Wi-Fi" plugin={transport.plugin}/>}
      <p>Red: <strong>{status.ssid}</strong></p><p>Contraseña: <strong>{status.password}</strong></p>
      <h3>2. Ingresar a la mesa</h3>
      <p>Escaneá este código una vez conectado a la red local. Si el celular avisa que no hay internet, elegí permanecer conectado a esta red antes de escanear el segundo QR.</p>
      {addresses.length > 1 && <label>Dirección de red <select value={base || ''} onChange={e=>setSelected(e.target.value)}>{addresses.map(a=><option key={a.url} value={a.url}>{a.interface}: {a.url}</option>)}</select></label>}
      {url && <><Qr text={url} label="QR de acceso a la mesa" plugin={transport.plugin}/><p className={styles.url}>{url}</p></>}
      {!url && <p>No se detectó una dirección local.</p>}
      <button type="button" className="button button--secondary" onClick={refresh}>Actualizar direcciones</button>
      <details style={{width:'100%'}}>
        <summary>Diagnóstico de conexiones</summary>
        <button type="button" className="button button--secondary" onClick={() => setLogs(transport.getLogs())}>Actualizar registro</button>
        <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',textAlign:'left',maxHeight:'15rem',overflow:'auto',userSelect:'text'}}>{logs.join('\n') || 'Presioná Actualizar registro.'}</pre>
      </details>
      {error && <p role="alert">{error}</p>}
    </div>}
  </div>;
}
