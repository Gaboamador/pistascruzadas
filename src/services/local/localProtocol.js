import { createLocalGameEngine } from './localGameEngine.js';
import { JoinTableError } from '../../domain/tableLifecycle.js';

export const LOCAL_PROTOCOL_VERSION = 1;
const OPERATIONS = new Set([
  'createTable', 'joinTable', 'updateTableGridSize', 'ensureBoardPreparation',
  'saveBoardPreparation', 'startGame', 'resolveCurrentCoordinate', 'finishGame',
  'restartTable', 'deleteTable', 'leaveTable', 'approveJoinRequest', 'rejectJoinRequest',
]);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validCode = value => typeof value === 'string' && /^[A-Z0-9]{1,32}$/.test(value);
const secureId = () => globalThis.crypto.randomUUID();

// A transport adapter passes complete JSON text frames. Only native trusted code
// may call connectHost; never expose that method to a guest socket or RPC.
export function createLocalProtocol({ hostUid = 'host', randomId = secureId,
  now = Date.now, maxGuests = 128, maxRequests = 4096 } = {}) {
  const engine = createLocalGameEngine({ hostUid, now });
  const guests = new Map();
  const identities = new Set([hostUid]);
  const host = { uid: hostUid, link: null, tableCode: null, requests: new Map() };
  let revision = 0;
  let busy = false;
  let closed = false;

  function uniqueId(used) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const id = randomId();
      if (!validId(id)) throw new Error('Generador de identidad inválido.');
      if (!used.has(id)) return id;
    }
    throw new Error('No se pudo generar una identidad única.');
  }
  function send(link, value) {
    if (!link?.active) return;
    try { link.send(JSON.stringify(value)); }
    catch { detach(link); }
  }
  function detach(link) {
    link.active = false;
    links.delete(link);
    if (link.session?.link === link) link.session.link = null;
  }
  function attach(link, session, recovered, token) {
    const previous = session.link;
    if (previous && previous !== link) {
      detach(previous);
      try { previous.send(JSON.stringify({ type: 'replaced' })); } catch { /* disconnected */ }
    }
    link.session = session;
    session.link = link;
    send(link, { type: 'welcome', version: LOCAL_PROTOCOL_VERSION, uid: session.uid,
      recovered, ...(token ? { token } : {}) });
    publish(session);
  }
  function publish(session) {
    if (!session.link || !session.tableCode) return;
    let snapshot = null;
    try {
      const candidate = engine.getSnapshot(session.uid);
      if (candidate.table?.code === session.tableCode) snapshot = candidate;
    } catch { /* not an active participant */ }
    const ownJoinRequest = engine.getOwnJoinRequest(session.uid, session.tableCode);
    const pendingJoinRequests = session === host && snapshot
      ? engine.getPendingJoinRequests(hostUid, session.tableCode) : [];
    send(session.link, { type: 'snapshot', revision, tableCode: session.tableCode,
      snapshot, table: engine.getPublicTable(session.uid, session.tableCode), ownJoinRequest, pendingJoinRequests });
  }
  function broadcast() {
    publish(host);
    for (const guest of guests.values()) publish(guest);
  }
  function error(link, code, message, id) {
    send(link, { type: 'error', ...(id ? { id } : {}), code, message });
  }
  function receive(link, text) {
    if (!link.active || closed) return;
    // Transport must deliver frames in order and must not call back synchronously
    // from send(). Reject reentry instead of interrupting a state transition.
    if (busy) throw new Error('El protocolo no admite reentrada síncrona.');
    busy = true;
    try {
      let msg;
      try {
        if (typeof text !== 'string' || text.length > 32768) throw new Error();
        msg = JSON.parse(text);
        if (!isObject(msg)) throw new Error();
      } catch { return error(link, 'invalid-message', 'Mensaje inválido.'); }
      if (!link.session) {
        if (msg.type !== 'hello' || msg.version !== LOCAL_PROTOCOL_VERSION)
          return error(link, 'handshake-required', 'Se requiere un saludo compatible.');
        if (msg.token !== undefined && msg.token !== null && msg.token !== '') {
          if (!validId(msg.token) || !guests.has(msg.token))
            return error(link, 'invalid-token', 'La sesión no existe.');
          return attach(link, guests.get(msg.token), true, msg.token);
        }
        if (guests.size >= maxGuests) return error(link, 'session-limit', 'Límite de sesiones alcanzado.');
        const token = uniqueId(guests);
        const uid = uniqueId(identities);
        identities.add(uid);
        const session = { uid, link: null, tableCode: null, requests: new Map() };
        guests.set(token, session);
        return attach(link, session, false, token);
      }
      const session = link.session;
      if (session.link !== link) return;
      if (msg.type === 'ping') return send(link, { type: 'pong', id: validId(msg.id) ? msg.id : null });
      if (msg.type === 'subscribe') {
        if (!validCode(msg.tableCode)) return error(link, 'invalid-table', 'Código de mesa inválido.');
        session.tableCode = msg.tableCode;
        return publish(session);
      }
      if (msg.type === 'unsubscribe') {
        session.tableCode = null;
        return;
      }
      if (msg.type !== 'request' || !validId(msg.id) || !OPERATIONS.has(msg.operation) || !isObject(msg.args))
        return error(link, 'invalid-request', 'Solicitud inválida.', validId(msg.id) ? msg.id : undefined);
      // The actor comes exclusively from the authenticated session. No uid or
      // role in the payload can override it. Exact JSON retries are idempotent.
      const fingerprint = JSON.stringify([msg.operation, msg.args]);
      const cached = session.requests.get(msg.id);
      if (cached) {
        if (cached.fingerprint !== fingerprint) return error(link, 'request-id-conflict', 'Identificador reutilizado con otros argumentos.', msg.id);
        return send(link, cached.response);
      }
      if (session.requests.size >= maxRequests) return error(link, 'request-limit', 'Límite de operaciones de la sesión alcanzado.', msg.id);
      let response;
      let committed = false;
      try {
        const result = engine.execute(session.uid, msg.operation, msg.args);
        revision++;
        committed = true;
        response = { type: 'response', id: msg.id, ok: true, result: result ?? null, revision };
      } catch (cause) {
        response = { type: 'response', id: msg.id, ok: false, error: {
          code: cause instanceof JoinTableError ? cause.code : 'operation-failed',
          message: cause instanceof Error ? cause.message : 'No se pudo ejecutar la operación.',
        }, revision };
      }
      session.requests.set(msg.id, { fingerprint, response });
      send(link, response);
      if (committed) broadcast();
    } catch {
      error(link, 'internal-error', 'Error interno del protocolo.');
    } finally { busy = false; }
  }
  const links = new Set();
  function connect(sendText, trustedHost = false) {
    if (closed) throw new Error('El protocolo está cerrado.');
    if (busy) throw new Error('El protocolo no admite reentrada síncrona.');
    if (typeof sendText !== 'function') throw new TypeError('Falta el transporte de salida.');
    const link = { send: sendText, active: true, session: null };
    links.add(link);
    if (trustedHost) {
      busy = true;
      try { attach(link, host, Boolean(host.requests.size || host.tableCode)); }
      finally { busy = false; }
    }
    return Object.freeze({ receive: text => receive(link, text), disconnect: () => { detach(link); links.delete(link); } });
  }
  return Object.freeze({
    connectGuest: sendText => connect(sendText),
    connectHost: sendText => connect(sendText, true),
    close() {
      if (busy) throw new Error('El protocolo no admite reentrada síncrona.');
      closed = true;
      for (const link of links) detach(link);
      links.clear(); guests.clear(); identities.clear(); host.requests.clear(); host.tableCode = null;
    },
  });
}
