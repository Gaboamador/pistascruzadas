import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createLocalProtocol } from '../src/services/local/localProtocol.js';
import { isGuestOrigin, wifiPayload, invitationUrl, startHostTransport, startGuestTransport } from '../src/services/local/localTransport.js';
import { configureServices, getServices, connectionMessage } from '../src/services/serviceRuntime.js';

const flush = async () => { for (let i=0;i<20;i++) await Promise.resolve(); };
function fixture(t) {
  const protocol = createLocalProtocol({ randomId: randomUUID });
  const listeners = new Map();
  const emit = (name,event) => { for(const fn of listeners.get(name)||[]) fn(event); };
  let hostLink, active=false;
  const plugin = {
    async addListener(name,fn) { if(!listeners.has(name)) listeners.set(name,new Set()); listeners.get(name).add(fn); return {remove:async()=>listeners.get(name).delete(fn)}; },
    async getStatus(){return {active};},
    async start(){active=true; hostLink=protocol.connectHost(text=>queueMicrotask(()=>emit('hostMessage',{text}))); return {active,ssid:'test',password:'12345678'};},
    async hostSend({text}){hostLink.receive(text);},
    async stop(){active=false; hostLink?.disconnect(); emit('hotspotStopped',{reason:'stop'});},
  };
  class Socket {
    static instances=[];
    constructor(url){this.url=url; this.readyState=0; Socket.instances.push(this); this.link=protocol.connectGuest(text=>queueMicrotask(()=>this.onmessage?.({data:text}))); queueMicrotask(()=>{if(this.readyState===0){this.readyState=1;this.onopen?.();}});}
    send(text){this.link.receive(text);}
    close(){if(this.readyState===3)return;this.readyState=3;this.link.disconnect();queueMicrotask(()=>this.onclose?.());}
  }
  const store=new Map(); const storage={getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
  const loc=new URL('http://192.168.1.1:8080/unirse');
  t.after(()=>protocol.close());
  return {plugin,Socket,storage,loc,store,listeners};
}
test('origen local explícito, URL de invitación y escape de credenciales QR',()=>{
  assert.equal(isGuestOrigin(new URL('http://192.168.1.1:8080/')),true);
  assert.equal(isGuestOrigin(new URL('https://pistascruzadas.netlify.app/')),false);
  assert.equal(isGuestOrigin(new URL('http://localhost:8080/')),false);
  assert.equal(wifiPayload('a;b','x:y\\z"'), 'WIFI:T:WPA;S:a\\;b;P:x\\:y\\\\z\\";;');
  assert.equal(invitationUrl('http://192.168.1.1:8080','ABC123'),'http://192.168.1.1:8080/unirse?code=ABC123');
});
test('transporte host e invitado ejecutan operaciones sobre el mismo motor y recuperan sesión al recargar',async t=>{
  const f=fixture(t);const host=await startHostTransport(f.plugin);t.after(()=>host.stop());
  let guest=startGuestTransport(f);t.after(()=>guest.stop());
  const hu=await host.adapter.services.signInAnonymousUser();const gu=await guest.adapter.services.signInAnonymousUser();
  const {tableCode}=await host.adapter.services.createTable({uid:hu.uid,nickname:'Host',gridSize:3});
  await guest.adapter.services.joinTable({uid:gu.uid,tableCode,nickname:'Guest'});
  await host.adapter.services.ensureBoardPreparation({uid:hu.uid,tableCode,gridSize:3});await host.adapter.services.startGame({uid:hu.uid,tableCode});
  let participant;guest.adapter.services.subscribeToParticipant({tableCode,uid:gu.uid,onParticipantChanged:v=>participant=v});await flush();const coordinate=participant.currentCoordinate;assert.ok(coordinate);
  guest.stop();await flush();guest=startGuestTransport(f);assert.equal((await guest.adapter.services.signInAnonymousUser()).uid,gu.uid);
  guest.adapter.services.subscribeToParticipant({tableCode,uid:gu.uid,onParticipantChanged:v=>participant=v});await flush();assert.equal(participant.currentCoordinate,coordinate);
  await guest.adapter.services.resolveCurrentCoordinate({tableCode,uid:gu.uid,expectedCoordinate:coordinate,result:'correct'});
  let board;host.adapter.services.subscribeToGameBoard({tableCode,onBoardChanged:v=>board=v});await flush();assert.equal(board.revealedCoordinates.length,1);
  await host.adapter.services.finishGameManually({tableCode,uid:hu.uid});await host.adapter.services.closeTable({tableCode,hostUid:hu.uid});
  let table;guest.adapter.services.subscribeToTable({tableCode,onTableChanged:v=>table=v});await flush();assert.equal(table,null);
  await host.stop();assert.equal(host.adapter.isConnected(),false);assert.ok([...f.listeners.values()].every(s=>s.size===0));
});
test('selección de servicios no depende de Firebase y queda fija durante la instancia',()=>{
  const service={createTable() {}};configureServices(service,{mode:'guest'});assert.equal(getServices(),service);assert.equal(connectionMessage('Necesitás conexión a internet para jugar.'),'Necesitás conexión con el anfitrión para jugar.');assert.throws(()=>configureServices({}),/inicializada/);
});

test('diagnóstico de conexión local registra progreso y conserva un registro acotado del anfitrión',async t=>{
  const f=fixture(t);const host=await startHostTransport(f.plugin);t.after(()=>host.stop());
  const progress=[];const guest=startGuestTransport({...f,onProgress:message=>progress.push(message)});t.after(()=>guest.stop());
  await guest.adapter.services.waitForAuthenticatedUser();
  assert.match(progress.join('\n'),/Abriendo WebSocket/);
  assert.match(progress.join('\n'),/WebSocket abierto/);
  assert.match(progress.join('\n'),/Identidad confirmada/);
  for(let i=0;i<110;i++) for(const fn of f.listeners.get('serverLog')) fn({message:`HTTP prueba ${i}`});
  const logs=host.getLogs();assert.equal(logs.length,100);assert.match(logs[0],/HTTP prueba 10$/);assert.match(logs.at(-1),/HTTP prueba 109$/);
  logs.length=0;assert.equal(host.getLogs().length,100);
});

test('una invitación nueva en la misma dirección recupera automáticamente un token vencido antes de autenticar', async t => {
  const f=fixture(t);
  f.storage.setItem('pistas-local-session-v1','token-de-otro-servidor');
  const messages=[];
  const guest=startGuestTransport({...f,onProgress:msg=>messages.push(msg)});t.after(()=>guest.stop());
  const user=await guest.adapter.services.waitForAuthenticatedUser();
  assert.ok(user.uid);
  assert.notEqual(f.storage.getItem('pistas-local-session-v1'),'token-de-otro-servidor');
  assert.match(messages.join('\n'),/sesión anterior terminó/);
  assert.equal(f.Socket.instances.length,1);
});
