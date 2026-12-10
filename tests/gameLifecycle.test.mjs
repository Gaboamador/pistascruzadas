import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as domain from '../src/domain/gameLifecycle.js';
import { isValidBoardWords } from '../src/utils/words.js';

const host = Object.freeze({ uid: 'h', role: 'host', status: 'active' });
const lobby = Object.freeze({ hostUid: 'h', status: 'lobby', gridSize: 3 });
const playing = Object.freeze({ ...lobby, status: 'playing' });
const finished = Object.freeze({ ...lobby, status: 'finished' });

test('preparación exige mesa, anfitrión, lobby y tamaño vigente', () => {
  const args = { tableData: lobby, uid: 'h', expectedGridSize: 3 };
  assert.doesNotThrow(() => domain.validateBoardHost(args));
  assert.throws(() => domain.validateBoardHost({ ...args, tableData: null }), /no existe/);
  assert.throws(() => domain.validateBoardHost({ ...args, uid: 'p' }), /anfitrión/);
  assert.throws(() => domain.validateBoardHost({ ...args, tableData: playing }), /antes de iniciar/);
  assert.throws(() => domain.validateBoardHost({ ...args, expectedGridSize: 4 }), /grilla cambió/);
});
test('preparación genera palabras oficiales para todos los tamaños', () => {
  for (const size of [3,4,5]) {
    const result = domain.selectBoardPreparation(null, size);
    assert.equal(result.needsWrite, true);
    assert.ok(isValidBoardWords(result, size));
  }
});
test('preparación válida se conserva y la inválida se reemplaza', () => {
  const { needsWrite, ...words } = domain.selectBoardPreparation(null, 3);
  const stored = Object.freeze({ ...words, gridSize: 3 });
  assert.deepEqual(domain.selectBoardPreparation(stored, 3), { ...words, needsWrite: false });
  assert.equal(domain.selectBoardPreparation(stored, 4).needsWrite, true);
  assert.equal(domain.selectBoardPreparation({ ...stored, rowWords: [] }, 3).needsWrite, true);
});
test('guardado rechaza palabras no oficiales y repetidas', () => {
  const { needsWrite, ...words } = domain.selectBoardPreparation(null, 3);
  assert.doesNotThrow(() => domain.validateBoardWords(words, 3));
  assert.throws(() => domain.validateBoardWords({ ...words, rowWords: ['inexistente_xyz', ...words.rowWords.slice(1)] }, 3), /oficiales/);
  assert.throws(() => domain.validateBoardWords({ ...words, rowWords: [...words.columnWords] }, 3), /tarjetas distintas/);
});
test('finalización manual requiere anfitrión activo y partida en curso', () => {
  const args = { tableData: playing, participantData: host, uid: 'h' };
  assert.doesNotThrow(() => domain.validateManualFinish(args));
  assert.throws(() => domain.validateManualFinish({ ...args, uid: 'p' }), /anfitrión/);
  assert.throws(() => domain.validateManualFinish({ ...args, participantData: { ...host, status: 'left' } }), /activo/);
  for (const tableData of [lobby, finished]) assert.throws(() => domain.validateManualFinish({ ...args, tableData }), /curso/);
});
test('finalización manual produce actualización con motivo y fecha suministrada', () => {
  assert.deepEqual(domain.getManualFinishUpdate(123), { status: 'finished', finishedAt: 123, finishReason: 'manual' });
});
test('reinicio exige partida finalizada y registro del anfitrión activo', () => {
  const args = { tableData: finished, hostParticipantData: host, hostUid: 'h' };
  assert.doesNotThrow(() => domain.validateRestart(args));
  for (const tableData of [lobby, playing]) assert.throws(() => domain.validateRestart({ ...args, tableData }), /finalizar/);
  for (const hostParticipantData of [{ ...host, uid:'p' }, { ...host, role:'player' }, { ...host, status:'left' }]) assert.throws(() => domain.validateRestart({ ...args, hostParticipantData }), /anfitrión activo/);
  assert.throws(() => domain.validateRestart({ ...args, hostUid: 'p' }), /anfitrión activo/);
});
test('reinicio limpia coordenadas y metadatos de partida sin modificar participantes', () => {
  assert.deepEqual(domain.getParticipantReset(), { currentCoordinate: null, failedCoordinates: [] });
  assert.notEqual(domain.getParticipantReset().failedCoordinates, domain.getParticipantReset().failedCoordinates);
  const sentinel = Symbol('delete');
  assert.deepEqual(domain.getRestartTableUpdate(sentinel), { status: 'lobby', startedAt: sentinel, finishedAt: sentinel, finishReason: sentinel });
});
