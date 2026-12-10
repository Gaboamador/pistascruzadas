import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as domain from '../src/domain/tableLifecycle.js';

const host = { uid: 'h', role: 'host', status: 'active' };
const player = { uid: 'p', role: 'player', status: 'active', currentCoordinate: 'A1' };
const left = { ...player, status: 'left', currentCoordinate: null };
const table = { hostUid: 'h', status: 'playing' };

test('código de mesa y registros públicos y privados', () => {
  for (let i = 0; i < 100; i++) assert.match(domain.generateTableCode(), /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  const args = { uid: 'p', nickname: 'Pepe', role: 'player', joinedAt: 42 };
  assert.deepEqual(domain.getPublicPlayerData(args), { ...args, status: 'active' });
  assert.deepEqual(domain.getParticipantData(args), { ...args, status: 'active', currentCoordinate: null, failedCoordinates: [] });
});
test('sólo el anfitrión cambia la grilla en lobby', () => {
  assert.doesNotThrow(() => domain.validateGridChange({ tableData: {...table, status: 'lobby'}, uid: 'h' }));
  assert.throws(() => domain.validateGridChange({ tableData: table, uid: 'h' }), /antes de iniciar/);
  assert.throws(() => domain.validateGridChange({ tableData: table, uid: 'p' }), /anfitrión/);
});
test('solicitud de ingreso y reingreso según registros previos', () => {
  assert.equal(domain.getJoinRequestType({ participantData: null, playerData: null }), 'join');
  assert.equal(domain.getJoinRequestType({ participantData: left, playerData: left }), 'rejoin');
  for (const args of [{participantData: left, playerData: null}, {participantData: player, playerData: player}, {participantData: {...left, currentCoordinate: 'A1'}, playerData: left}]) {
    assert.throws(() => domain.getJoinRequestType(args), {code: 'invalid-participant-state'});
  }
});
test('sólo el anfitrión activo resuelve solicitudes en juego', () => {
  assert.doesNotThrow(() => domain.validateHost({ tableData: table, hostParticipantData: host, hostUid: 'h' }));
  assert.throws(() => domain.validateHost({ tableData: table, hostParticipantData: player, hostUid: 'p' }), /anfitrión/);
  assert.throws(() => domain.validateHost({ tableData: {...table, status: 'finished'}, hostParticipantData: host, hostUid: 'h' }), /curso/);
});
test('solicitudes deben estar pendientes y corresponder al jugador', () => {
  assert.doesNotThrow(() => domain.validatePendingRequest({ joinRequestData: {uid:'p',status:'pending'}, requestUid:'p' }));
  for (const data of [{uid:'x',status:'pending'}, {uid:'p',status:'approved'}, {uid:'p',status:'rejected'}]) assert.throws(() => domain.validatePendingRequest({joinRequestData:data,requestUid:'p'}), /resuelta/);
});
test('aprobación distingue ingreso nuevo de reingreso', () => {
  assert.equal(domain.validateRequestType({joinRequestData:{},playerData:null}), 'join');
  assert.equal(domain.validateRequestType({joinRequestData:{type:'rejoin'},playerData:left}), 'rejoin');
  for (const [type, data] of [['join',left],['rejoin',null],['rejoin',player],['invalid',null]]) assert.throws(() => domain.validateRequestType({joinRequestData:{type},playerData:data}));
});
test('incorporación consume una coordenada sin mutar el mazo ni el contador', () => {
  const state = Object.freeze({availableCoordinates:Object.freeze(['A1','B1']),remainingCoordinateCount:4});
  assert.deepEqual(domain.assignJoinCoordinate(state), {assignedCoordinate:'A1',remainingAvailableCoordinates:['B1']});
  assert.equal(state.remainingCoordinateCount,4);
  assert.throws(() => domain.assignJoinCoordinate({availableCoordinates:[],remainingCoordinateCount:4}), /No quedan/);
  assert.throws(() => domain.assignJoinCoordinate({availableCoordinates:['A1'],remainingCoordinateCount:null}), /inválido/);
});
test('abandono permitido para jugador activo pero no anfitrión', () => {
  for (const status of ['lobby','playing','finished']) assert.doesNotThrow(() => domain.validateLeave({tableData:{...table,status},participantData:player,uid:'p'}));
  assert.throws(() => domain.validateLeave({tableData:table,participantData:host,uid:'h'}), /anfitrión/);
  assert.throws(() => domain.validateLeave({tableData:table,participantData:left,uid:'p'}), /activo/);
});
test('abandono devuelve coordenada al final del mazo sin duplicarla', () => {
  const stateData = Object.freeze({availableCoordinates:Object.freeze(['B1']),discardedCoordinates:Object.freeze(['C1'])});
  assert.deepEqual(domain.returnCoordinate({stateData,currentCoordinate:'A1'}), ['B1','A1']);
  for (const coordinate of ['B1','C1']) assert.throws(() => domain.returnCoordinate({stateData,currentCoordinate:coordinate}), /procesada o disponible/);
});
test('cierre reservado al anfitrión activo en lobby o partida finalizada', () => {
  for (const status of ['lobby','finished']) assert.doesNotThrow(() => domain.validateClose({tableData:{...table,status},hostParticipantData:host,hostUid:'h'}));
  assert.throws(() => domain.validateClose({tableData:table,hostParticipantData:host,hostUid:'h'}), /sólo puede cerrarse/);
  assert.throws(() => domain.validateClose({tableData:{...table,status:'finished'},hostParticipantData:player,hostUid:'p'}), /anfitrión/);
});
