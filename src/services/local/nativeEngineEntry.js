import { createLocalGameEngine } from './localGameEngine.js';
import { createLocalProtocol } from './localProtocol.js';

// The native bridge is installed only on the isolated, packaged WebView.
export function installNativeEngine(bridge, target = globalThis) {
  const protocol = createLocalProtocol({ randomId: () => bridge.randomId() });
  const links = new Map();
  const send = (id, text) => bridge.send(id, text);
  const connect = (id, host = false) => {
    if (links.has(id)) throw new Error('Conexión duplicada.');
    links.set(id, protocol[host ? 'connectHost' : 'connectGuest'](text => send(id, text)));
  };
  target.localEngineDispatch = (command, id, text = '') => {
    try {
      switch (command) {
        case 'host': connect(id, true); break;
        case 'open': connect(id); break;
        case 'message': links.get(id)?.receive(text); break;
        case 'close': links.get(id)?.disconnect(); links.delete(id); break;
        default: throw new Error('Comando nativo desconocido.');
      }
    } catch (error) { bridge.failure(String(error)); }
  };
  // Explicitly test the APIs needed by the engine before reporting readiness.
  const clone = structuredClone(new Map([['check', 1]]));
  if (clone.get('check') !== 1 || !/^[a-zA-Z0-9_-]{1,128}$/.test(bridge.randomId())) throw new Error('Runtime incompatible.');
  const probe = createLocalGameEngine({ hostUid: 'runtime-check' });
  const { tableCode } = probe.execute('runtime-check', 'createTable', { nickname: 'Prueba', gridSize: 3 });
  probe.execute('runtime-check', 'ensureBoardPreparation', { tableCode, gridSize: 3 });
  probe.execute('runtime-check', 'startGame', { tableCode });
  const initial = probe.getSnapshot('runtime-check');
  if (initial.board.columnWords.length !== 3 || !initial.participant.currentCoordinate) throw new Error('El motor no pudo preparar la partida de prueba.');
  probe.execute('runtime-check', 'resolveCurrentCoordinate', { tableCode, expectedCoordinate: initial.participant.currentCoordinate, result: 'correct' });
  if (probe.getSnapshot('runtime-check').board.revealedCoordinates.length !== 1) throw new Error('El motor no pudo resolver la coordenada de prueba.');
  bridge.ready();
  return () => { protocol.close(); links.clear(); delete target.localEngineDispatch; };
}
if (globalThis.NativeLocalEngine) {
  try { installNativeEngine(globalThis.NativeLocalEngine); }
  catch (error) { globalThis.NativeLocalEngine.failure(String(error)); }
}
