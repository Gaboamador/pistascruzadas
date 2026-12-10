import {
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';

import {
  JOIN_REQUEST_STATUS,
  PARTICIPANT_ROLE,
  PARTICIPANT_STATUS,
  TABLE_CODE_GENERATION_MAX_ATTEMPTS,
  TABLE_STATUS,
} from '@/constants/table';
import {
  JOIN_TABLE_ENTRY_TYPES,
  JOIN_TABLE_ERROR_CODES,
  JoinTableError,
  generateTableCode,
  getParticipantData,
  getPublicPlayerData,
  validateGridChange,
  getJoinRequestType,
} from '@/domain/tableLifecycle';
import { db } from '@/services/firebase/firebase';

async function createTable({
  uid,
  nickname,
  gridSize,
}) {
  if (!uid) {
    throw new Error(
      'No hay un usuario autenticado.',
    );
  }

  for (
    let attempt = 1;
    attempt
      <= TABLE_CODE_GENERATION_MAX_ATTEMPTS;
    attempt += 1
  ) {
    const tableCode =
      generateTableCode();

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

    const wasCreated =
      await runTransaction(
        db,
        async (transaction) => {
          const tableSnapshot =
            await transaction.get(
              tableReference,
            );

          if (tableSnapshot.exists()) {
            return false;
          }

          const joinedAt =
            serverTimestamp();

          transaction.set(
            tableReference,
            {
              code: tableCode,
              gridSize,
              hostUid: uid,
              status:
                TABLE_STATUS.LOBBY,
              createdAt:
                serverTimestamp(),
            },
          );

          transaction.set(
            participantReference,
            getParticipantData({
              uid,
              nickname,
              role:
                PARTICIPANT_ROLE.HOST,
              joinedAt,
            }),
          );

          transaction.set(
            playerReference,
            getPublicPlayerData({
              uid,
              nickname,
              role:
                PARTICIPANT_ROLE.HOST,
              joinedAt,
            }),
          );

          return true;
        },
      );

    if (wasCreated) {
      return {
        tableCode,
      };
    }
  }

  throw new Error(
    'No se pudo generar un código de mesa disponible.',
  );
}

async function joinTable({
  uid,
  nickname,
  tableCode,
}) {
  if (!uid) {
    throw new Error(
      'No hay un usuario autenticado.',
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

  const joinRequestReference = doc(
    db,
    'tables',
    tableCode,
    'joinRequests',
    uid,
  );

  return runTransaction(
    db,
    async (transaction) => {
      const tableSnapshot =
        await transaction.get(
          tableReference,
        );

      if (!tableSnapshot.exists()) {
        throw new JoinTableError(
          JOIN_TABLE_ERROR_CODES.TABLE_NOT_FOUND,
          'La mesa no existe.',
        );
      }

      const tableData =
        tableSnapshot.data();

      if (
        tableData.status
        === TABLE_STATUS.FINISHED
      ) {
        throw new JoinTableError(
          JOIN_TABLE_ERROR_CODES.TABLE_FINISHED,
          'La partida ya terminó.',
        );
      }

      const [
        participantSnapshot,
        playerSnapshot,
      ] = await Promise.all([
        transaction.get(
          participantReference,
        ),
        transaction.get(
          playerReference,
        ),
      ]);

      /*
       * Lobby: conserva el ingreso directo
       * y la reactivación ya implementada.
       */
      if (
        tableData.status
        === TABLE_STATUS.LOBBY
      ) {
        if (
          participantSnapshot.exists()
        ) {
          const participantData =
            participantSnapshot.data();

          if (
            participantData.status
            === PARTICIPANT_STATUS.LEFT
          ) {
            transaction.update(
              participantReference,
              {
                nickname,
                status:
                  PARTICIPANT_STATUS.ACTIVE,
              },
            );

            if (
              playerSnapshot.exists()
            ) {
              transaction.update(
                playerReference,
                {
                  nickname,
                  status:
                    PARTICIPANT_STATUS.ACTIVE,
                },
              );
            } else {
              transaction.set(
                playerReference,
                getPublicPlayerData({
                  uid,
                  nickname,
                  role:
                    participantData.role,
                  joinedAt:
                    participantData.joinedAt
                    ?? serverTimestamp(),
                }),
              );
            }

            return {
              tableCode,
              entryType:
                JOIN_TABLE_ENTRY_TYPES.DIRECT,
              participantRole:
                participantData.role,
              wasReactivated: true,
            };
          }

          if (
            !playerSnapshot.exists()
          ) {
            transaction.set(
              playerReference,
              getPublicPlayerData({
                uid,
                nickname:
                  participantData.nickname,
                role:
                  participantData.role,
                joinedAt:
                  participantData.joinedAt
                  ?? serverTimestamp(),
              }),
            );
          }

          return {
            tableCode,
            entryType:
              JOIN_TABLE_ENTRY_TYPES.DIRECT,
            participantRole:
              participantData.role,
            wasReactivated: false,
          };
        }

        const joinedAt =
          serverTimestamp();

        transaction.set(
          participantReference,
          getParticipantData({
            uid,
            nickname,
            role:
              PARTICIPANT_ROLE.PLAYER,
            joinedAt,
          }),
        );

        transaction.set(
          playerReference,
          getPublicPlayerData({
            uid,
            nickname,
            role:
              PARTICIPANT_ROLE.PLAYER,
            joinedAt,
          }),
        );

        return {
          tableCode,
          entryType:
            JOIN_TABLE_ENTRY_TYPES.DIRECT,
          participantRole:
            PARTICIPANT_ROLE.PLAYER,
          wasReactivated: false,
        };
      }

      if (
        tableData.status
        !== TABLE_STATUS.PLAYING
      ) {
        throw new JoinTableError(
          JOIN_TABLE_ERROR_CODES.INVALID_PARTICIPANT_STATE,
          'La mesa no admite nuevos ingresos.',
        );
      }

      /*
       * Un participante que ya sigue activo
       * no necesita otra solicitud.
       */
      if (
        participantSnapshot.exists()
        && participantSnapshot.data().status
          === PARTICIPANT_STATUS.ACTIVE
      ) {
        return {
          tableCode,
          entryType:
            JOIN_TABLE_ENTRY_TYPES.DIRECT,
          participantRole:
            participantSnapshot.data().role,
          wasReactivated: false,
        };
      }

      const requestType = getJoinRequestType({
        participantData: participantSnapshot.exists() ? participantSnapshot.data() : null,
        playerData: playerSnapshot.exists() ? playerSnapshot.data() : null,
      });

      transaction.set(
        joinRequestReference,
        {
          uid,
          nickname,
          type: requestType,
          status:
            JOIN_REQUEST_STATUS.PENDING,
          requestedAt:
            serverTimestamp(),
        },
      );

      return {
        tableCode,
        entryType:
          JOIN_TABLE_ENTRY_TYPES.REQUEST,
        requestType,
        participantRole:
          PARTICIPANT_ROLE.PLAYER,
        wasReactivated: false,
      };
    },
  );
}

async function updateTableGridSize({
  tableCode,
  uid,
  gridSize,
}) {
  if (!uid) {
    throw new Error(
      'No hay un usuario autenticado.',
    );
  }

  const tableReference = doc(
    db,
    'tables',
    tableCode,
  );

  await runTransaction(
    db,
    async (transaction) => {
      const tableSnapshot =
        await transaction.get(
          tableReference,
        );

      if (!tableSnapshot.exists()) {
        throw new Error(
          'La mesa no existe.',
        );
      }

      const tableData =
        tableSnapshot.data();

      validateGridChange({ tableData, uid });

      if (
        tableData.gridSize
        === gridSize
      ) {
        return;
      }

      transaction.update(
        tableReference,
        {
          gridSize,
        },
      );
    },
  );
}

export {
  JOIN_TABLE_ENTRY_TYPES,
  JOIN_TABLE_ERROR_CODES,
  JoinTableError,
  createTable,
  joinTable,
  updateTableGridSize,
};