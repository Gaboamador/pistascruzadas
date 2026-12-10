import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNativeEngine } from '../src/services/local/nativeEngineEntry.js';
import { createDiagnosticClient } from '../android/app/src/main/assets/local-diagnostic/app.js';
import { randomUUID } from 'node:crypto';

function fixture() {
  const outputs = new Map(), messages = new Map(), errors = [];
  const target = {};
  let ready = false;
  const dispose = installNativeEngine({
    ready: () => { ready = true; }, randomId: randomUUID,
    failure: message => errors.push(message),
    send(id, text) {
      if (!messages.has(id)) messages.set(id, []);
      messages.get(id).push(JSON.parse(text));
      // Android marshals JavaScript bridge output to the main looper.
      queueMicrotask(() => outputs.get(id)?.receive(text));
    },
  }, target);
  const dispatch = (command, id, text = '') => target.localEngineDispatch(command, id, text);
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const client = (id, host = false, token = '') => {
    const c = createDiagnosticClient({ sendText: text => dispatch('message', id, text), idFactory: randomUUID, timeout: 500 });
    outputs.set(id, c);
    dispatch(host ? 'host' : 'open', id);
    if (!host) dispatch('message', id, JSON.stringify({type:'hello',version:1,token}));
    return c;
  };
  const last = (id, type) => messages.get(id)?.findLast(message => message.type === type);
  return { ready, errors, dispose, dispatch, client, last, flush, messages };
}
async function game() {
  const f = fixture(), host = f.client('native-host', true), guest = f.client('socket-1');
  await f.flush();
  const created = await host.request('createTable', { nickname:'Host',gridSize:3 });
  const {tableCode} = created.result;
  await host.subscribe(tableCode);
  await guest.request('joinTable',{tableCode,nickname:'Guest'});
  await guest.subscribe(tableCode);
  await host.request('ensureBoardPreparation',{tableCode,gridSize:3});
  await host.request('startGame',{tableCode});
  await f.flush();
  return {...f,host,guest,tableCode};
}
test('runtime nativo: autoprueba de dominio y puente host ping/pong', async () => {
  const f = fixture(); assert.equal(f.ready,true);
  const host = f.client('native-host',true); await f.flush(); assert.equal(host.getState().uid,'host');
  await host.ping(); await f.flush(); assert.equal(f.last('native-host','pong').type,'pong'); assert.ok(host.getState().latency >= 0);
  assert.deepEqual(f.errors,[]); f.dispose();
});
test('runtime nativo: partida real, cambios de host e invitado y privacidad',async()=>{
  const f=await game(); const h=f.host.getState().snapshot,g=f.guest.getState().snapshot;
  assert.equal(h.table.status,'playing');assert.notEqual(h.participant.currentCoordinate,g.participant.currentCoordinate);assert.equal(g.setup,null);
  assert.ok(g.players.every(p=>!('currentCoordinate' in p)));
  await f.host.request('resolveCurrentCoordinate',{tableCode:f.tableCode,expectedCoordinate:h.participant.currentCoordinate,result:'correct'}); await f.flush();
  assert.equal(f.guest.getState().snapshot.board.revealedCoordinates.length,1);
  await f.guest.request('resolveCurrentCoordinate',{tableCode:f.tableCode,expectedCoordinate:g.participant.currentCoordinate,result:'failed',clue:'privada'}); await f.flush();
  assert.equal(f.guest.getState().snapshot.participant.failedCoordinates[0].clue,'privada');
  assert.ok(!JSON.stringify(f.host.getState().snapshot).includes('privada'));
  assert.deepEqual(f.errors,[]);f.dispose();
});
test('runtime nativo: retransmisión conserva revisión y no ejecuta nuevamente',async()=>{
  const f=await game();const coord=f.guest.getState().snapshot.participant.currentCoordinate;
  const result=await f.guest.request('resolveCurrentCoordinate',{tableCode:f.tableCode,expectedCoordinate:coord,result:'correct'});await f.flush();
  const before=f.host.getState().snapshot;assert.deepEqual(await f.guest.retryLast(),result);await f.flush();assert.deepEqual(f.host.getState().snapshot,before);f.dispose();
});
test('runtime nativo: reanudación con token y snapshot privado',async()=>{
  const f=await game(), token=f.last('socket-1','welcome').token, before=f.guest.getState();
  f.dispatch('close','socket-1');f.guest.disconnect();
  const recovered=f.client('socket-2',false,token);await f.flush();await recovered.subscribe(f.tableCode);await f.flush();
  assert.equal(recovered.getState().uid,before.uid);assert.equal(recovered.getState().recovered,true);assert.deepEqual(recovered.getState().snapshot,before.snapshot);f.dispose();
});
test('runtime nativo: el invitado no puede usar el UID del anfitrión',async()=>{
  const f=await game();await assert.rejects(f.guest.request('finishGame',{tableCode:f.tableCode,uid:'host'}),/anfitrión/i);
  assert.equal(f.host.getState().snapshot.table.status,'playing');f.dispose();
});
test('runtime nativo: reinicio y cierre notifican a todos',async()=>{
  const f=await game();await f.host.request('finishGame',{tableCode:f.tableCode});await f.flush();assert.equal(f.guest.getState().snapshot.table.status,'finished');
  await f.host.request('restartTable',{tableCode:f.tableCode});await f.flush();assert.equal(f.guest.getState().snapshot.participant.currentCoordinate,null);
  await f.host.request('deleteTable',{tableCode:f.tableCode});await f.flush();assert.equal(f.guest.getState().snapshot,null);f.dispose();
});
test('runtime nativo: destruir y crear instancia descarta sesiones y estado anterior',async()=>{
  const f=await game(), token=f.last('socket-1','welcome').token;f.dispose();
  const next=fixture(), guest=next.client('socket-new',false,token);await next.flush();assert.equal(guest.getState().connected,false);assert.equal(next.last('socket-new','error').code,'invalid-token');
  const host=next.client('native-host',true);await next.flush();assert.ok((await host.request('createTable',{nickname:'Host',gridSize:3})).ok);next.dispose();
});
