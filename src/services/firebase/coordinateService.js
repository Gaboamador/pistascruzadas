import {
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';

import {
  GAME_FINISH_REASON,
  PARTICIPANT_STATUS,
  TABLE_STATUS,
} from '@/constants/table';
import { db } from '@/services/firebase/firebase';
import {
  COORDINATE_RESULT,
  normalizeClue,
  validateCoordinateResult,
  validateFailedClue,
  planCoordinateResolution,
} from '@/domain/coordinateResolution';

async function resolveCurrentCoordinate({
  tableCode,
  uid,
  result,
  clue = '',
}) {
  if (!tableCode || !uid) {
    throw new Error(
      'Faltan datos para procesar la coordenada.',
    );
  }

  validateCoordinateResult(result);

  const normalizedClue =
    normalizeClue(clue);

  if (
    result
      === COORDINATE_RESULT.FAILED
  ) {
    validateFailedClue(
      normalizedClue,
    );
  }

  const tableReference = doc(
    db,
    'tables',
    tableCode,
  );

  const participantReference = doc(
    db,
    'tables',
    tableCode,
    'participants',
    uid,
  );

  const gameBoardReference = doc(
    db,
    'tables',
    tableCode,
    'game',
    'board',
  );

  const gameStateReference = doc(
    db,
    'tables',
    tableCode,
    'game',
    'state',
  );

  await runTransaction(
    db,
    async (transaction) => {
      const [
        tableSnapshot,
        participantSnapshot,
        boardSnapshot,
        stateSnapshot,
      ] = await Promise.all([
        transaction.get(
          tableReference,
        ),
        transaction.get(
          participantReference,
        ),
        transaction.get(
          gameBoardReference,
        ),
        transaction.get(
          gameStateReference,
        ),
      ]);

      if (!tableSnapshot.exists()) {
        throw new Error(
          'La mesa no existe.',
        );
      }

      if (
        tableSnapshot.data().status
          !== TABLE_STATUS.PLAYING
      ) {
        throw new Error(
          'La partida no está actualmente en curso.',
        );
      }

      if (
        !participantSnapshot.exists()
      ) {
        throw new Error(
          'No encontramos tu participación en la mesa.',
        );
      }

      const participantData =
        participantSnapshot.data();

      if (
        participantData.status
          !== PARTICIPANT_STATUS.ACTIVE
      ) {
        throw new Error(
          'Ya no figurás como jugador activo.',
        );
      }

      const currentCoordinate =
        participantData.currentCoordinate;

      if (!currentCoordinate) {
        throw new Error(
          'No tenés una coordenada pendiente.',
        );
      }

      if (!boardSnapshot.exists()) {
        throw new Error(
          'No encontramos el tablero de la partida.',
        );
      }

      if (!stateSnapshot.exists()) {
        throw new Error(
          'No encontramos el estado de la partida.',
        );
      }

      const boardData =
        boardSnapshot.data();

      const stateData =
        stateSnapshot.data();

      const { boardUpdate, participantUpdate, stateUpdate, completed } =
        planCoordinateResolution({
          boardData, stateData, participantData, result, normalizedClue,
        });

      if (boardUpdate) {
        transaction.update(gameBoardReference, boardUpdate);
      }
      transaction.update(participantReference, participantUpdate);
      transaction.update(gameStateReference, stateUpdate);

      if (completed) {
        transaction.update(
          tableReference,
          {
            status:
              TABLE_STATUS.FINISHED,

            finishedAt:
              serverTimestamp(),

            finishReason:
              GAME_FINISH_REASON.COMPLETED,
          },
        );
      }
    },
  );
}

export {
  COORDINATE_RESULT,
  normalizeClue,
  resolveCurrentCoordinate,
};