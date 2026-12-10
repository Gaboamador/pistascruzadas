import { JOIN_REQUEST_STATUS, JOIN_REQUEST_TYPE, TABLE_STATUS, PARTICIPANT_ROLE, PARTICIPANT_STATUS, GAME_FINISH_REASON, NICKNAME_MIN_LENGTH, NICKNAME_MAX_LENGTH } from '../../constants/table.js';
import { generateTableCode, getParticipantData, getPublicPlayerData, validateGridChange, validateClose, validateLeave, returnCoordinate, validateHost, validatePendingRequest, validateRequestType, assignJoinCoordinate, getJoinRequestType, JoinTableError, JOIN_TABLE_ERROR_CODES, JOIN_TABLE_ENTRY_TYPES } from '../../domain/tableLifecycle.js';
import { validateBoardHost, selectBoardPreparation, validateBoardWords, validateManualFinish, getManualFinishUpdate, validateRestart, getParticipantReset } from '../../domain/gameLifecycle.js';
import { validateBoardPreparation, dealCoordinates } from '../../domain/gameSetup.js';
import { COORDINATE_RESULT, normalizeClue, validateCoordinateResult, validateFailedClue, planCoordinateResolution } from '../../domain/coordinateResolution.js';

// One table per host. This module is not a network endpoint: actorUid must
// come from an authenticated transport, never from an untrusted payload.
// All commands are synchronous; commit only after successful validation.
export function createLocalGameEngine({ hostUid, now = Date.now } = {}) {
  if (typeof hostUid !== 'string' || !hostUid) throw new Error('Falta la identidad del anfitrión.');
  let room = null;
  let revision = 0;
  const copy = value => structuredClone(value);
  function requireHost(uid) {
    if (uid !== hostUid) throw new Error('Solamente el anfitrión puede realizar esta operación.');
  }
  function validateGrid(gridSize) {
    if (![3, 4, 5].includes(gridSize)) throw new Error('Grilla inválida.');
  }
  function validateNickname(nickname) {
    if (typeof nickname !== 'string' || nickname.trim().length < NICKNAME_MIN_LENGTH || nickname.trim().length > NICKNAME_MAX_LENGTH) throw new Error('Nombre inválido.');
    return nickname.trim();
  }
  function addPlayer(draft, uid, nickname, role) {
    const data = { uid, nickname: validateNickname(nickname), role, joinedAt: now() };
    draft.participants.set(uid, getParticipantData(data));
    draft.players.set(uid, getPublicPlayerData(data));
  }
  function active(draft, uid) {
    const participant = draft.participants.get(uid);
    if (participant?.status !== PARTICIPANT_STATUS.ACTIVE) throw new Error('No sos un participante activo.');
    return participant;
  }
  function execute(actorUid, operation, args = {}) {
    if (typeof actorUid !== 'string' || !actorUid) throw new Error('No hay un usuario autenticado.');
    if (operation === 'createTable') {
      requireHost(actorUid);
      if (room) throw new Error('Ya existe una mesa local.');
      validateGrid(args.gridSize);
      const draft = { table: { code: generateTableCode(), hostUid, gridSize: args.gridSize, status: TABLE_STATUS.LOBBY, createdAt: now() }, participants: new Map(), players: new Map(), joinRequests: new Map(), setup: null, board: null, gameState: null };
      addPlayer(draft, actorUid, args.nickname, PARTICIPANT_ROLE.HOST);
      room = draft;
      revision++;
      return { tableCode: room.table.code };
    }
    if (!room || args.tableCode !== room.table.code) {
      if (operation === 'joinTable') throw new JoinTableError(JOIN_TABLE_ERROR_CODES.TABLE_NOT_FOUND, 'La mesa no existe.');
      throw new Error('La mesa no existe.');
    }
    const draft = copy(room);
    const table = draft.table;
    let result;
    switch (operation) {
      case 'joinTable': {
        if (table.status === TABLE_STATUS.FINISHED) throw new JoinTableError(JOIN_TABLE_ERROR_CODES.TABLE_FINISHED, 'La partida ya terminó.');
        const participant = draft.participants.get(actorUid);
        const player = draft.players.get(actorUid);
        if (table.status === TABLE_STATUS.LOBBY) {
          const wasReactivated = participant?.status === PARTICIPANT_STATUS.LEFT;
          if (!participant) addPlayer(draft, actorUid, args.nickname, PARTICIPANT_ROLE.PLAYER);
          else if (wasReactivated) {
            const nickname = validateNickname(args.nickname);
            Object.assign(participant, { nickname, status: PARTICIPANT_STATUS.ACTIVE });
            Object.assign(player, { nickname, status: PARTICIPANT_STATUS.ACTIVE });
          }
          result = { tableCode: table.code, entryType: JOIN_TABLE_ENTRY_TYPES.DIRECT, participantRole: draft.participants.get(actorUid).role, wasReactivated };
        } else if (table.status === TABLE_STATUS.PLAYING) {
          if (participant?.status === PARTICIPANT_STATUS.ACTIVE) {
            result = { tableCode: table.code, entryType: JOIN_TABLE_ENTRY_TYPES.DIRECT, participantRole: participant.role, wasReactivated: false };
          } else {
            const requestType = getJoinRequestType({ participantData: participant, playerData: player });
            draft.joinRequests.set(actorUid, { uid: actorUid, nickname: validateNickname(args.nickname), type: requestType, status: JOIN_REQUEST_STATUS.PENDING, requestedAt: now() });
            result = { tableCode: table.code, entryType: JOIN_TABLE_ENTRY_TYPES.REQUEST, requestType, participantRole: PARTICIPANT_ROLE.PLAYER, wasReactivated: false };
          }
        } else throw new JoinTableError(JOIN_TABLE_ERROR_CODES.INVALID_PARTICIPANT_STATE, 'La mesa no admite nuevos ingresos.');
        break;
      }
      case 'leaveTable': {
        const participant = active(draft, actorUid);
        validateLeave({ tableData: table, participantData: participant, uid: actorUid });
        if (table.status === TABLE_STATUS.PLAYING && participant.currentCoordinate) {
          draft.gameState.availableCoordinates = returnCoordinate({ stateData: draft.gameState, currentCoordinate: participant.currentCoordinate });
        }
        Object.assign(participant, { status: PARTICIPANT_STATUS.LEFT, currentCoordinate: null });
        draft.players.get(actorUid).status = PARTICIPANT_STATUS.LEFT;
        break;
      }
      case 'approveJoinRequest':
      case 'rejectJoinRequest': {
        requireHost(actorUid);
        validateHost({ tableData: table, hostParticipantData: active(draft, actorUid), hostUid: actorUid });
        const request = draft.joinRequests.get(args.requestUid);
        if (!request) throw new Error('La solicitud ya no existe.');
        validatePendingRequest({ joinRequestData: request, requestUid: args.requestUid });
        const approved = operation === 'approveJoinRequest';
        if (approved) {
          const uid = args.requestUid;
          const player = draft.players.get(uid);
          const type = validateRequestType({ joinRequestData: request, playerData: player });
          const { assignedCoordinate, remainingAvailableCoordinates } = assignJoinCoordinate(draft.gameState);
          if (type === JOIN_REQUEST_TYPE.JOIN) addPlayer(draft, uid, request.nickname, PARTICIPANT_ROLE.PLAYER);
          else {
            Object.assign(draft.participants.get(uid), { nickname: request.nickname, status: PARTICIPANT_STATUS.ACTIVE });
            Object.assign(player, { nickname: request.nickname, status: PARTICIPANT_STATUS.ACTIVE });
          }
          draft.participants.get(uid).currentCoordinate = assignedCoordinate;
          draft.gameState.availableCoordinates = remainingAvailableCoordinates;
        }
        Object.assign(request, { status: approved ? JOIN_REQUEST_STATUS.APPROVED : JOIN_REQUEST_STATUS.REJECTED, resolvedAt: now(), resolvedBy: actorUid });
        break;
      }
      case 'updateTableGridSize':
        validateGridChange({ tableData: table, uid: actorUid });
        validateGrid(args.gridSize);
        table.gridSize = args.gridSize;
        break;
      case 'ensureBoardPreparation': {
        validateBoardHost({ tableData: table, uid: actorUid, expectedGridSize: args.gridSize });
        const { needsWrite, ...words } = selectBoardPreparation(draft.setup, args.gridSize);
        if (needsWrite) draft.setup = { ...words, gridSize: args.gridSize, updatedAt: now() };
        result = words;
        break;
      }
      case 'saveBoardPreparation':
        validateBoardHost({ tableData: table, uid: actorUid, expectedGridSize: args.gridSize });
        validateBoardWords(args.boardWords, args.gridSize);
        draft.setup = { gridSize: args.gridSize, columnWords: args.boardWords.columnWords, rowWords: args.boardWords.rowWords, updatedAt: now() };
        break;
      case 'startGame': {
        requireHost(actorUid);
        active(draft, actorUid);
        if (table.status !== TABLE_STATUS.LOBBY) throw new Error('La partida ya fue iniciada o finalizada.');
        validateBoardPreparation(draft.setup, table.gridSize);
        const participants = [...draft.participants.values()].filter(p => p.status === PARTICIPANT_STATUS.ACTIVE);
        const deal = dealCoordinates(table.gridSize, participants.length);
        participants.forEach((p, i) => { p.currentCoordinate = deal.assignedCoordinates[i]; });
        const startedAt = now();
        draft.board = { gridSize: table.gridSize, columnWords: draft.setup.columnWords, rowWords: draft.setup.rowWords, revealedCoordinates: [], startedAt };
        draft.gameState = { gridSize: table.gridSize, availableCoordinates: deal.availableCoordinates, discardedCoordinates: [], remainingCoordinateCount: deal.remainingCoordinateCount, startedAt };
        Object.assign(table, { status: TABLE_STATUS.PLAYING, startedAt });
        break;
      }
      case 'resolveCurrentCoordinate': {
        if (table.status !== TABLE_STATUS.PLAYING) throw new Error('La partida no está actualmente en curso.');
        const participant = active(draft, actorUid);
        if (!participant.currentCoordinate) throw new Error('No tenés una coordenada pendiente.');
        // Reject repeated or stale actions, rather than resolving the next card.
        if (args.expectedCoordinate !== participant.currentCoordinate) throw new Error('La coordenada cambió.');
        validateCoordinateResult(args.result);
        const normalizedClue = normalizeClue(args.clue);
        if (args.result === COORDINATE_RESULT.FAILED) validateFailedClue(normalizedClue);
        const plan = planCoordinateResolution({ boardData: draft.board, stateData: draft.gameState, participantData: participant, result: args.result, normalizedClue });
        if (plan.boardUpdate) Object.assign(draft.board, plan.boardUpdate);
        Object.assign(participant, plan.participantUpdate);
        Object.assign(draft.gameState, plan.stateUpdate);
        if (plan.completed) Object.assign(table, { status: TABLE_STATUS.FINISHED, finishedAt: now(), finishReason: GAME_FINISH_REASON.COMPLETED });
        break;
      }
      case 'finishGame':
        validateManualFinish({ tableData: table, participantData: active(draft, actorUid), uid: actorUid });
        Object.assign(table, getManualFinishUpdate(now()));
        break;
      case 'restartTable':
        validateRestart({ tableData: table, hostParticipantData: active(draft, actorUid), hostUid: actorUid });
        for (const p of draft.participants.values()) Object.assign(p, getParticipantReset());
        table.status = TABLE_STATUS.LOBBY;
        delete table.startedAt;
        delete table.finishedAt;
        delete table.finishReason;
        draft.setup = draft.board = draft.gameState = null;
        draft.joinRequests.clear();
        break;
      case 'deleteTable':
        validateClose({ tableData: table, hostParticipantData: active(draft, actorUid), hostUid: actorUid });
        room = null;
        revision++;
        return;
      default:
        throw new Error('Operación no implementada.');
    }
    room = copy(draft);
    revision++;
    return copy(result);
  }
  // Never expose the internal deck or other participants' private data.
  function getSnapshot(actorUid) {
    if (!room) return { revision, table: null };
    const participant = room.participants.get(actorUid);
    if (participant?.status !== PARTICIPANT_STATUS.ACTIVE) throw new Error('No sos un participante activo.');
    return copy({ revision, table: room.table, players: [...room.players.values()], participant, board: room.board, setup: actorUid === hostUid ? room.setup : null });
  }
  // A pending/left player needs to observe their own request without gaining
  // access to the active players’ snapshots. Never accept a target UID here.
  function getOwnJoinRequest(actorUid, tableCode) {
    if (typeof actorUid !== 'string' || !actorUid) throw new Error('No hay un usuario autenticado.');
    if (!room || room.table.code !== tableCode) return null;
    const request = room.joinRequests.get(actorUid);
    return request ? copy({ id: actorUid, ...request }) : null;
  }
  function getPendingJoinRequests(actorUid, tableCode) {
    requireHost(actorUid);
    if (!room || room.table.code !== tableCode) return [];
    active(room, actorUid);
    return copy([...room.joinRequests.values()].filter(r => r.status === JOIN_REQUEST_STATUS.PENDING).sort((a, b) => a.requestedAt - b.requestedAt).map(r => ({ id: r.uid, ...r })));
  }
  // Firestore permite leer el documento público de mesa a cualquier usuario
  // autenticado. No incluye tablero, participantes ni mazo interno.
  function getPublicTable(actorUid, tableCode) {
    if (typeof actorUid !== 'string' || !actorUid) throw new Error('No hay un usuario autenticado.');
    return room?.table.code === tableCode ? copy(room.table) : null;
  }
  return Object.freeze({ execute, getSnapshot, getOwnJoinRequest, getPendingJoinRequests, getPublicTable });
}
