import { JOIN_REQUEST_STATUS, JOIN_REQUEST_TYPE, PARTICIPANT_ROLE, PARTICIPANT_STATUS, TABLE_CODE_CHARACTERS, TABLE_CODE_LENGTH, TABLE_STATUS } from '../constants/table.js';

const JOIN_TABLE_ERROR_CODES = Object.freeze({
  TABLE_NOT_FOUND: 'table-not-found',
  TABLE_FINISHED: 'table-finished',
  INVALID_PARTICIPANT_STATE:
    'invalid-participant-state',
});

const JOIN_TABLE_ENTRY_TYPES = Object.freeze({
  DIRECT: 'direct',
  REQUEST: 'request',
});

class JoinTableError extends Error {
  constructor(code, message) {
    super(message);

    this.name = 'JoinTableError';
    this.code = code;
  }
}

function generateTableCode() {
  let code = '';

  for (
    let index = 0;
    index < TABLE_CODE_LENGTH;
    index += 1
  ) {
    const randomIndex = Math.floor(
      Math.random()
      * TABLE_CODE_CHARACTERS.length,
    );

    code +=
      TABLE_CODE_CHARACTERS[randomIndex];
  }

  return code;
}

function getParticipantData({
  uid,
  nickname,
  role,
  joinedAt,
}) {
  return {
    uid,
    nickname,
    role,
    status:
      PARTICIPANT_STATUS.ACTIVE,
    currentCoordinate: null,
    failedCoordinates: [],
    joinedAt,
  };
}

function getPublicPlayerData({
  uid,
  nickname,
  role,
  joinedAt,
}) {
  return {
    uid,
    nickname,
    role,
    status:
      PARTICIPANT_STATUS.ACTIVE,
    joinedAt,
  };
}

function validateGridChange({ tableData, uid }) {
  if (
    tableData.hostUid !== uid
  ) {
    throw new Error(
      'Solamente el anfitrión puede cambiar la grilla.',
    );
  }

  if (
    tableData.status
    !== TABLE_STATUS.LOBBY
  ) {
    throw new Error(
      'La grilla sólo puede cambiarse antes de iniciar la partida.',
    );
  }
}

function validateLeave({ tableData, participantData, uid }) {
  if (
    participantData.status
    !== PARTICIPANT_STATUS.ACTIVE
  ) {
    throw new Error(
      'Ya no figurás como jugador activo.',
    );
  }

  if (
    participantData.role
      === PARTICIPANT_ROLE.HOST
    || tableData.hostUid === uid
  ) {
    throw new Error(
      'El anfitrión no puede abandonar sin transferir antes el control de la mesa.',
    );
  }

  if (
    tableData.status !== TABLE_STATUS.LOBBY
    && tableData.status !== TABLE_STATUS.PLAYING
    && tableData.status !== TABLE_STATUS.FINISHED
  ) {
    throw new Error(
      'No se puede salir de la mesa en su estado actual.',
    );
  }
}

function returnCoordinate({ stateData, currentCoordinate }) {
  const availableCoordinates = Array.isArray(
    stateData.availableCoordinates,
  )
    ? stateData.availableCoordinates
    : [];

  const discardedCoordinates = Array.isArray(
    stateData.discardedCoordinates,
  )
    ? stateData.discardedCoordinates
    : [];

  if (
    availableCoordinates.includes(
      currentCoordinate,
    )
    || discardedCoordinates.includes(
      currentCoordinate,
    )
  ) {
    throw new Error(
      'La coordenada actual ya figura procesada o disponible.',
    );
  }
  return [...availableCoordinates, currentCoordinate];
}

function validateClose({ tableData, hostParticipantData, hostUid }) {
  const canCloseCurrentStatus =
    tableData.status
      === TABLE_STATUS.LOBBY
    || tableData.status
      === TABLE_STATUS.FINISHED;

  if (!canCloseCurrentStatus) {
    throw new Error(
      'La mesa sólo puede cerrarse desde el lobby o después de finalizar la partida.',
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
      'Solamente el anfitrión activo puede cerrar la mesa.',
    );
  }
}

