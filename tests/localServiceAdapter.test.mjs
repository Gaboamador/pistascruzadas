import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createLocalProtocol } from '../src/services/local/localProtocol.js';
import { createLocalServiceAdapter } from '../src/services/local/localServiceAdapter.js';
import { JoinTableError } from '../src/domain/tableLifecycle.js';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function fixture(t) {
  const protocol = createLocalProtocol({randomId: randomUUID});
  const clients = [];
  t.after(() => { for (const c of clients) c.adapter.dispose(); protocol.close(); });
  function client(host = false) {
    let link, token, drop = false, last = null, uid;
    const adapter = createLocalServiceAdapter({ idFactory: randomUUID, timeout: 1000, sendText(text) { last = JSON.parse(text); link.receive(text); } });
    const c = { adapter, s: adapter.services, get uid() { return uid; }, get last() { return last; },
      connect() {
        const send = text => { const msg = JSON.parse(text); if (msg.type === 'welcome') { token = msg.token; uid = msg.uid; }
          if (drop && msg.type === 'response') { drop = false; return; }
          queueMicrotask(() => adapter.receive(text)); };
        link = host ? protocol.connectHost(send) : protocol.connectGuest(send);
        if (!host) link.receive(JSON.stringify({type:'hello',version:1,token}));
      }, disconnect() { link.disconnect(); adapter.disconnect(); }, dropNextResponse() { drop = true; },
    };
    clients.push(c); c.connect(); return c;
  }
  return { client };
}
async function setup(t, playing = true) {
  const f = fixture(t), h = f.client(true), g = f.client(); await flush();
  const { tableCode } = await h.s.createTable({ uid:h.uid, nickname:'Host', gridSize:3 });
  await g.s.joinTable({ uid:g.uid, tableCode, nickname:'Guest' });
  if (playing) { await h.s.ensureBoardPreparation({tableCode,uid:h.uid,gridSize:3}); await h.s.startGame({tableCode,uid:h.uid,activePlayerUids:[h.uid,g.uid]}); }
  await flush(); return { ...f,h,g,tableCode };
}
function observe(c, tableCode) {
  const state = {};
  const subscriptions = [
    c.s.subscribeToTable({tableCode,onTableChanged:v=>state.table=v}),
    c.s.subscribeToParticipant({tableCode,uid:c.uid,onParticipantChanged:v=>state.participant=v}),
    c.s.subscribeToPlayers({tableCode,onPlayersChanged:v=>state.players=v}),
    c.s.subscribeToGameBoard({tableCode,onBoardChanged:v=>state.board=v}),
  ];
  return {state, dispose:()=>subscriptions.forEach(fn=>fn())};
}
test('adaptador: contrato público de 30 exports y autenticación local', async t=>{
  const f=fixture(t), c=f.client(); let user; const unsubscribe=c.s.subscribeToAuthState(v=>user=v);
  await flush(); assert.equal(Object.keys(c.s).length,30);assert.equal(user.uid,c.uid);assert.equal(user.isAnonymous,true);
  assert.equal(await c.s.signInAnonymousUser(),user); await user.getIdToken(); await assert.rejects(c.s.waitForAuthenticatedUser('otro'),/identidad/);
  await c.s.deleteCurrentAnonymousUser();assert.equal((await c.s.signInAnonymousUser()).uid,c.uid);unsubscribe();
});
test('adaptador: ciclo completo y proyecciones con IDs compatibles con Firestore',async t=>{
  const {h,g,tableCode}=await setup(t);const hs=observe(h,tableCode),gs=observe(g,tableCode);await flush();
  assert.equal(hs.state.table.id,tableCode);assert.equal(gs.state.board.id,'board');assert.equal(gs.state.participant.id,g.uid);
  assert.notEqual(hs.state.participant.currentCoordinate,gs.state.participant.currentCoordinate);assert.ok(gs.state.players.every(p=>p.id===p.uid&&!('currentCoordinate' in p)));
  await h.s.resolveCurrentCoordinate({tableCode,uid:h.uid,expectedCoordinate:hs.state.participant.currentCoordinate,result:'correct'});await flush();assert.equal(gs.state.board.revealedCoordinates.length,1);
  await h.s.finishGameManually({tableCode,uid:h.uid});await flush();assert.equal(gs.state.table.status,'finished');
  await h.s.restartFinishedTable({tableCode,hostUid:h.uid});await flush();assert.equal(gs.state.table.status,'lobby');assert.equal(gs.state.board,null);
  await h.s.closeTable({tableCode,hostUid:h.uid});await flush();assert.equal(gs.state.table,null);hs.dispose();gs.dispose();
});
test('adaptador: preparación de tablero y cambios de grilla',async t=>{
  const {h,tableCode}=await setup(t,false);let words;const off=h.s.subscribeToBoardPreparation({tableCode,gridSize:3,onBoardChanged:v=>words=v});
  await flush();assert.equal(words,null);const generated=await h.s.ensureBoardPreparation({tableCode,uid:h.uid,gridSize:3});await flush();assert.deepEqual(words,generated);
  await h.s.saveBoardPreparation({tableCode,uid:h.uid,gridSize:3,boardWords:generated});await flush();assert.deepEqual(words,generated);
  await h.s.updateTableGridSize({tableCode,uid:h.uid,gridSize:4});const next=await h.s.ensureBoardPreparation({tableCode,uid:h.uid,gridSize:4});await flush();assert.equal(next.columnWords.length,4);assert.equal(words,null);off();
});
test('adaptador: solicitud pendiente conserva estado público sin exponer tablero',async t=>{
  const {h,tableCode,client}=await setup(t);const c=client();await flush();await c.s.joinTable({tableCode,uid:c.uid,nickname:'Nuevo'});
  const cs=observe(c,tableCode);let own,pending;const a=c.s.subscribeToOwnJoinRequest({tableCode,uid:c.uid,onJoinRequestChanged:v=>own=v});const b=h.s.subscribeToPendingJoinRequests({tableCode,onJoinRequestsChanged:v=>pending=v});await flush();
  assert.equal(cs.state.table.status,'playing');assert.equal(cs.state.board,null);assert.equal(cs.state.participant,null);assert.deepEqual(cs.state.players,[]);assert.equal(own.status,'pending');assert.equal(pending[0].uid,c.uid);
  await h.s.rejectJoinRequest({tableCode,hostUid:h.uid,requestUid:c.uid});await flush();assert.equal(own.status,'rejected');
  await c.s.joinTable({tableCode,uid:c.uid,nickname:'Nuevo'});await h.s.approveJoinRequest({tableCode,hostUid:h.uid,requestUid:c.uid});await flush();assert.equal(own.status,'approved');assert.ok(cs.state.participant.currentCoordinate);assert.ok(cs.state.board);a();b();cs.dispose();
});
test('adaptador: errores tipados, permisos e identidad privada',async t=>{
  const {h,g,tableCode}=await setup(t);await assert.rejects(g.s.joinTable({tableCode:'WRONG',uid:g.uid,nickname:'Guest'}),e=>e instanceof JoinTableError&&e.code==='table-not-found');
  await assert.rejects(g.s.closeTable({tableCode,hostUid:h.uid}),/identidad/i);await assert.rejects(g.s.closeTable({tableCode,hostUid:g.uid}));
  let error;g.s.subscribeToParticipant({tableCode,uid:h.uid,onParticipantChanged:()=>assert.fail('dato privado'),onError:e=>error=e});await flush();assert.ok(error);
});
test('adaptador: desconexión conserva estado y reintento usa el mismo ID',async t=>{
  const {h,g,tableCode}=await setup(t);const hs=observe(h,tableCode),gs=observe(g,tableCode);await flush();let connected;const off=g.adapter.subscribeConnection(v=>connected=v);
  const coordinate=gs.state.participant.currentCoordinate;g.dropNextResponse();const result=g.s.resolveCurrentCoordinate({tableCode,uid:g.uid,expectedCoordinate:coordinate,result:'correct'});await flush();const id=g.last.id;assert.equal(hs.state.board.revealedCoordinates.length,1);
  g.disconnect();assert.equal(connected,false);assert.equal(gs.state.table.status,'playing');g.connect();await result;await flush();assert.equal(connected,true);assert.equal(g.last.id,id);assert.equal(hs.state.board.revealedCoordinates.length,1);off();hs.dispose();gs.dispose();
});
test('adaptador: rechaza coordenada obsoleta, cancelación y aislamiento de datos',async t=>{
  const {h,g,tableCode}=await setup(t);const gs=observe(g,tableCode);await flush();const coord=gs.state.participant.currentCoordinate;
  gs.state.participant.currentCoordinate='X9';let current;const off=g.s.subscribeToParticipant({tableCode,uid:g.uid,onParticipantChanged:v=>current=v});await flush();assert.equal(current.currentCoordinate,coord);
  await assert.rejects(g.s.resolveCurrentCoordinate({tableCode,uid:g.uid,result:'correct'}),/Falta la coordenada/);await g.s.resolveCurrentCoordinate({tableCode,uid:g.uid,expectedCoordinate:coord,result:'correct'});await assert.rejects(g.s.resolveCurrentCoordinate({tableCode,uid:g.uid,expectedCoordinate:coord,result:'correct'}),/cambió/);
  const before=current;off();await h.s.finishGameManually({tableCode,uid:h.uid});await flush();assert.equal(current,before);gs.dispose();
});
test('adaptador: abandono no equivale a cierre de mesa y permite reingreso',async t=>{
  const {h,g,tableCode}=await setup(t);const gs=observe(g,tableCode);await flush();await g.s.leaveTable({tableCode,uid:g.uid});await flush();assert.equal(gs.state.table.status,'playing');assert.equal(gs.state.participant,null);
  const r=await g.s.joinTable({tableCode,uid:g.uid,nickname:'Guest'});assert.equal(r.entryType,'request');assert.equal(r.requestType,'rejoin');await h.s.approveJoinRequest({tableCode,hostUid:h.uid,requestUid:g.uid});await flush();assert.ok(gs.state.participant.currentCoordinate);gs.dispose();
});
