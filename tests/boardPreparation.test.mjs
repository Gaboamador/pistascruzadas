import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { generateBoardWords, isValidBoardWords } from '../src/utils/words.js';

// Firestore simulado: ejecutamos los servicios reales sin conexión ni escrituras remotas.
const documents = new Map();
const timestamp = { mockServerTimestamp: true };
const snapshot = (path) => ({
  exists: () => documents.has(path),
  data: () => structuredClone(documents.get(path)),
});
let writes = 0;
const firestore = {
  doc: (_db, ...parts) => parts.join('/'),
  serverTimestamp: () => timestamp,
  onSnapshot: (path, onChange) => {
    onChange(snapshot(path));
    return () => {};
  },
  runTransaction: async (_db, callback) => {
    const pending = [];
    const result = await callback({
      get: async (path) => snapshot(path),
      set: (path, data) => pending.push(() => documents.set(path, structuredClone(data))),
      update: (path, data) => pending.push(() => documents.set(path, { ...documents.get(path), ...structuredClone(data) })),
    });
    for (const commit of pending) {
      commit();
      writes++;
    }
    return result;
  },
};
const mockKey = Symbol.for('pistascruzadas.test.firestore');
globalThis[mockKey] = firestore;
const firestoreModule = 'data:text/javascript,' + encodeURIComponent(
  'const f = globalThis[Symbol.for("pistascruzadas.test.firestore")]; export const {doc, onSnapshot, runTransaction, serverTimestamp} = f;',
);
// register() funciona también con Node 22.12.0. El hook asíncrono
// sólo resuelve URLs; los módulos simulados se ejecutan en el hilo del test.
const sourceRoot = new URL('../src/', import.meta.url).href;
const loaderSource = `
  export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'firebase/firestore') {
      return { url: ${JSON.stringify(firestoreModule)}, shortCircuit: true };
    }
    if (specifier === '@/services/firebase/firebase') {
      return { url: 'data:text/javascript,export const db = {};', shortCircuit: true };
    }
    if (specifier.startsWith('@/')) {
      return nextResolve(new URL(specifier.slice(2) + '.js', ${JSON.stringify(sourceRoot)}).href, context);
    }
    return nextResolve(specifier, context);
  }
`;
register('data:text/javascript,' + encodeURIComponent(loaderSource), import.meta.url);
const {
  ensureBoardPreparation,
  saveBoardPreparation,
  subscribeToBoardPreparation,
} = await import('../src/services/firebase/boardPreparationService.js');
const { startGame } = await import('../src/services/firebase/gameService.js');

const tableCode = 'TEST01';
const uid = 'host';
const tablePath = `tables/${tableCode}`;
const setupPath = `${tablePath}/setup/board`;
const gamePath = `${tablePath}/game/board`;
const statePath = `${tablePath}/game/state`;
const hostPath = `${tablePath}/participants/${uid}`;
const args = { tableCode, uid, gridSize: 3 };
const invalidBoard = { columnWords: ['Caliente', 'Marte', 'Circo'], rowWords: ['Lindo', 'Fuente', 'Palmera'] };

function reset(gridSize = 3) {
  documents.clear();
  writes = 0;
  documents.set(tablePath, { hostUid: uid, status: 'lobby', gridSize });
  documents.set(hostPath, { status: 'active', currentCoordinate: null });
}

function assertSetupShape(gridSize) {
  const data = documents.get(setupPath);
  assert.deepEqual(Object.keys(data).sort(), ['columnWords', 'gridSize', 'rowWords', 'updatedAt']);
  assert.equal(data.gridSize, gridSize);
  assert.equal(isValidBoardWords(data, gridSize), true);
}

test('crea el tablero, conserva el formato y no lo regenera al recargar', async () => {
  reset();
  const board = await ensureBoardPreparation(args);
  assertSetupShape(3);
  assert.equal(writes, 1);
  assert.deepEqual(await ensureBoardPreparation(args), board);
  assert.equal(writes, 1);
});

test('reemplaza tableros antiguos inválidos, pero conserva los válidos', async () => {
  for (const board of [invalidBoard, { ...invalidBoard, rowWords: ['Ficticia', 'Fuente', 'Palmera'] }]) {
    reset();
    documents.set(setupPath, { gridSize: 3, ...board });
    let observed = 'not called';
    subscribeToBoardPreparation({ tableCode, gridSize: 3, onBoardChanged: (value) => { observed = value; } });
    assert.equal(observed, null);
    const replacement = await ensureBoardPreparation(args);
    assertSetupShape(3);
    assert.equal(writes, 1);
    assert.equal(isValidBoardWords(replacement, 3), true);
  }
  reset();
  const valid = generateBoardWords(3);
  documents.set(setupPath, { gridSize: 3, ...valid });
  assert.deepEqual(await ensureBoardPreparation(args), valid);
  assert.equal(writes, 0);
});

test('cambiar tamaño de grilla o borrar preparación crea un tablero nuevo', async () => {
  reset();
  await ensureBoardPreparation(args);
  documents.get(tablePath).gridSize = 5;
  const resized = await ensureBoardPreparation({ ...args, gridSize: 5 });
  assert.equal(isValidBoardWords(resized, 5), true);
  assertSetupShape(5);
  documents.delete(setupPath); // La revancha real elimina este documento.
  await ensureBoardPreparation({ ...args, gridSize: 5 });
  assertSetupShape(5);
  assert.equal(writes, 3);
});

test('no guarda ni inicia una partida con dos palabras de la misma tarjeta', async () => {
  reset();
  await assert.rejects(saveBoardPreparation({ ...args, boardWords: invalidBoard }), /tarjetas distintas/);
  assert.equal(writes, 0);
  documents.set(setupPath, { gridSize: 3, ...invalidBoard });
  await assert.rejects(startGame({ tableCode, uid, activePlayerUids: [uid] }), /tarjetas repetidas/);
  assert.equal(writes, 0);
  assert.equal(documents.get(tablePath).status, 'lobby');
  assert.equal(documents.has(gamePath), false);
});

test('guarda e inicia con palabras válidas y conserva los documentos y coordenadas', async () => {
  reset();
  const board = generateBoardWords(3);
  await saveBoardPreparation({ ...args, boardWords: board });
  assertSetupShape(3);
  await startGame({ tableCode, uid, activePlayerUids: [uid] });
  const game = documents.get(gamePath);
  assert.deepEqual(Object.keys(game).sort(), ['columnWords', 'gridSize', 'revealedCoordinates', 'rowWords', 'startedAt']);
  assert.deepEqual(game.columnWords, board.columnWords);
  assert.deepEqual(game.rowWords, board.rowWords);
  assert.deepEqual(game.revealedCoordinates, []);
  assert.equal(documents.get(tablePath).status, 'playing');
  assert.match(documents.get(hostPath).currentCoordinate, /^[A-C][1-3]$/);
  assert.equal(documents.get(statePath).availableCoordinates.length, 8);
  assert.equal(documents.get(statePath).remainingCoordinateCount, 9);
});