function validateHost({
  tableData,
  hostParticipantData,
  hostUid,
}) {
  if (
    tableData.status
    !== TABLE_STATUS.PLAYING
  ) {
    throw new Error(
      'La partida ya no está en curso.',
    );
  }

  if (
    tableData.hostUid !== hostUid
    || hostParticipantData.role
      !== PARTICIPANT_ROLE.HOST
    || hostParticipantData.status
      !== PARTICIPANT_STATUS.ACTIVE
  ) {
    throw new Error(
      'Solamente el anfitrión activo puede resolver solicitudes.',
    );
  }
}

function validatePendingRequest({ joinRequestData, requestUid }) {
  if (
    joinRequestData.uid
      !== requestUid
    || joinRequestData.status
      !== JOIN_REQUEST_STATUS.PENDING
  ) {
    throw new Error(
      'La solicitud ya fue resuelta.',
    );
  }
}

function validateRequestType({ joinRequestData, playerData }) {
  const requestType =
    joinRequestData.type
    ?? JOIN_REQUEST_TYPE.JOIN;

  if (
    requestType
      === JOIN_REQUEST_TYPE.JOIN
    && playerData != null
  ) {
    throw new Error(
      'Este usuario ya tuvo participación en la mesa.',
    );
  }

  if (
    requestType
      === JOIN_REQUEST_TYPE.REJOIN
    && (
      playerData == null
      || playerData.role
        !== PARTICIPANT_ROLE.PLAYER
      || playerData.status
        !== PARTICIPANT_STATUS.LEFT
    )
  ) {
    throw new Error(
      'El jugador ya no está en condiciones de reingresar.',
    );
  }

  if (
    requestType
      !== JOIN_REQUEST_TYPE.JOIN
    && requestType
      !== JOIN_REQUEST_TYPE.REJOIN
  ) {
    throw new Error(
      'El tipo de solicitud es inválido.',
    );
  }
  return requestType;
}

function assignJoinCoordinate(gameStateData) {
  const availableCoordinates =
    Array.isArray(
      gameStateData
        .availableCoordinates,
    )
      ? gameStateData
          .availableCoordinates
      : [];

  if (
    availableCoordinates.length
    === 0
  ) {
    throw new Error(
      'No quedan coordenadas disponibles para incorporar a otro jugador.',
    );
  }

  if (
    !Number.isInteger(
      gameStateData
        .remainingCoordinateCount,
    )
  ) {
    throw new Error(
      'El contador de coordenadas pendientes es inválido.',
    );
  }

  const [
    assignedCoordinate,
    ...remainingAvailableCoordinates
  ] = availableCoordinates;
  return { assignedCoordinate, remainingAvailableCoordinates };
}

function getJoinRequestType({ participantData, playerData }) {
  let requestType =
    JOIN_REQUEST_TYPE.JOIN;

  if (
    participantData != null
    || playerData != null
  ) {
    if (
      participantData == null
      || playerData == null
    ) {
      throw new JoinTableError(
        JOIN_TABLE_ERROR_CODES.INVALID_PARTICIPANT_STATE,
        'Los registros anteriores del jugador están incompletos.',
      );
    }

    if (
      participantData.role
        !== PARTICIPANT_ROLE.PLAYER
      || playerData.role
        !== PARTICIPANT_ROLE.PLAYER
      || participantData.status
        !== PARTICIPANT_STATUS.LEFT
      || playerData.status
        !== PARTICIPANT_STATUS.LEFT
      || participantData.currentCoordinate
        !== null
    ) {
      throw new JoinTableError(
        JOIN_TABLE_ERROR_CODES.INVALID_PARTICIPANT_STATE,
        'El jugador no está en condiciones de solicitar el reingreso.',
      );
    }

    requestType =
      JOIN_REQUEST_TYPE.REJOIN;
  }
  return requestType;
}

export { JOIN_TABLE_ENTRY_TYPES, JOIN_TABLE_ERROR_CODES, JoinTableError, getJoinRequestType, generateTableCode, getParticipantData, getPublicPlayerData, validateGridChange, validateLeave, returnCoordinate, validateClose, validateHost, validatePendingRequest, validateRequestType, assignJoinCoordinate };
