import { GAME_FINISH_REASON, PARTICIPANT_ROLE, PARTICIPANT_STATUS, TABLE_STATUS } from '../constants/table.js';
import { generateBoardWords, isValidBoardWords } from '../utils/words.js';

function isValidBoardPreparation(
  boardData,
  gridSize,
) {
  return Boolean(
    boardData
      && boardData.gridSize === gridSize
      && isValidBoardWords(boardData, gridSize),
  );
}

function validateBoardHost({
  tableData,
  uid,
  expectedGridSize,
}) {
  if (!tableData) {
    throw new Error(
      'La mesa no existe.',
    );
  }

  if (tableData.hostUid !== uid) {
    throw new Error(
      'Solamente el anfitrión puede preparar el tablero.',
    );
  }

  if (
    tableData.status
      !== TABLE_STATUS.LOBBY
  ) {
    throw new Error(
      'El tablero sólo puede prepararse antes de iniciar la partida.',
    );
  }

  if (
    tableData.gridSize
      !== expectedGridSize
  ) {
    throw new Error(
      'El tamaño de la grilla cambió durante la operación.',
    );
  }
}

function validateBoardWords(boardWords, gridSize) {
  if (!isValidBoardWords(boardWords, gridSize)) {
    throw new Error('El tablero debe contener palabras oficiales de tarjetas distintas.');
  }
}

function selectBoardPreparation(boardData, gridSize) {
  if (isValidBoardPreparation(boardData, gridSize)) {
    return { columnWords: boardData.columnWords, rowWords: boardData.rowWords, needsWrite: false };
  }
  return { ...generateBoardWords(gridSize), needsWrite: true };
}

function validateManualFinish({ tableData, participantData, uid }) {
  if (tableData.hostUid !== uid) {
    throw new Error(
      'Solamente el anfitrión puede finalizar la partida.',
    );
  }

  if (
    participantData.status
    !== PARTICIPANT_STATUS.ACTIVE
  ) {
    throw new Error(
      'El anfitrión ya no figura como participante activo.',
    );
  }

  if (
    tableData.status !== TABLE_STATUS.PLAYING
  ) {
    throw new Error(
      'La partida no está actualmente en curso.',
    );
  }
}

function getManualFinishUpdate(finishedAt) {
  return { status: TABLE_STATUS.FINISHED, finishedAt, finishReason: GAME_FINISH_REASON.MANUAL };
}

function validateRestart({ tableData, hostParticipantData, hostUid }) {
  if (
    tableData.status
      !== TABLE_STATUS.FINISHED
  ) {
    throw new Error(
      'Sólo puede prepararse otra partida después de finalizar la actual.',
    );
  }

  if (
    tableData.hostUid !== hostUid
    || hostParticipantData.uid
      !== hostUid
    || hostParticipantData.role
      !== PARTICIPANT_ROLE.HOST
    || hostParticipantData.status
      !== PARTICIPANT_STATUS.ACTIVE
  ) {
    throw new Error(
      'Solamente el anfitrión activo puede preparar otra partida.',
    );
  }

}

function getParticipantReset() {
  return { currentCoordinate: null, failedCoordinates: [] };
}

function getRestartTableUpdate(deleteValue) {
  return { status: TABLE_STATUS.LOBBY, startedAt: deleteValue, finishedAt: deleteValue, finishReason: deleteValue };
}

export { isValidBoardPreparation, validateBoardHost, validateBoardWords, selectBoardPreparation, validateManualFinish, getManualFinishUpdate, validateRestart, getParticipantReset, getRestartTableUpdate };
