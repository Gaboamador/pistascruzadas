// Shared by the diagnostic host panel and by the actual HTTP guest page.
// No game rules are implemented here: every operation goes to localProtocol.
const VERSION = 1;
const TOKEN_KEY = 'pistas-local-diagnostic-token';
const CODE_KEY = 'pistas-local-diagnostic-table';
const REQUEST_TIMEOUT = 12000;

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createDiagnosticClient({ sendText, onChange = () => {}, onLog = () => {}, onIdentity = () => {}, onCode = () => {}, idFactory = randomId, timeout = REQUEST_TIMEOUT, initialCode = '' }) {
  let state = { connected: false, uid: null, recovered: false, tableCode: initialCode, snapshot: null, ownJoinRequest: null, pendingJoinRequests: [], revision: -1, latency: null };
  const pending = new Map();
  const pings = new Map();
  let lastRequest = null;
  const update = patch => { state = { ...state, ...patch }; onChange(state); };
  function rejectPending(reason) {
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(new Error(reason)); }
    pending.clear(); pings.clear();
  }
  function disconnect(reason = 'Conexión interrumpida.') {
    rejectPending(reason);
    update({ connected: false, latency: null });
  }
  function reset() {
    disconnect(); lastRequest = null;
    update({ uid: null, recovered: false, tableCode: '', snapshot: null, ownJoinRequest: null, pendingJoinRequests: [], revision: -1 });
    onCode('');
  }
  function send(message) { return Promise.resolve().then(() => sendText(JSON.stringify(message))); }
  function subscribe(tableCode) {
    if (!/^[A-Z0-9]{1,32}$/.test(tableCode)) throw new Error('Código inválido.');
    if (state.tableCode !== tableCode) update({ tableCode, snapshot: null, ownJoinRequest: null, pendingJoinRequests: [], revision: -1 });
    onCode(tableCode);
    return send({ type: 'subscribe', tableCode });
  }
  function receive(text) {
    let message;
    try { message = JSON.parse(text); } catch { onLog('ERROR: JSON inválido.'); return null; }
    if (!message || typeof message !== 'object') return null;
    switch (message.type) {
      case 'welcome': {
        const newIdentity = state.uid !== null && state.uid !== message.uid;
        if (newIdentity) reset();
        update({ connected: true, uid: message.uid, recovered: Boolean(message.recovered) });
        onIdentity(message);
        onLog(message.recovered ? 'Identidad recuperada.' : 'Identidad asignada.');
        // Server restores subscriptions on reconnect; explicitly restore the
        // saved table as well for a fresh browser page with the same token.
        if (state.tableCode) subscribe(state.tableCode).catch(error => onLog(error.message));
        break;
      }
      case 'snapshot':
        if (message.tableCode !== state.tableCode || message.revision < state.revision) break;
        update({ snapshot: message.snapshot, ownJoinRequest: message.ownJoinRequest, pendingJoinRequests: message.pendingJoinRequests || [], revision: message.revision });
        break;
      case 'response':
      case 'error': {
        const operation = pending.get(message.id);
        if (operation) {
          pending.delete(message.id); clearTimeout(operation.timer);
          if (message.type === 'response' && message.ok) operation.resolve(message);
          else operation.reject(new Error(message.error?.message || message.message || 'Error de protocolo.'));
        } else if (message.type === 'error') onLog(`ERROR: ${message.code}: ${message.message}`);
        break;
      }
      case 'pong': {
        const sent = pings.get(message.id);
        if (sent !== undefined) { pings.delete(message.id); update({ latency: Math.round(performance.now() - sent) }); }
        break;
      }
      case 'replaced': disconnect('Sesión abierta en otra conexión.'); onLog('Sesión reemplazada por otra conexión.'); break;
      default: onLog('Mensaje de diagnóstico desconocido.');
    }
    return message;
  }
  function execute(message) {
    if (!state.connected) return Promise.reject(new Error('No hay conexión autenticada.'));
    if (pending.has(message.id)) return Promise.reject(new Error('La operación todavía está pendiente.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(message.id);
        reject(new Error('Confirmación no recibida. Podés reenviar la última operación con el mismo ID.'));
      }, timeout);
      pending.set(message.id, { resolve, reject, timer });
      send(message).catch(error => {
        const entry = pending.get(message.id);
        if (entry) { pending.delete(message.id); clearTimeout(entry.timer); entry.reject(error); }
      });
    });
  }
  function request(operation, args = {}) {
    lastRequest = { type: 'request', id: idFactory(), operation, args: JSON.parse(JSON.stringify(args)) };
    return execute(lastRequest);
  }
  function retryLast() {
    if (!lastRequest) return Promise.reject(new Error('Todavía no hay operaciones para reenviar.'));
    return execute(lastRequest);
  }
  function ping() {
    const id = idFactory();
    pings.set(id, performance.now());
    if (pings.size > 8) pings.delete(pings.keys().next().value);
    return send({ type: 'ping', id });
  }
  return Object.freeze({ receive, request, retryLast, subscribe, ping, disconnect, reset, getState: () => state, getLastRequest: () => lastRequest });
}

