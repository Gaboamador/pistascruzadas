import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalProtocol, LOCAL_PROTOCOL_VERSION as version } from '../src/services/local/localProtocol.js';

function client(protocol, host = false, token, output) {
  const messages = [];
  const link = protocol[host ? 'connectHost' : 'connectGuest'](text => {
    if (output) output(text);
    messages.push(JSON.parse(text));
  });
  const send = msg => link.receive(JSON.stringify(msg));
  const last = type => messages.findLast(m => m.type === type);
  if (!host) send({type:'hello',version,token});
  let n = 0;
  const request = (operation,args,id=`r${++n}`) => {
    send({type:'request',id,operation,args});
    return messages.findLast(m => m.id === id);
  };
  return {link,send,last,request,messages,subscribe: tableCode => send({type:'subscribe',tableCode})};
}
function fixture(options = {}) {
  let n=0;
  const protocol=createLocalProtocol({randomId:()=>`key${++n}`,...options});
  const host=client(protocol,true), guest=client(protocol);
  const created=host.request('createTable',{nickname:'Host',gridSize:3});
  assert.equal(created.ok,true);
  const {tableCode}=created.result;
  host.subscribe(tableCode); guest.subscribe(tableCode);
  const run=(c,op,args={},id)=>c.request(op,{tableCode,...args},id);
  const join=c=>run(c,'joinTable',{nickname:'Guest'});
  assert.equal(join(guest).ok,true);
  const start=()=>{assert.equal(run(host,'ensureBoardPreparation',{gridSize:3}).ok,true);assert.equal(run(host,'startGame').ok,true);};
  return {protocol,host,guest,tableCode,run,join,start};
}
test('protocolo: saludo obligatorio, versión y tokens inválidos',()=>{
  const p=createLocalProtocol();const received=[];const l=p.connectGuest(t=>received.push(JSON.parse(t)));
  l.receive('{');assert.equal(received.at(-1).code,'invalid-message');
  l.receive(JSON.stringify({type:'request',id:'x',operation:'createTable',args:{}}));assert.equal(received.at(-1).code,'handshake-required');
  l.receive(JSON.stringify({type:'hello',version:99}));assert.equal(received.at(-1).code,'handshake-required');
  l.receive(JSON.stringify({type:'hello',version,token:'unknown'}));assert.equal(received.at(-1).code,'invalid-token');
  l.receive(JSON.stringify({type:'hello',version,uid:'host',role:'host'}));assert.notEqual(received.at(-1).uid,'host');assert.ok(received.at(-1).token);
});
test('protocolo: host reservado y argumentos no pueden suplantar actor',()=>{
  const f=fixture();const result=f.run(f.guest,'updateTableGridSize',{gridSize:4,uid:'host',hostUid:'host'});
  assert.equal(result.ok,false);assert.equal(f.host.last('snapshot').snapshot.table.gridSize,3);
  assert.equal(f.host.last('welcome').token,undefined);
  assert.notEqual(f.guest.last('welcome').uid,'host');
});
test('protocolo: snapshots personalizados y revisiones en tiempo real',()=>{
  const f=fixture();f.start();const h=f.host.last('snapshot'),g=f.guest.last('snapshot');
  assert.equal(h.revision,g.revision);assert.notEqual(h.snapshot.participant.currentCoordinate,g.snapshot.participant.currentCoordinate);
  assert.equal(g.snapshot.setup,null);assert.ok(h.snapshot.setup);
  assert.equal(g.snapshot.gameState,undefined);assert.equal(g.snapshot.participants,undefined);
  assert.equal(f.run(f.guest,'resolveCurrentCoordinate',{expectedCoordinate:g.snapshot.participant.currentCoordinate,result:'failed',clue:'privada'}).ok,true);
  assert.ok(JSON.stringify(f.guest.last('snapshot')).includes('privada'));assert.ok(!JSON.stringify(f.host.last('snapshot')).includes('privada'));
  assert.equal(f.host.last('snapshot').revision,h.revision+1);
});
test('protocolo: solicitud pendiente aislada, aprobación y actualización',()=>{
  const f=fixture();f.start();const c=client(f.protocol);c.subscribe(f.tableCode);assert.equal(c.last('snapshot').snapshot,null);
  assert.equal(f.join(c).ok,true);assert.equal(c.last('snapshot').ownJoinRequest.status,'pending');assert.equal(c.last('snapshot').snapshot,null);
  const uid=c.last('welcome').uid;assert.equal(f.host.last('snapshot').pendingJoinRequests[0].uid,uid);
  assert.deepEqual(f.guest.last('snapshot').pendingJoinRequests,[]);
  assert.equal(f.run(f.host,'approveJoinRequest',{requestUid:uid}).ok,true);assert.equal(c.last('snapshot').ownJoinRequest.status,'approved');assert.ok(c.last('snapshot').snapshot.participant.currentCoordinate);
});
test('protocolo: reintento idéntico no ejecuta dos veces, conflicto rechazado',()=>{
  const f=fixture();f.start();const args={expectedCoordinate:f.guest.last('snapshot').snapshot.participant.currentCoordinate,result:'correct'};
  const first=f.run(f.guest,'resolveCurrentCoordinate',args,'same');assert.equal(first.ok,true);
  const count=f.host.messages.length;assert.deepEqual(f.run(f.guest,'resolveCurrentCoordinate',args,'same'),first);assert.equal(f.host.messages.length,count);
  assert.equal(f.run(f.guest,'resolveCurrentCoordinate',{...args,result:'failed'},'same').code,'request-id-conflict');
});
test('protocolo: reconexión recupera identidad, suscripción y respuesta perdida',()=>{
  const f=fixture();f.start();const token=f.guest.last('welcome').token,uid=f.guest.last('welcome').uid;
  const args={expectedCoordinate:f.guest.last('snapshot').snapshot.participant.currentCoordinate,result:'correct'};
  const first=f.run(f.guest,'resolveCurrentCoordinate',args,'lost');f.guest.link.disconnect();
  const c=client(f.protocol,false,token);assert.equal(c.last('welcome').uid,uid);assert.equal(c.last('welcome').recovered,true);
  assert.equal(c.last('snapshot').revision,first.revision);assert.deepEqual(f.run(c,'resolveCurrentCoordinate',args,'lost'),first);
});
test('protocolo: sustituir conexión invalida la anterior sin borrar sesión',()=>{
  const f=fixture();const c=client(f.protocol,false,f.guest.last('welcome').token);assert.equal(f.guest.last('replaced').type,'replaced');
  const before=f.host.messages.length;f.run(f.guest,'leaveTable');assert.equal(f.host.messages.length,before);
  f.guest.link.disconnect();assert.equal(f.run(c,'leaveTable',{},'leave-new').ok,true);assert.equal(c.last('snapshot').snapshot,null);
});
test('protocolo: errores de negocio conservan código y no difunden cambios',()=>{
  const f=fixture();const c=client(f.protocol);const before=f.host.messages.length;
  const err=c.request('joinTable',{tableCode:'WRONG',nickname:'Guest'},'bad');assert.equal(err.error.code,'table-not-found');
  assert.deepEqual(c.request('joinTable',{tableCode:'WRONG',nickname:'Guest'},'bad'),err);assert.equal(f.host.messages.length,before);
});
test('protocolo: suscripción acotada a mesa, baja y cierre de mesa',()=>{
  const f=fixture();f.guest.subscribe('WRONG');assert.equal(f.guest.last('snapshot').snapshot,null);
  f.guest.subscribe(f.tableCode);assert.ok(f.guest.last('snapshot').snapshot);
  f.guest.send({type:'unsubscribe'});const before=f.guest.messages.length;
  assert.equal(f.run(f.host,'updateTableGridSize',{gridSize:4}).ok,true);assert.equal(f.guest.messages.length,before);
  f.guest.subscribe(f.tableCode);assert.equal(f.run(f.host,'deleteTable').ok,true);assert.equal(f.guest.last('snapshot').snapshot,null);
});
test('protocolo: fallo de transporte aislado, ping, límites y cierre',()=>{
  const f=fixture({maxGuests:2});let fail=false;
  const c=client(f.protocol,false,undefined,()=>{if(fail)throw new Error('red');});c.subscribe(f.tableCode);f.join(c);fail=true;
  const result=f.run(f.host,'updateTableGridSize',{gridSize:4});assert.equal(result.ok,true);assert.equal(f.guest.last('snapshot').snapshot.table.gridSize,4);
  f.guest.send({type:'ping',id:'p'});assert.equal(f.guest.last('pong').id,'p');
  assert.equal(client(f.protocol).last('error').code,'session-limit');
  f.protocol.close();assert.throws(()=>client(f.protocol),/cerrado/);
  const limited=createLocalProtocol({maxRequests:1});const h=client(limited,true);const first=h.request('createTable',{nickname:'Host',gridSize:3},'one');assert.equal(first.ok,true);
  assert.equal(h.request('updateTableGridSize',{tableCode:first.result.tableCode,gridSize:4},'two').code,'request-limit');assert.deepEqual(h.request('createTable',{nickname:'Host',gridSize:3},'one'),first);
});
test('protocolo: una confirmación perdida por fallo de salida se recupera sin repetir la acción',()=>{
  const f=fixture();let fail=false;
  const c=client(f.protocol,false,undefined,text=>{if(fail&&JSON.parse(text).type==='response')throw new Error('ACK perdido');});
  c.subscribe(f.tableCode);assert.equal(f.join(c).ok,true);f.start();
  const token=c.last('welcome').token;
  const args={expectedCoordinate:c.last('snapshot').snapshot.participant.currentCoordinate,result:'correct'};
  fail=true;assert.equal(f.run(c,'resolveCurrentCoordinate',args,'lost-ack'),undefined);
  const revision=f.host.last('snapshot').revision;
  const recovered=client(f.protocol,false,token);
  const replay=f.run(recovered,'resolveCurrentCoordinate',args,'lost-ack');
  assert.equal(replay.ok,true);assert.equal(replay.revision,revision);assert.equal(f.host.last('snapshot').revision,revision);
});
