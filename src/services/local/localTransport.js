import { createLocalServiceAdapter } from './localServiceAdapter.js';

export function isGuestOrigin(loc) {
  return loc.protocol === 'http:' && loc.port === '8080' && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(loc.hostname);
}
export function wifiPayload(ssid, password) {
  const escape = text => String(text).replace(/[\\;,:"]/g, '\\$&');
  return `WIFI:T:WPA;S:${escape(ssid)};P:${escape(password)};;`;
}
export function invitationUrl(base, code) {
  return new URL(`/unirse?code=${encodeURIComponent(code)}`, base).href;
}
export async function startHostTransport(plugin, log = () => {}) {
  const adapter = createLocalServiceAdapter({ sendText: text => plugin.hostSend({ text }) });
  const handles = [];
  const logs = [];
  let starting = true;
  const record = message => {
    logs.push(`[${new Date().toLocaleTimeString()}] ${message}`);
    if (logs.length > 100) logs.shift();
    if (starting) log(message);
  };
  async function dispose() {
    adapter.dispose();
    await Promise.allSettled(handles.splice(0).map(h => h.remove()));
  }
  try {
    handles.push(await plugin.addListener('hostMessage', e => adapter.receive(e.text)));
    handles.push(await plugin.addListener('serverLog', e => record(e.message)));
    handles.push(await plugin.addListener('hotspotStopped', e => { adapter.disconnect(); record(e.reason); }));
    const old = await plugin.getStatus();
    if (old.active || old.busy) await plugin.stop();
    const status = await plugin.start();
    await adapter.services.waitForAuthenticatedUser();
    starting = false;
    return { adapter, status, plugin, getLogs: () => [...logs], async stop() { await plugin.stop(); await dispose(); } };
  } catch (e) { try { await plugin.stop(); } catch {} await dispose(); throw e; }
}
export function startGuestTransport({ loc = location, storage = sessionStorage, Socket = WebSocket, onError = () => {}, onProgress = () => {} } = {}) {
  const key = 'pistas-local-session-v1';
  let token = '', socket, stopped = false, retry, heartbeat, handshake, lastPong;
  let attempt = 0, authenticated = false;
  const startedAt = Date.now();
  const progress = message => onProgress(`${Math.round((Date.now() - startedAt) / 1000)} s · ${message}`);
  try { token = storage.getItem(key) || ''; } catch {}
  const adapter = createLocalServiceAdapter({ sendText(text) {
    if (!socket || socket.readyState !== 1) throw new Error('Sin conexión local.');
    socket.send(text);
  } });
  function clear() { clearTimeout(retry); clearTimeout(handshake); clearInterval(heartbeat); }
  function connect() {
    if (stopped) return;
    clear();
    progress(`Abriendo WebSocket (intento ${++attempt})…`);
    const current = new Socket(`ws://${loc.host}/ws`); socket = current;
    handshake = setTimeout(() => { progress('Sin confirmación del servidor; reintentando…'); current.close(); }, 12000);
    current.onopen = () => { if (socket === current && !stopped) { progress('WebSocket abierto; esperando identidad…'); current.send(JSON.stringify({type:'hello',version:1,token})); } };
    current.onmessage = e => {
      if (socket !== current || stopped) return;
      let msg; try { msg = JSON.parse(e.data); } catch { return; }
      adapter.receive(e.data);
      if (msg?.type === 'welcome') {
        clearTimeout(handshake); clearInterval(heartbeat); token = msg.token; authenticated = true;
        progress('Identidad confirmada por el anfitrión.');
        try { storage.setItem(key, token); } catch {}
        lastPong = Date.now();
        heartbeat = setInterval(() => {
          if (Date.now() - lastPong > 30000) { current.close(); return; }
          try { current.send(JSON.stringify({type:'ping',id:'heartbeat'})); } catch { current.close(); }
        }, 10000);
      } else if (msg?.type === 'pong') lastPong = Date.now();
      else if (msg?.type === 'replaced' || (msg?.type === 'error' && msg.code === 'invalid-token')) {
        if (msg.code === 'invalid-token') {
          try { storage.removeItem(key); } catch {}
          // A new invitation at the same IP can belong to a different server.
          // Only recover automatically before the UI has acquired an identity.
          if (!authenticated && token) {
            token = '';
            progress('La sesión anterior terminó; iniciando una nueva.');
            try { current.send(JSON.stringify({type:'hello',version:1,token:''})); } catch { current.close(); }
            return;
          }
        }
        stopped = true; clear();
        onError('La sesión local terminó o fue reemplazada. Volvé a abrir el enlace de invitación.');
        current.close();
      }
    };
    current.onclose = () => { if (socket !== current) return; clear(); adapter.disconnect(); if (!stopped) { progress('Conexión cerrada; reintentando…'); retry = setTimeout(connect, 2000); } };
    current.onerror = () => { if (socket === current && !stopped) progress('Error al abrir o mantener WebSocket.'); };
  }
  connect();
  return { adapter, stop() { stopped = true; clear(); socket?.close(); adapter.dispose(); } };
}