// Transport used by guest browsers. No native APIs, Firebase, or secure-context
// only randomUUID() are needed over HTTP. Identity survives F5 in the same tab.
export function createGuestTransport({ client, log, onStatus, locationObject = location, storage = sessionStorage }) {
  let socket, reconnectTimer, heartbeat, handshakeTimer, lastPong, stopped = false;
  const read = key => { try { return storage.getItem(key) || ''; } catch { return ''; } };
  const write = (key, value) => { try { if (value) storage.setItem(key, value); else storage.removeItem(key); } catch { log('No se pudo conservar la sesión en el navegador.'); } };
  let token = read(TOKEN_KEY);
  function clearTimers() { clearTimeout(reconnectTimer); clearTimeout(handshakeTimer); clearInterval(heartbeat); }
  function sendText(text) {
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('WebSocket no conectado.');
    socket.send(text);
  }
  function connect() {
    if (stopped) return;
    clearTimers();
    onStatus('Conectando…');
    const current = new WebSocket(`${locationObject.protocol === 'https:' ? 'wss:' : 'ws:'}//${locationObject.host}/ws`);
    socket = current;
    handshakeTimer = setTimeout(() => current.close(), 12000);
    current.onopen = () => {
      if (socket !== current) return;
      sendText(JSON.stringify({ type: 'hello', version: VERSION, token }));
    };
    current.onmessage = event => {
      if (socket !== current) return;
      const message = client.receive(event.data);
      if (!message) return;
      if (message.type === 'welcome') {
        clearTimeout(handshakeTimer); token = message.token; write(TOKEN_KEY, token);
        lastPong = Date.now(); onStatus('Conectado');
        heartbeat = setInterval(() => {
          if (Date.now() - lastPong > 30000) { current.close(); return; }
          client.ping().catch(() => current.close());
        }, 10000);
        client.ping().catch(() => current.close());
      } else if (message.type === 'pong') lastPong = Date.now();
      else if (message.type === 'replaced') { stopped = true; current.close(); }
      else if (message.type === 'error' && message.code === 'invalid-token') {
        stopped = true; onStatus('Sesión caducada.'); current.close();
      }
    };
    current.onclose = () => {
      if (socket !== current) return;
      clearTimers(); client.disconnect();
      onStatus(stopped ? 'Desconectado · sesión cerrada' : 'Desconectado · reintentando');
      log('WebSocket cerrado.');
      if (!stopped) reconnectTimer = setTimeout(connect, 2000);
    };
    current.onerror = () => log('Error de WebSocket.');
  }
  return {
    connect, sendText,
    simulateDisconnect: () => socket?.close(),
    saveCode: code => write(CODE_KEY, code),
    resetIdentity() { stopped = true; clearTimers(); const old = socket; socket = null; old?.close(); token = ''; write(TOKEN_KEY, ''); write(CODE_KEY, ''); client.reset(); stopped = false; connect(); },
    dispose() { stopped = true; clearTimers(); const old = socket; socket = null; old?.close(); client.disconnect(); },
  };
}

export function savedGuestCode(storage = sessionStorage) {
  try { return storage.getItem(CODE_KEY) || ''; } catch { return ''; }
}

