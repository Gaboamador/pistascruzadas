// Contrato público de servicios del juego.
// Etapa 1: el único motor activo sigue siendo Firebase.
// Conservar firmas, errores y retornos síncronos de las suscripciones.
// La selección de motor se incorporará aquí o en su proveedor en otra etapa.

export {
  deleteCurrentAnonymousUser,
  signInAnonymousUser,
  subscribeToAuthState,
  waitForAuthenticatedUser,
} from './firebase/authService.js';

export {
  ensureBoardPreparation,
  saveBoardPreparation,
  subscribeToBoardPreparation,
} from './firebase/boardPreparationService.js';

export {
  COORDINATE_RESULT,
  normalizeClue,
  resolveCurrentCoordinate,
} from './firebase/coordinateService.js';

export {
  closeTable,
} from './firebase/deleteTableService.js';

export {
  finishGameManually,
} from './firebase/finishGameService.js';

export {
  subscribeToGameBoard,
} from './firebase/gameBoardService.js';

export {
  generateCoordinates,
  startGame,
} from './firebase/gameService.js';

export {
  approveJoinRequest,
  rejectJoinRequest,
  subscribeToOwnJoinRequest,
  subscribeToPendingJoinRequests,
} from './firebase/joinRequestService.js';

export {
  leaveTable,
} from './firebase/leaveTableService.js';

export {
  restartFinishedTable,
} from './firebase/restartTableService.js';

export {
  subscribeToParticipant,
  subscribeToPlayers,
  subscribeToTable,
} from './firebase/tableRoomService.js';

export {
  JOIN_TABLE_ENTRY_TYPES,
  JOIN_TABLE_ERROR_CODES,
  JoinTableError,
  createTable,
  joinTable,
  updateTableGridSize,
} from './firebase/tableService.js';
