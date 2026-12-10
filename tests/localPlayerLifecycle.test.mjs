import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalGameEngine } from '../src/services/local/localGameEngine.js';
import { JoinTableError } from '../src/domain/tableLifecycle.js';

function fixture(playing = true) {
  let time = 0;
  const engine = createLocalGameEngine({hostUid:'host', now:()=>++time});
  const {tableCode} = engine.execute('host','createTable',{nickname:'Host',gridSize:3});
  const run = (uid,op,args={})=>engine.execute(uid,op,{tableCode,...args});
  const join = (uid,nickname=uid)=>run(uid,'joinTable',{nickname});
  const snap = uid=>engine.getSnapshot(uid);
  const own = uid=>engine.getOwnJoinRequest(uid,tableCode);
  const pending = ()=>engine.getPendingJoinRequests('host',tableCode);
  join('guest');
  function start(){run('host','ensureBoardPreparation',{gridSize:3});run('host','startGame');}
  function resolve(uid,result='correct',clue=''){run(uid,'resolveCurrentCoordinate',{expectedCoordinate:snap(uid).participant.currentCoordinate,result,clue});}
  if(playing) start();
  return {engine,tableCode,run,join,snap,own,pending,start,resolve};
}
test('local: abandono y reactivación directa en lobby conservan identidad',()=>{
  const f=fixture(false), before=f.snap('guest').participant;
  f.run('guest','leaveTable');
  assert.throws(()=>f.snap('guest'));
  assert.equal(f.snap('host').players.find(p=>p.uid==='guest').status,'left');
  assert.equal(f.join('guest','Nuevo nombre').wasReactivated,true);
  assert.equal(f.snap('guest').participant.joinedAt,before.joinedAt);
  assert.equal(f.snap('guest').participant.nickname,'Nuevo nombre');
  assert.equal(f.snap('host').players.length,2);
});
test('local: solicitud, rechazo y nueva solicitud sin acceso prematuro',()=>{
  const f=fixture();
  assert.equal(f.join('third').requestType,'join');
  assert.equal(f.own('third').status,'pending');
  assert.equal(f.pending().length,1);
  assert.throws(()=>f.snap('third'));
  f.run('host','rejectJoinRequest',{requestUid:'third'});
  assert.equal(f.own('third').status,'rejected');
  assert.equal(f.pending().length,0);
  assert.throws(()=>f.snap('third'));
  f.join('third');
  assert.equal(f.own('third').status,'pending');
});
test('local: aprobación incorpora una única coordenada y no duplica registros',()=>{
  const f=fixture(); f.join('third');
  f.run('host','approveJoinRequest',{requestUid:'third'});
  assert.equal(f.own('third').status,'approved');
  assert.equal(f.pending().length,0);
  assert.equal(new Set(['host','guest','third'].map(u=>f.snap(u).participant.currentCoordinate)).size,3);
  assert.equal(f.join('third').entryType,'direct');
  assert.equal(f.snap('host').players.length,3);
  const before=f.snap('host');
  assert.throws(()=>f.run('host','approveJoinRequest',{requestUid:'third'}));
  assert.deepEqual(f.snap('host'),before);
});
test('local: abandono durante partida devuelve coordenada y reingreso conserva pistas privadas',()=>{
  const f=fixture(); f.resolve('guest','failed','secreta');
  const old=f.snap('guest').participant;
  f.run('guest','leaveTable');
  assert.throws(()=>f.snap('guest'));
  assert.equal(f.join('guest').requestType,'rejoin');
  f.run('host','approveJoinRequest',{requestUid:'guest'});
  const p=f.snap('guest').participant;
  assert.equal(p.joinedAt,old.joinedAt);
  assert.deepEqual(p.failedCoordinates,old.failedCoordinates);
  assert.ok(p.currentCoordinate);
  assert.notEqual(p.currentCoordinate,f.snap('host').participant.currentCoordinate);
  assert.ok(!JSON.stringify(f.snap('host')).includes('secreta'));
  // One coordinate already failed; all eight others must resolve exactly once.
  const seen=new Set([old.failedCoordinates[0].coordinate]);
  for(let i=0;i<8;i++) {
    const uid=['host','guest'].find(u=>f.snap(u).participant.currentCoordinate);
    const c=f.snap(uid).participant.currentCoordinate;
    assert.ok(!seen.has(c));seen.add(c); f.resolve(uid);
  }
  assert.equal(seen.size,9);
  assert.equal(f.snap('host').table.finishReason,'completed');
});
test('local: permisos y privacidad de solicitudes, snapshots independientes',()=>{
  const f=fixture(); f.join('third'); f.join('fourth');
  assert.deepEqual(f.pending().map(r=>r.uid),['third','fourth']);
  assert.equal(f.own('guest'),null);
  assert.equal(f.own('third').uid,'third');
  assert.throws(()=>f.engine.getPendingJoinRequests('guest',f.tableCode));
  assert.throws(()=>f.run('guest','approveJoinRequest',{hostUid:'host',requestUid:'third'}));
  assert.throws(()=>f.run('guest','rejectJoinRequest',{requestUid:'third'}));
  assert.throws(()=>f.run('host','leaveTable'));
  assert.throws(()=>f.run('third','leaveTable'));
  const request=f.own('third');request.status='approved';
  const list=f.pending();list[0].nickname='alterado';
  assert.equal(f.own('third').status,'pending');
  assert.equal(f.own('third').nickname,'third');
});
test('local: mazo agotado impide aprobar; abandono libera la única coordenada',()=>{
  const f=fixture(false);
  for(let i=0;i<7;i++)f.join('player'+i);
  f.start();f.join('third');
  const before=f.snap('host');
  assert.throws(()=>f.run('host','approveJoinRequest',{requestUid:'third'}),/No quedan coordenadas/);
  assert.deepEqual(f.snap('host'),before);
  assert.equal(f.own('third').status,'pending');
  const returned=f.snap('guest').participant.currentCoordinate;
  f.run('guest','leaveTable');
  assert.throws(()=>f.run('guest','leaveTable'));
  f.run('host','approveJoinRequest',{requestUid:'third'});
  assert.equal(f.snap('third').participant.currentCoordinate,returned);
});
test('local: abandono finalizado, reinicio limpia solicitudes y cierre elimina datos',()=>{
  const f=fixture();f.join('third');f.run('host','finishGame');
  assert.throws(()=>f.join('fourth'),e=>e instanceof JoinTableError && e.code==='table-finished');
  assert.throws(()=>f.run('host','approveJoinRequest',{requestUid:'third'}));
  f.run('guest','leaveTable');
  f.run('host','restartTable');
  assert.equal(f.own('third'),null);assert.equal(f.pending().length,0);
  assert.equal(f.join('guest').wasReactivated,true);
  assert.equal(f.snap('guest').participant.currentCoordinate,null);
  f.run('host','deleteTable');
  assert.equal(f.own('third'),null);assert.equal(f.pending().length,0);
  assert.equal(f.snap('host').table,null);
});
test('local: mesa inexistente y nombre inválido no alteran estado',()=>{
  const f=fixture();const before=f.snap('host');
  assert.throws(()=>f.engine.execute('third','joinTable',{tableCode:'wrong',nickname:'Third'}),e=>e instanceof JoinTableError && e.code==='table-not-found');
  assert.throws(()=>f.join('third',' '));
  assert.equal(f.own('third'),null);
  assert.deepEqual(f.snap('host'),before);
});