export function mountDiagnosticPanel(root, { host, native = null, onExit = null }) {
  root.innerHTML = `<main class="diag"><header><small>PISTAS CRUZADAS · ETAPA 3D</small><h1>Diagnóstico ${host ? 'del anfitrión' : 'del invitado'}</h1><p>Motor JavaScript real · WebView aislado · HTTP + WebSocket</p></header>
  <section><h2>Infraestructura</h2><p id="connection">Sin iniciar</p><div data-host><p id="network"></p><button data-action="start">Iniciar motor y hotspot</button><button data-action="refresh">Actualizar IP</button><button data-action="stop">Detener todo</button></div><div data-guest><button data-action="disconnect">Simular desconexión</button><button data-action="reset">Nueva identidad (sólo diagnóstico)</button></div><button data-action="ping">Medir latencia</button><p id="identity">Identidad: —</p><p id="latency">Latencia: —</p></section>
  <section><h2>Mesa</h2><label>Nombre<input id="nickname" maxlength="20" value="${host ? 'Anfitrión' : 'Invitado'}"></label><label>Código de mesa<input id="code" maxlength="6" autocomplete="off" autocapitalize="characters" ${host ? 'readonly' : ''}></label><button data-host data-action="create">Crear mesa 3 × 3</button><button data-guest data-action="join">Unirse / solicitar ingreso</button><button data-host data-action="prepare">Preparar e iniciar</button><p id="table">Mesa: —</p><p id="players">Jugadores: —</p><p id="board">Tablero: —</p></section>
  <section><h2>Coordenada privada</h2><div id="coordinate" class="coord">—</div><label>Pista de prueba<input id="clue" maxlength="40" value="pista de prueba"></label><button data-action="correct">Acertaron</button><button data-action="failed">Fallaron</button><button data-action="retry">Reenviar última operación (mismo ID)</button><p id="private">Pistas falladas propias: —</p><p id="revision">Revisión: —</p></section>
  <section data-host><h2>Administración</h2><select id="requests" aria-label="Solicitud pendiente"></select><button data-action="approve">Aprobar solicitud</button><button data-action="reject">Rechazar solicitud</button><button data-action="finish">Finalizar partida</button><button data-action="restart">Jugar otra partida</button><button data-action="delete">Cerrar mesa</button></section>
  <section data-guest><h2>Participación</h2><p id="join-request">Solicitud: —</p><button data-action="leave">Abandonar mesa</button></section>
  <section><h2>Registro de diagnóstico</h2><textarea id="logs" readonly rows="10" aria-label="Registro"></textarea><button data-action="clear">Limpiar registro</button><details><summary>Snapshot recibido (sólo información propia y pública)</summary><pre id="snapshot"></pre></details></section><button data-host data-action="exit">Volver al menú de prueba</button></main>`;
  const $ = id => root.querySelector(`#${id}`);
  const buttons = [...root.querySelectorAll('button[data-action]')];
  root.querySelectorAll(host ? '[data-guest]' : '[data-host]').forEach(el => { el.hidden = true; });
  let infrastructure = { active: false, busy: false };
  let busy = false, status = 'Sin iniciar', guestTransport = null, disposed = false, bound = !host, binding = host;
  const logs = [];
  function log(text) {
    logs.push(`[${new Date().toLocaleTimeString()}] ${text}`);
    if (logs.length > 120) logs.shift();
    $('logs').value = logs.join('\n'); $('logs').scrollTop = $('logs').scrollHeight;
  }
  function render() {
    if (disposed) return;
    const s = client.getState(), snapshot = s.snapshot, table = snapshot?.table;
    const connected = s.connected && (!host || infrastructure.active);
    $('connection').textContent = host ? `${status}${infrastructure.bridgeVerified ? ' · Puente JS OK' : ''}` : status;
    $('identity').textContent = `Identidad: ${s.uid || '—'}${s.recovered ? ' (recuperada)' : ''}`;
    $('latency').textContent = `Latencia: ${s.latency === null ? '—' : `${s.latency} ms`}`;
    if (host) $('network').textContent = infrastructure.active ? `Red: ${infrastructure.ssid}\nContraseña: ${infrastructure.password}\n${(infrastructure.addresses || []).map(item => `${item.interface}: ${item.url}`).join('\n') || 'Actualizá IP.'}` : '';
    if (host || (!$('code').value && s.tableCode)) $('code').value = s.tableCode;
    $('table').textContent = `Mesa: ${table ? `${table.code} · ${table.status} · ${table.gridSize}×${table.gridSize}` : '—'}`;
    $('players').textContent = `Jugadores: ${snapshot?.players?.map(p => `${p.nickname} (${p.status})`).join(', ') || '—'}`;
    const board = snapshot?.board || snapshot?.setup;
    $('board').textContent = `Tablero: ${board ? [...board.columnWords, ...board.rowWords].join(' · ') : '—'}${snapshot?.board ? ` · acertadas: ${snapshot.board.revealedCoordinates.length}` : ''}`;
    $('coordinate').textContent = snapshot?.participant?.currentCoordinate || '—';
    $('private').textContent = `Pistas falladas propias: ${snapshot?.participant?.failedCoordinates?.map(item => `${item.coordinate}: ${item.clue}`).join(', ') || '—'}`;
    $('revision').textContent = `Revisión: ${s.revision < 0 ? '—' : s.revision}`;
    $('snapshot').textContent = JSON.stringify(snapshot, null, 2);
    $('join-request').textContent = `Solicitud: ${s.ownJoinRequest?.status || '—'}`;
    const selection = $('requests').value;
    $('requests').replaceChildren(...(s.pendingJoinRequests.length ? s.pendingJoinRequests.map(request => {
      const option = document.createElement('option'); option.value = request.uid; option.textContent = `${request.nickname} · ${request.type}`; return option;
    }) : [new Option('Sin solicitudes', '')]));
    if (s.pendingJoinRequests.some(request => request.uid === selection)) $('requests').value = selection;
    const playing = table?.status === 'playing', finished = table?.status === 'finished', lobby = table?.status === 'lobby';
    const allowed = {
      start: bound && !infrastructure.active && !infrastructure.busy, refresh: infrastructure.active, stop: infrastructure.active || infrastructure.busy,
      exit: !binding && !infrastructure.busy, disconnect: connected, reset: !host,
      ping: connected, create: connected && !table, join: connected, prepare: connected && lobby,
      correct: connected && playing && Boolean(snapshot.participant.currentCoordinate), failed: connected && playing && Boolean(snapshot.participant.currentCoordinate),
      retry: connected && Boolean(client.getLastRequest()), approve: connected && playing && s.pendingJoinRequests.length > 0, reject: connected && playing && s.pendingJoinRequests.length > 0,
      finish: connected && playing, restart: connected && finished, delete: connected && (lobby || finished), leave: connected && Boolean(table), clear: true,
    };
    for (const button of buttons) button.disabled = busy || !allowed[button.dataset.action];
  }
  const client = createDiagnosticClient({
    sendText: text => host ? native.sendText(text) : guestTransport.sendText(text),
    onChange: render, onLog: log, onCode: code => { if (!host) guestTransport?.saveCode(code); },
    initialCode: host ? '' : savedGuestCode(),
  });
  const actions = {
    async start() {
      client.reset(); status = 'Iniciando motor…'; render();
      infrastructure = await native.start(); status = 'Servidor activo'; render();
    },
    async refresh() { infrastructure = await native.refresh(); },
    async stop() { infrastructure = await native.stop(); client.reset(); status = 'Detenido'; },
    async exit() { if (infrastructure.active || infrastructure.busy) await actions.stop(); await dispose(); onExit?.(); },
    disconnect() { guestTransport.simulateDisconnect(); },
    reset() { $('code').value = ''; guestTransport.resetIdentity(); },
    ping: () => client.ping(),
    async create() {
      const response = await request('createTable', { nickname: $('nickname').value, gridSize: 3 }, false);
      await client.subscribe(response.result.tableCode);
    },
    async join() {
      const tableCode = $('code').value.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(tableCode)) throw new Error('Ingresá el código de seis caracteres.');
      await request('joinTable', { tableCode, nickname: $('nickname').value }, false);
      await client.subscribe(tableCode);
    },
    async prepare() { await request('ensureBoardPreparation', { gridSize: 3 }); await request('startGame'); },
    correct: () => resolve('correct'), failed: () => resolve('failed'),
    async retry() { const before = client.getState().revision; const response = await client.retryLast(); log(`Reenvío confirmado. Revisión de respuesta: ${response.revision}; estado previo: ${before}.`); },
    approve: () => request('approveJoinRequest', { requestUid: $('requests').value }),
    reject: () => request('rejectJoinRequest', { requestUid: $('requests').value }),
    finish: () => request('finishGame'), restart: () => request('restartTable'), delete: () => request('deleteTable'), leave: () => request('leaveTable'),
    clear() { logs.length = 0; $('logs').value = ''; },
  };
  async function request(operation, args = {}, includeCode = true) {
    const response = await client.request(operation, includeCode ? { tableCode: client.getState().tableCode, ...args } : args);
    log(`${operation}: OK · revisión ${response.revision}`);
    return response;
  }
  function resolve(result) {
    return request('resolveCurrentCoordinate', { expectedCoordinate: client.getState().snapshot?.participant?.currentCoordinate, result, clue: $('clue').value });
  }
  for (const button of buttons) button.addEventListener('click', async () => {
    if (busy) return;
    busy = true; render();
    try { await actions[button.dataset.action](); }
    catch (error) {
      log(`ERROR: ${error.message || error}`);
      if (host) { try { infrastructure = await native.refresh(); status = infrastructure.active ? 'Servidor activo' : 'Detenido o no disponible'; } catch { /* keep previous status */ } }
    } finally { busy = false; render(); }
  });
  async function dispose() {
    disposed = true; client.disconnect();
    if (host) await native.dispose(); else guestTransport.dispose();
  }
  if (host) {
    native.bind({ message: text => client.receive(text), log, stopped: reason => { infrastructure = { active: false, busy: false }; client.reset(); status = 'Detenido'; log(reason); render(); } }).then(async () => {
      infrastructure = await native.refresh();
      bound = true; binding = false;
      status = infrastructure.active ? 'Sesión previa activa; detenela antes de iniciar otra.' : 'Listo para iniciar';
      render();
    }).catch(error => { binding = false; status = 'Plugin no disponible'; log(`ERROR preparando el plugin: ${error.message}`); render(); });
  } else {
    guestTransport = createGuestTransport({ client, log, onStatus: value => { status = value; render(); } });
    $('code').value = client.getState().tableCode;
    guestTransport.connect();
    addEventListener('pagehide', () => guestTransport.dispose(), { once: true });
  }
  render();
  return { client, dispose };
}
