import {
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';

import {
  validateManualFinish,
  getManualFinishUpdate,
} from '@/domain/gameLifecycle';
import { db } from '@/services/firebase/firebase';

async function finishGameManually({
  tableCode,
  uid,
}) {
  if (!tableCode || !uid) {
    throw new Error(
      'Faltan datos para finalizar la partida.',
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

  await runTransaction(db, async (transaction) => {
    const [
      tableSnapshot,
      participantSnapshot,
    ] = await Promise.all([
      transaction.get(tableReference),
      transaction.get(participantReference),
    ]);

    if (!tableSnapshot.exists()) {
      throw new Error('La mesa no existe.');
    }

    if (!participantSnapshot.exists()) {
      throw new Error(
        'No encontramos tu participación en la mesa.',
      );
    }

    const tableData = tableSnapshot.data();
    const participantData =
      participantSnapshot.data();

    validateManualFinish({ tableData, participantData, uid });

    transaction.update(tableReference, getManualFinishUpdate(serverTimestamp()));
  });
}

export { finishGameManually };