import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalGameEngine } from '../src/services/local/localGameEngine.js';
import { isValidBoardWords } from '../src/utils/words.js';

function fixture(gridSize = 3) {
  const engine = createLocalGameEngine({hostUid: 'host', now: () => 123});
  const {tableCode} = engine.execute('host', 'createTable', {nickname: 'Anfitrión', gridSize});
  const run = (uid, operation, args = {}) => engine.execute(uid, operation, {tableCode, ...args});
  const snap = uid => engine.getSnapshot(uid);
  run('guest', 'joinTable', {nickname: 'Invitado'});
  return {run, snap, engine, tableCode};
}
function start(f, gridSize = 3) {
  f.run('host', 'ensureBoardPreparation', {gridSize});
  f.run('host', 'startGame');
}
function resolve(f, uid, result = 'correct', clue = '') {
  return f.run(uid, 'resolveCurrentCoordinate', {expectedCoordinate: f.snap(uid).participant.currentCoordinate, result, clue});
}

test('motor local: creación exclusiva del anfitrión y una mesa por instancia', () => {
  const e = createLocalGameEngine({hostUid: 'host'});
  assert.throws(() => e.execute('guest', 'createTable', {nickname:'Invitado',gridSize:3}));
  assert.throws(() => e.execute('host', 'createTable', {nickname:'Host',gridSize:8}));
  const {tableCode} = e.execute('host', 'createTable', {nickname:'Host',gridSize:3});
  assert.match(tableCode, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  assert.throws(() => e.execute('host','createTable',{nickname:'Host',gridSize:3}));
});
test('motor local: ingreso al lobby idempotente y acceso limitado', () => {
  const f = fixture();
  f.run('guest','joinTable',{nickname:'Invitado'});
  assert.equal(f.snap('host').players.length,2);
  assert.throws(() => f.snap('stranger'));
  assert.throws(() => f.engine.execute('guest','joinTable',{tableCode:'wrong',nickname:'Invitado'}));
});
test('motor local: preparación oficial, permisos, conservación y cambio de grilla', () => {
  const f = fixture();
  assert.throws(() => f.run('guest','ensureBoardPreparation',{gridSize:3}));
  assert.throws(() => f.run('guest','updateTableGridSize',{gridSize:4}));
  const words = f.run('host','ensureBoardPreparation',{gridSize:3});
  assert.ok(isValidBoardWords(words,3));
  assert.deepEqual(f.run('host','ensureBoardPreparation',{gridSize:3}),words);
  f.run('host','updateTableGridSize',{gridSize:4});
  assert.throws(() => f.run('host','startGame'));
  assert.ok(isValidBoardWords(f.run('host','ensureBoardPreparation',{gridSize:4}),4));
});
test('motor local: guardado de palabras no admite entradas inválidas ni referencias mutables', () => {
  const f = fixture();
  const words = f.run('host','ensureBoardPreparation',{gridSize:3});
  const original = structuredClone(words);
  assert.throws(() => f.run('host','saveBoardPreparation',{gridSize:3,boardWords:{...words,rowWords:['inexistente',...words.rowWords.slice(1)]}}));
  f.run('host','saveBoardPreparation',{gridSize:3,boardWords:words});
  words.columnWords[0]='alterado';
  assert.deepEqual(f.snap('host').setup.columnWords,original.columnWords);
});
for (const size of [3,4,5]) test(`motor local: partida ${size}x${size} termina sin duplicaciones`, () => {
  const f = fixture(size); start(f,size);
  const seen = new Set();
  for(let i=0;i<size*size;i++) {
    const uid = ['host','guest'].find(u => f.snap(u).participant.currentCoordinate);
    const coordinate = f.snap(uid).participant.currentCoordinate;
    assert.ok(!seen.has(coordinate)); seen.add(coordinate);
    resolve(f,uid,i===0?'failed':'correct','pista');
  }
  assert.equal(seen.size,size*size);
  assert.equal(f.snap('host').table.finishReason,'completed');
  assert.equal(f.snap('guest').board.revealedCoordinates.length,size*size-1);
});
test('motor local: privacidad y snapshots independientes', () => {
  const f=fixture(); start(f);
  const h=f.snap('host'), g=f.snap('guest');
  assert.notEqual(h.participant.currentCoordinate,g.participant.currentCoordinate);
  assert.equal(g.setup,null);
  assert.ok(!('gameState' in g));
  assert.ok(g.players.every(p=>!('currentCoordinate' in p)&&!('failedCoordinates' in p)));
  resolve(f,'host','failed','secreta');
  assert.equal(f.snap('host').participant.failedCoordinates[0].clue,'secreta');
  assert.ok(!JSON.stringify(f.snap('guest')).includes('secreta'));
  g.board.revealedCoordinates.push('Z9');
  assert.ok(!f.snap('guest').board.revealedCoordinates.includes('Z9'));
});
test('motor local: acciones inválidas no modifican estado; no resuelve dos veces la misma tarjeta', () => {
  const f=fixture(); start(f);
  const before=f.snap('guest');
  assert.throws(()=>f.run('guest','resolveCurrentCoordinate',{expectedCoordinate:before.participant.currentCoordinate,result:'failed',clue:''}));
  assert.deepEqual(f.snap('guest'),before);
  resolve(f,'guest');
  const after=f.snap('guest');
  assert.throws(()=>f.run('guest','resolveCurrentCoordinate',{expectedCoordinate:before.participant.currentCoordinate,result:'correct'}));
  assert.deepEqual(f.snap('guest'),after);
});
test('motor local: finalización manual, reinicio y cierre respetan permisos', () => {
  const f=fixture(); start(f);
  for (const op of ['finishGame','restartTable','deleteTable']) assert.throws(()=>f.run('guest',op));
  assert.throws(()=>f.run('host','deleteTable'));
  f.run('host','finishGame');
  assert.equal(f.snap('guest').table.finishReason,'manual');
  f.run('host','restartTable');
  assert.equal(f.snap('guest').table.status,'lobby');
  assert.equal(f.snap('guest').participant.currentCoordinate,null);
  assert.equal(f.snap('guest').board,null);
  assert.equal(f.snap('host').setup,null);
  assert.equal(f.snap('guest').players.length,2);
  f.run('host','deleteTable');
  assert.equal(f.snap('host').table,null);
});
