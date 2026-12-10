import { JoinTableError, JOIN_TABLE_ERROR_CODES, JOIN_TABLE_ENTRY_TYPES } from '../../domain/tableLifecycle.js';
import { COORDINATE_RESULT, normalizeClue } from '../../domain/coordinateResolution.js';
import { generateCoordinates } from '../../domain/gameSetup.js';
import { isValidBoardPreparation } from '../../domain/gameLifecycle.js';

const newId = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const copy = value => JSON.parse(JSON.stringify(value));
const withId = (value, id) => value ? { id, ...copy(value) } : null;
const validCode = code => typeof code === 'string' && /^[A-Z0-9]{1,32}$/.test(code);

// One adapter per authenticated transport. It never initializes Firebase.
// The transport owns the handshake, token persistence and reconnect policy.
export function createLocalServiceAdapter({ sendText, idFactory = newId, timeout = 30000 } = {}) {
  if (typeof sendText !== 'function') throw new TypeError('Falta el transporte local.');
  let user = null, connected = false, disposed = false, selectedCode = null, frame = null;
  const authListeners = new Set(), connectionListeners = new Set(), subscriptions = new Set(), pending = new Map();
  const authWaiters = new Set();
  function notify(set, value) { for (const listener of [...set]) listener(value); }
  function setConnected(value) {
    if (connected !== value) { connected = value; notify(connectionListeners, connected); }
  }
  function send(message) { return Promise.resolve().then(() => {
    if (!connected || disposed) throw new Error('No hay conexión con el anfitrión.');
    return sendText(JSON.stringify(message));
  }); }
  function finish(entry, error, result) {
    pending.delete(entry.message.id); clearTimeout(entry.timer);
    if (error) entry.reject(error); else entry.resolve(result);
  }
  function transmit(entry) {
    // A write failure may mean the request was delivered but its reply was lost.
    // Keep the same request ID until reconnect or the original deadline.
    send(entry.message).catch(() => {});
  }
  function select(code, force = false) {
    if (!validCode(code)) throw new Error('Código de mesa inválido.');
    if (selectedCode !== code) { selectedCode = code; frame = null; }
    else if (!force) return;
    if (connected) send({ type: 'subscribe', tableCode: code }).catch(() => {});
  }
  function deliver(subscription, current = frame) {
    if (disposed || !subscriptions.has(subscription) || !current || current.tableCode !== subscription.code) return;
    try { subscription.callback(subscription.project(current)); }
    catch (error) { subscription.onError?.(error); }
  }
  function subscribe(args, callbackName, project, privateUid = false) {
    const { tableCode, onError } = args;
    if (privateUid && args.uid !== user?.uid) {
      queueMicrotask(() => onError?.(new Error('Identidad local inválida.')));
      return () => {};
    }
    const sub = { code: tableCode, callback: args[callbackName], project, onError };
    subscriptions.add(sub);
    try { select(tableCode); }
    catch (error) { subscriptions.delete(sub); queueMicrotask(() => onError?.(error)); }
    queueMicrotask(() => deliver(sub));
    return () => subscriptions.delete(sub);
  }
  function receive(text) {
    if (disposed) return;
    let msg; try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'welcome') {
      if (msg.version !== 1 || typeof msg.uid !== 'string' || !msg.uid) return;
      const identityChanged = user && user.uid !== msg.uid;
      if (identityChanged) {
        for (const entry of [...pending.values()]) finish(entry, new Error('La sesión local cambió.'));
        frame = null;
      }
      if (!user || identityChanged) {
        // getIdToken is only a readiness barrier in the existing UI. No Firebase
        // credential is issued or exposed by the local adapter.
        user = Object.freeze({ uid: msg.uid, isAnonymous: true, getIdToken: async () => undefined });
        notify(authListeners, user);
      }
      setConnected(true);
      for (const waiter of [...authWaiters]) waiter.check();
      if (selectedCode) select(selectedCode, true);
      for (const entry of pending.values()) transmit(entry);
    } else if (msg.type === 'snapshot') {
      if (!connected || msg.tableCode !== selectedCode || !Number.isSafeInteger(msg.revision) || (frame && msg.revision < frame.revision)) return;
      frame = msg;
      for (const sub of [...subscriptions]) deliver(sub, msg);
    } else if (msg.type === 'response' || msg.type === 'error') {
      const entry = pending.get(msg.id);
      if (!entry) return;
      if (msg.type === 'response' && msg.ok) finish(entry, null, msg.result ?? undefined);
      else {
        const code = msg.error?.code || msg.code;
        const message = msg.error?.message || msg.message || 'No se pudo ejecutar la operación local.';
        const error = Object.values(JOIN_TABLE_ERROR_CODES).includes(code) ? new JoinTableError(code, message) : Object.assign(new Error(message), { code });
        finish(entry, error);
      }
    } else if (msg.type === 'replaced') {
      disconnect();
      for (const entry of [...pending.values()]) finish(entry, new Error('La sesión fue abierta en otra conexión.'));
    }
    return msg;
  }
  function disconnect() { setConnected(false); }
  function request(operation, args = {}) {
    if (!connected || !user || disposed) return Promise.reject(new Error('No hay conexión con el anfitrión.'));
    if ((args.uid !== undefined && args.uid !== user.uid) || (args.hostUid !== undefined && args.hostUid !== user.uid)) return Promise.reject(new Error('Identidad local inválida.'));
    const { uid, hostUid, ...payload } = args;
    const id = idFactory();
    if (pending.has(id)) return Promise.reject(new Error('Identificador de solicitud duplicado.'));
    return new Promise((resolve, reject) => {
      const entry = { message: { type: 'request', id, operation, args: copy(payload) }, resolve, reject };
      entry.timer = setTimeout(() => finish(entry, new Error('No se recibió confirmación del servidor. Verificá el estado de la partida antes de reintentar.')), timeout);
      pending.set(id, entry); transmit(entry);
    });
  }
  function waitForAuthenticatedUser(expectedUid) {
    if (disposed) return Promise.reject(new Error('El servicio local fue cerrado.'));
    if (connected && user) return expectedUid && expectedUid !== user.uid ? Promise.reject(new Error('La identidad local cambió.')) : Promise.resolve(user);
    return new Promise((resolve, reject) => {
      const waiter = { check() { if (connected && user) { cleanup(); if (expectedUid && expectedUid !== user.uid) reject(new Error('La identidad local cambió.')); else resolve(user); } }, cancel() { cleanup(); reject(new Error('El servicio local fue cerrado.')); } };
      const cleanup = () => { clearTimeout(timer); authWaiters.delete(waiter); };
      const timer = setTimeout(() => { cleanup(); reject(new Error('No se pudo autenticar la conexión local.')); }, timeout);
      authWaiters.add(waiter);
    });
  }
  const services = Object.freeze({
    COORDINATE_RESULT, normalizeClue, generateCoordinates, JOIN_TABLE_ENTRY_TYPES, JOIN_TABLE_ERROR_CODES, JoinTableError,
    signInAnonymousUser: () => waitForAuthenticatedUser(), waitForAuthenticatedUser,
    // Unlike Firebase, a local identity belongs to the lifetime of the native
    // server. Explicit leave/delete removes game access; do not rotate its token.
    deleteCurrentAnonymousUser: async () => {},
    subscribeToAuthState(onUserChanged) {
      authListeners.add(onUserChanged);
      queueMicrotask(() => { if (authListeners.has(onUserChanged) && user) onUserChanged(user); });
      return () => authListeners.delete(onUserChanged);
    },
    async createTable(args) { const result = await request('createTable', args); select(result.tableCode, true); return result; },
    async joinTable(args) { const result = await request('joinTable', args); select(result.tableCode, true); return result; },
    updateTableGridSize: args => request('updateTableGridSize', args),
    ensureBoardPreparation: args => request('ensureBoardPreparation', args),
    saveBoardPreparation: args => request('saveBoardPreparation', args),
    startGame: args => request('startGame', args),
    resolveCurrentCoordinate(args) {
      if (!args.expectedCoordinate) return Promise.reject(new Error('Falta la coordenada que se desea resolver.'));
      return request('resolveCurrentCoordinate', args);
    },
    finishGameManually: args => request('finishGame', args),
    restartFinishedTable: args => request('restartTable', args),
    closeTable: args => request('deleteTable', args),
    leaveTable: args => request('leaveTable', args),
    approveJoinRequest: args => request('approveJoinRequest', args),
    rejectJoinRequest: args => request('rejectJoinRequest', args),
    subscribeToTable: args => subscribe(args, 'onTableChanged', f => withId(f.table ?? f.snapshot?.table, f.tableCode)),
    subscribeToParticipant: args => subscribe(args, 'onParticipantChanged', f => withId(f.snapshot?.participant, args.uid), true),
    subscribeToPlayers: args => subscribe(args, 'onPlayersChanged', f => (f.snapshot?.players || []).map(p => withId(p, p.uid))),
    subscribeToGameBoard: args => subscribe(args, 'onBoardChanged', f => withId(f.snapshot?.board, 'board')),
    subscribeToBoardPreparation: args => subscribe(args, 'onBoardChanged', f => {
      const setup = f.snapshot?.setup;
      return isValidBoardPreparation(setup, args.gridSize) ? copy({ columnWords: setup.columnWords, rowWords: setup.rowWords }) : null;
    }),
    subscribeToOwnJoinRequest: args => subscribe(args, 'onJoinRequestChanged', f => copy(f.ownJoinRequest ?? null), true),
    subscribeToPendingJoinRequests: args => subscribe(args, 'onJoinRequestsChanged', f => copy(f.pendingJoinRequests || [])),
  });
  return Object.freeze({ services, receive, disconnect, isConnected: () => connected,
    subscribeConnection(listener) { connectionListeners.add(listener); return () => connectionListeners.delete(listener); },
    dispose() {
      if (disposed) return;
      disposed = true; disconnect();
      for (const entry of [...pending.values()]) finish(entry, new Error('El servicio local fue cerrado.'));
      for (const waiter of [...authWaiters]) waiter.cancel();
      subscriptions.clear(); authListeners.clear(); connectionListeners.clear(); frame = null; user = null;
    },
  });
}
