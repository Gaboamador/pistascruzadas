import {
  doc,
  runTransaction,
} from 'firebase/firestore';

import {
  PARTICIPANT_STATUS,
  TABLE_STATUS,
} from '@/constants/table';
import { validateLeave, returnCoordinate } from '@/domain/tableLifecycle';
import { db } from '@/services/firebase/firebase';

async function leaveTable({
  tableCode,
  uid,
}) {
  if (!tableCode || !uid) {
    throw new Error(
      'Faltan datos para abandonar la mesa.',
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

  const playerReference = doc(
    db,
    'tables',
    tableCode,
    'players',
    uid,
  );

  const gameStateReference = doc(
    db,
    'tables',
    tableCode,
    'game',
    'state',
  );

  await runTransaction(db, async (transaction) => {
    const [
      tableSnapshot,
      participantSnapshot,
      playerSnapshot,
    ] = await Promise.all([
      transaction.get(tableReference),
      transaction.get(participantReference),
      transaction.get(playerReference),
    ]);

    if (!tableSnapshot.exists()) {
      throw new Error('La mesa no existe.');
    }

    if (!participantSnapshot.exists()) {
      throw new Error(
        'No encontramos tu participación en la mesa.',
      );
    }

    if (!playerSnapshot.exists()) {
      throw new Error(
        'No encontramos tu registro público en la mesa.',
      );
    }

    const tableData = tableSnapshot.data();
    const participantData =
      participantSnapshot.data();

    validateLeave({ tableData, participantData, uid });

    const currentCoordinate =
      participantData.currentCoordinate;

    let stateSnapshot = null;

    if (
      tableData.status === TABLE_STATUS.PLAYING
      && currentCoordinate
    ) {
      stateSnapshot = await transaction.get(
        gameStateReference,
      );

      if (!stateSnapshot.exists()) {
        throw new Error(
          'No encontramos el estado de la partida.',
        );
      }

      const stateData = stateSnapshot.data();

      transaction.update(gameStateReference, {
        availableCoordinates: returnCoordinate({ stateData, currentCoordinate }),
      });
    }

    transaction.update(participantReference, {
      status: PARTICIPANT_STATUS.LEFT,
      currentCoordinate: null,
    });

    transaction.update(playerReference, {
      status: PARTICIPANT_STATUS.LEFT,
    });
  });
}

export { leaveTable };
